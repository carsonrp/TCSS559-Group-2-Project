import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { draftMeeting, MAX_AUDIO_BYTES, MeetingDraft, MeetingDraftResult, rejectionLabel, transcribeAudio, Transcript } from '../api/ai';
import { AiErrorMessage, ModeBadge, RunDetails, Thinking, useAiRequest, useElapsed } from './shared';
import './AI.css';

interface Props {
  onClose: () => void;
  /** The reviewed draft: the caller opens the "New meeting" form prefilled with it. */
  onDraft: (draft: MeetingDraft) => void;
}

const MAX_RECORDING_SECONDS = 10 * 60;
const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
const AUDIO_EXTENSIONS = /\.(webm|ogg|opus|m4a|mp4|mp3|mpeg|wav|flac)$/i;
const whenFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

const canRecord = () =>
  typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

function formatSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatClock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// Audio -> text -> meeting draft. Every step is shown and editable, and the
// meeting is only created from the regular "New meeting" form.
export default function AudioMeetingDialog({ onClose, onDraft }: Props) {
  // ---- Audio: recording or file ----
  const [audio, setAudio] = useState<{ blob: Blob; label: string } | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const recordSeconds = useElapsed(recording);

  // ---- Text and draft ----
  const [text, setText] = useState('');
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [result, setResult] = useState<MeetingDraftResult | null>(null);
  const stt = useAiRequest<Transcript>();
  const sttSeconds = useElapsed(stt.running);
  const drafting = useAiRequest<MeetingDraftResult>();
  const draftSeconds = useElapsed(drafting.running);

  const stopTracks = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };

  // Release the microphone and the preview URL when the dialog closes.
  useEffect(
    () => () => {
      if (recorder.current?.state === 'recording') recorder.current.stop();
      stopTracks();
    },
    []
  );
  useEffect(() => {
    if (!audio) return undefined;
    const url = URL.createObjectURL(audio.blob);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [audio]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !recording && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, recording]);

  const stopRecording = () => {
    if (recorder.current?.state === 'recording') recorder.current.stop();
  };

  // Stop by itself at the limit, so a forgotten recording stays under 25 MB.
  useEffect(() => {
    if (recording && recordSeconds >= MAX_RECORDING_SECONDS) stopRecording();
  }, [recording, recordSeconds]);

  const startRecording = async () => {
    setAudioError(null);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const name = (err as Error).name;
      setAudioError(
        name === 'NotAllowedError'
          ? 'Microphone access was blocked. Allow it in the browser (the icon in the address bar), or upload a file instead.'
          : name === 'NotFoundError'
            ? 'No microphone was found. Upload a recording instead.'
            : `Could not start the microphone: ${(err as Error).message}`
      );
      return;
    }
    const type = RECORDING_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream.current, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    rec.onstop = () => {
      stopTracks();
      setRecording(false);
      const blob = new Blob(chunks, { type: rec.mimeType || type || 'audio/webm' });
      if (blob.size === 0) {
        setAudioError('Nothing was recorded. Try again.');
        return;
      }
      setAudio({ blob, label: `Recording (${formatSize(blob.size)})` });
    };
    recorder.current = rec;
    rec.start(1000);
    setAudio(null);
    setTranscript(null);
    setResult(null);
    setRecording(true);
  };

  const chooseFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAudioError(null);
    if (!file.type.startsWith('audio/') && !file.type.startsWith('video/') && !AUDIO_EXTENSIONS.test(file.name)) {
      setAudioError('Choose an audio file (webm, ogg, m4a, mp4, mp3, wav or flac).');
      return;
    }
    if (file.size > MAX_AUDIO_BYTES) {
      setAudioError(`That file is ${formatSize(file.size)}; the limit is 25 MB.`);
      return;
    }
    setAudio({ blob: file, label: `${file.name} (${formatSize(file.size)})` });
    setTranscript(null);
    setResult(null);
  };

  const transcribe = async () => {
    if (!audio) return;
    setResult(null);
    const data = await stt.run((signal) => transcribeAudio(audio.blob, signal));
    if (data) {
      setTranscript(data);
      setText(data.text);
    }
  };

  const createDraft = async () => {
    const data = await drafting.run((signal) => draftMeeting(text.trim(), signal));
    if (data) setResult(data);
  };

  const busy = recording || stt.running || drafting.running;
  const draft = result?.draft;
  const organizer = draft?.organizer_name ?? null;

  return (
    <div className="overlay overlay-center" onClick={() => !recording && onClose()}>
      <div className="dialog ai-audio-dialog" role="dialog" aria-label="New meeting from audio" onClick={(e) => e.stopPropagation()}>
        <h2 className="panel-title">New meeting from audio</h2>
        <p className="muted ai-small">
          Say what the meeting is about, when, how long and who should come, for example “Roadmap planning tomorrow at 10 am for
          45 minutes with Daniel and Marcus.” You review everything before the meeting is created.
        </p>

        <h4 className="ai-subheading">1. Audio</h4>
        <div className="ai-row">
          {canRecord() &&
            (recording ? (
              <button type="button" className="btn btn-primary ai-recording" onClick={stopRecording}>
                ■ Stop ({formatClock(recordSeconds)})
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={startRecording} disabled={busy}>
                ● Record
              </button>
            ))}
          <label className={`btn${busy ? ' ai-disabled' : ''}`}>
            Upload a file…
            <input type="file" accept="audio/*,.m4a,.webm,.ogg,.opus,.mp3,.wav,.flac" onChange={chooseFile} disabled={busy} hidden />
          </label>
        </div>
        {recording && <p className="muted ai-small">Recording… it stops by itself after {MAX_RECORDING_SECONDS / 60} minutes.</p>}
        {audioError && <p className="form-error">{audioError}</p>}
        {audio && audioUrl && !recording && (
          <div className="ai-audio-preview">
            <span className="ai-small">{audio.label}</span>
            <audio controls src={audioUrl} />
            <button type="button" className="btn" onClick={transcribe} disabled={busy}>
              Transcribe
            </button>
          </div>
        )}
        {stt.running && <Thinking seconds={sttSeconds} onCancel={stt.cancel} what="Transcribing" />}
        {stt.error && <AiErrorMessage error={stt.error} />}

        <h4 className="ai-subheading">2. Text</h4>
        <label className="field ai-notes">
          <span className="muted ai-small">
            {transcript ? 'Transcript: fix any mistakes before creating the draft.' : 'The transcript appears here, or type the request yourself.'}
          </span>
          <textarea rows={4} value={text} maxLength={10000} onChange={(e) => setText(e.target.value)} disabled={busy} />
        </label>
        {transcript && (
          <p className="ai-small">
            <ModeBadge mode={transcript.mode} />
            {transcript.duration_seconds != null && <span className="muted"> · {Math.round(transcript.duration_seconds)} s of audio</span>}
            {transcript.language && <span className="muted"> · {transcript.language}</span>}
          </p>
        )}

        <h4 className="ai-subheading">3. Meeting draft</h4>
        <div className="ai-row">
          <button type="button" className="btn btn-primary" onClick={createDraft} disabled={busy || !text.trim()}>
            Create meeting draft
          </button>
        </div>
        {drafting.running && <Thinking seconds={draftSeconds} onCancel={drafting.cancel} what="Drafting the meeting" />}
        {drafting.error && <AiErrorMessage error={drafting.error} />}

        {result && draft && !drafting.running && (
          <div className="ai-result">
            <ModeBadge mode={result.mode} />
            <dl className="ai-draft">
              <dt>Title</dt>
              <dd>{draft.title}</dd>
              <dt>When</dt>
              <dd>
                {draft.start_time && draft.end_time
                  ? `${whenFmt.format(new Date(draft.start_time))} – ${timeFmt.format(new Date(draft.end_time))}`
                  : 'Not set'}
              </dd>
              <dt>Organizer</dt>
              <dd>{organizer ?? 'Not set'}</dd>
              <dt>Attendees</dt>
              <dd>
                {draft.attendees.length
                  ? draft.attendees.map((a) => `${a.name}${a.required ? '' : ' (optional)'}`).join(', ')
                  : 'None found'}
              </dd>
              {draft.description && (
                <>
                  <dt>Description</dt>
                  <dd>{draft.description}</dd>
                </>
              )}
            </dl>

            {result.warnings.length > 0 && (
              <ul className="ai-list ai-warnings">
                {result.warnings.map((w) => (
                  <li key={w.code}>{w.message}</li>
                ))}
              </ul>
            )}
            {result.rejected.length > 0 && (
              <details className="ai-details">
                <summary>{result.rejected.length} AI suggestion(s) left out</summary>
                <ul className="ai-list">
                  {result.rejected.map((r, i) => (
                    <li key={i}>{rejectionLabel(r.reason)}</li>
                  ))}
                </ul>
              </details>
            )}
            <RunDetails requestId={result.request_id} steps={result.steps} />
          </div>
        )}

        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose} disabled={recording}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => draft && onDraft(draft)} disabled={!draft || busy}>
            Review and create…
          </button>
        </div>
      </div>
    </div>
  );
}
