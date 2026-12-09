import { findDataFingerprint } from './insights.repository.js';
import { computeSummaryFor, normalizeSummaryParams } from './insights.service.js';

// Server-Sent Events for the insights summary.
//
// Each client subscribes to one range (start, end, time zone). While at least
// one client is connected, a single watcher polls a read-only fingerprint of the
// meeting tables. When it changes, the summary is recomputed once per distinct
// range and sent to every client whose summary actually changed. The service
// stays read-only: no triggers or LISTEN/NOTIFY setup in tables it doesn't own.

const POLL_MS = Number(process.env.INSIGHTS_POLL_MS) || 3000;
const HEARTBEAT_MS = Number(process.env.INSIGHTS_HEARTBEAT_MS) || 15000;
const RETRY_MS = 5000;

const subscribers = new Set();
let pollTimer = null;
let heartbeatTimer = null;
let lastFingerprint = null;
let polling = false;

function send(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function rangeKey({ start, end, timeZone }) {
  return `${start ?? ''}|${end ?? ''}|${timeZone}`;
}

/** Recompute every subscribed range and push the summaries that changed. */
export async function refreshSubscribers() {
  const groups = new Map();
  subscribers.forEach((sub) => {
    if (!groups.has(sub.key)) groups.set(sub.key, []);
    groups.get(sub.key).push(sub);
  });

  await Promise.all(
    [...groups.values()].map(async (group) => {
      try {
        const summary = await computeSummaryFor(group[0].params);
        const json = JSON.stringify(summary);
        group.forEach((sub) => {
          if (sub.lastJson === json) return;
          sub.lastJson = json;
          send(sub.res, 'summary', { data: summary });
        });
      } catch (error) {
        console.error('Insights stream recompute failed:', error.message);
        group.forEach((sub) => send(sub.res, 'error', { message: 'Insights could not be recomputed' }));
      }
    })
  );
}

async function poll() {
  if (polling) return;
  polling = true;
  try {
    const fingerprint = await findDataFingerprint();
    if (lastFingerprint !== null && fingerprint !== lastFingerprint) {
      await refreshSubscribers();
    }
    lastFingerprint = fingerprint;
  } catch (error) {
    console.error('Insights stream change check failed:', error.message);
  } finally {
    polling = false;
  }
}

function startWatcher() {
  if (pollTimer) return;
  lastFingerprint = null;
  poll();
  pollTimer = setInterval(poll, POLL_MS);
  // Comment lines keep proxies from closing an idle connection.
  heartbeatTimer = setInterval(() => subscribers.forEach((sub) => sub.res.write(': ping\n\n')), HEARTBEAT_MS);
}

function stopWatcher() {
  clearInterval(pollTimer);
  clearInterval(heartbeatTimer);
  pollTimer = null;
  heartbeatTimer = null;
  lastFingerprint = null;
}

export function subscriberCount() {
  return subscribers.size;
}

/** GET /insights/stream?start=&end=&tz= */
export async function streamSummaryController(req, res, next) {
  let params;
  let summary;
  try {
    params = normalizeSummaryParams({ start: req.query.start, end: req.query.end, tz: req.query.tz });
    summary = await computeSummaryFor(params);
  } catch (error) {
    return next(error);
  }

  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write(`retry: ${RETRY_MS}\n\n`);

  const sub = { res, params, key: rangeKey(params), lastJson: JSON.stringify(summary) };
  send(res, 'summary', { data: summary });
  subscribers.add(sub);
  startWatcher();

  req.on('close', () => {
    subscribers.delete(sub);
    if (subscribers.size === 0) stopWatcher();
  });
  return undefined;
}

export default { streamSummaryController, refreshSubscribers, subscriberCount };
