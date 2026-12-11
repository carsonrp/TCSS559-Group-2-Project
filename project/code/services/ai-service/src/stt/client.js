import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { sttAudioSeconds, sttLatency, sttRequests } from '../aiMetrics.js';

export class SttUnavailableError extends Error {}

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // Groq free tier upload limit

// File extensions Whisper endpoints recognise, by MIME type (codecs parameter ignored).
const EXTENSIONS = {
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'video/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
};

export function baseMimeType(contentType) {
  return String(contentType ?? '').split(';')[0].trim().toLowerCase();
}

export function extensionFor(contentType) {
  return EXTENSIONS[baseMimeType(contentType)] ?? null;
}

// ---- Mock mode -----------------------------------------------------------------
// Canned voice notes in the style of Whisper output (natural speech, light
// fillers, Whisper's punctuation). They name the seeded users (project/data/
// seed.sql) by first name, so the meeting-draft step matches real attendees, and
// they cover the cases the draft handles: relative days, weekdays, dates,
// "for 90 minutes", "half an hour", and one note without a specific time, which
// shows the draft's warnings.

export const MOCK_TRANSCRIPT =
  "Let's set up a roadmap planning meeting tomorrow at 10 am for 45 minutes with Daniel and Marcus to agree on next quarter's priorities.";

export const MOCK_TRANSCRIPTS = [
  MOCK_TRANSCRIPT,
  "Hey, it's Alice. So, um, can we set up a sprint retro on Friday at 2 pm? Let's do it for an hour. I'd like Daniel, Priya and Nina there, and Chris too if he's free. Mainly I want to go over what slipped this sprint.",
  'Okay, quick one. I need a security review of the new login flow with Omar and Nina. Tomorrow at 11 works for me, for 45 minutes. Could you, uh, send out the invite? Thanks.',
  "Hi, this is Sofia. Let's book the operations review for December 18 at 9:30 am, for 90 minutes. Please include Priya, Ethan and Rachel. We'll go through Q1 staffing and the open blockers.",
  "So, Marcus here. I'd love to get a UX research debrief on the calendar redesign next Tuesday at 3 pm for half an hour, with Alice, Nina and Chris. I'll bring the interview clips.",
  "Um, hey, it's Ethan. A customer had some, uh, feedback on the onboarding emails, so I'd like a quick feedback call with Sofia and Rachel on Monday at 10 am. 30 minutes should be plenty.",
  "Can we get the leadership check-in back on the calendar with Priya and Sofia? Sometime next week works, ideally an hour. I'll send the agenda before then.",
];

const WORDS_PER_SECOND = 2.5; // a typical speaking pace

/** The same recording always gives the same transcript; different recordings vary. */
export function pickMockTranscript(audio) {
  if (!audio || audio.length === 0) return MOCK_TRANSCRIPTS[0];
  const digest = createHash('sha256').update(audio).digest();
  return MOCK_TRANSCRIPTS[digest.readUInt32BE(0) % MOCK_TRANSCRIPTS.length];
}

/** Seconds a person takes to say `text`, plus a short pause at the start, like a real voice note. */
export function spokenSeconds(text) {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.round((words / WORDS_PER_SECOND + 0.8) * 10) / 10;
}

/** Whisper URL: STT_API_URL, or derived from an OpenAI-compatible LLM_API_URL (.../chat/completions). */
export function sttUrlFrom(env) {
  if (env.STT_API_URL?.trim()) return env.STT_API_URL.trim();
  const llm = (env.LLM_API_URL ?? '').trim();
  return /\/chat\/completions\/?$/.test(llm) ? llm.replace(/\/chat\/completions\/?$/, '/audio/transcriptions') : null;
}

// OpenAI-compatible transcription (Groq: whisper-large-v3-turbo). One retry for
// failures that may pass; a bad key or request fails at once.
export function createLiveSttClient({ url, key, model, timeoutMs = 60000, retries = 1, fetchImpl = fetch }) {
  async function once(audio, contentType, language) {
    const form = new FormData();
    form.append('file', new Blob([audio], { type: baseMimeType(contentType) }), `audio.${extensionFor(contentType) ?? 'webm'}`);
    form.append('model', model);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    if (language) form.append('language', language);
    const started = performance.now();
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}` },
        body: form,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      sttRequests.inc({ result: 'error' });
      throw Object.assign(new Error(error.name === 'TimeoutError' ? 'transcription timed out' : error.message), { retry: true });
    } finally {
      sttLatency.observe({}, (performance.now() - started) / 1000);
    }
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      sttRequests.inc({ result: response.status === 429 ? 'rate_limited' : 'error' });
      const message = `HTTP ${response.status}: ${body?.error?.message ?? 'no message'}`;
      throw Object.assign(new Error(message), { retry: ![400, 401, 403, 404, 413, 415].includes(response.status) });
    }
    sttRequests.inc({ result: 'ok' });
    if (typeof body?.text !== 'string') throw Object.assign(new Error('transcription returned no text'), { retry: true });
    if (Number.isFinite(body.duration)) sttAudioSeconds.inc({}, body.duration);
    return {
      text: body.text.trim(),
      language: body.language ?? language ?? null,
      duration_seconds: Number.isFinite(body.duration) ? Math.round(body.duration * 10) / 10 : null,
    };
  }

  return {
    mode: 'live',
    model,
    async transcribe({ audio, contentType, language }) {
      let reason = 'transcription failed';
      for (let attempt = 0; attempt <= retries; attempt += 1) {
        try {
          return await once(audio, contentType, language);
        } catch (error) {
          reason = error.message;
          if (!error.retry) break;
        }
      }
      console.error(`Transcription failed: ${reason}`);
      throw new SttUnavailableError(reason);
    },
  };
}

/**
 * Mock transcription: a canned voice note picked from the audio bytes, with a
 * realistic length and language, after `delayMs` (a real call takes about a
 * second). Nothing leaves the service.
 */
export function createMockSttClient({ delayMs = 0 } = {}) {
  return {
    mode: 'mock',
    model: null,
    async transcribe({ audio, language } = {}) {
      if (delayMs > 0) await sleep(delayMs);
      const text = pickMockTranscript(audio);
      return { text, language: language ?? 'english', duration_seconds: spokenSeconds(text) };
    },
  };
}

/** Live when a key and a transcription URL are available (STT_* or the LLM_* settings), mock otherwise. */
export function createSttClient(env = process.env, options = {}) {
  const url = sttUrlFrom(env);
  const key = env.STT_API_KEY || env.LLM_API_KEY;
  if (env.AI_MOCK === 'true' || env.AI_MODE === 'mock' || !url || !key) {
    const delay = Number(env.STT_MOCK_DELAY_MS);
    return createMockSttClient({ delayMs: Number.isFinite(delay) && delay >= 0 ? delay : 800 });
  }
  return createLiveSttClient({
    url,
    key,
    model: env.STT_MODEL || 'whisper-large-v3-turbo',
    timeoutMs: Number(env.STT_TIMEOUT_MS) || 60000,
    ...options,
  });
}
