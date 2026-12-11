import { useState } from 'react';
import { MeetingPrep, prepareMeeting, rejectionLabel } from '../api/ai';
import { MeetingDetail, updateMeeting } from '../api/meetings';
import { AiErrorMessage, ModeBadge, RunDetails, Thinking, useAiRequest, useElapsed } from './shared';
import './AI.css';

const whenFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

interface Props {
  meeting: MeetingDetail;
  /** Called after the meeting was moved, so the panel and the calendar reload. */
  onRescheduled: () => void;
}

// "Prepare me": the AI Service's meeting-prep chain. It only reads and
// proposes; moving the meeting is a separate, confirmed PUT to the Monolith.
export default function AiBriefingSection({ meeting, onRescheduled }: Props) {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<MeetingPrep | null>(null);
  const ai = useAiRequest<MeetingPrep>();
  const seconds = useElapsed(ai.running);

  const [confirming, setConfirming] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  const prepare = async () => {
    setConfirming(false);
    setApplyError(null);
    const data = await ai.run((signal) => prepareMeeting(meeting.id, question, signal));
    if (data) setResult(data);
  };

  const proposal = result?.reschedule_proposal ?? null;

  const applyNewTime = async () => {
    if (!proposal) return;
    setApplying(true);
    setApplyError(null);
    try {
      // Built from the proposal's times; the response's confirm_with path is not followed.
      await updateMeeting(meeting.id, { start_time: proposal.start_time, end_time: proposal.end_time });
      setResult(null);
      setConfirming(false);
      onRescheduled();
    } catch (err) {
      setApplyError((err as Error).message);
    } finally {
      setApplying(false);
    }
  };

  return (
    <section className="ai-section" aria-label="AI briefing">
      <h3 className="panel-heading">AI briefing</h3>
      <div className="ai-ask">
        <input
          type="text"
          className="ai-input"
          placeholder="Ask something (optional), e.g. Is this meeting ready to go ahead?"
          value={question}
          maxLength={1000}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !ai.running && prepare()}
          disabled={ai.running}
        />
        <button type="button" className="btn btn-primary" onClick={prepare} disabled={ai.running}>
          Prepare me
        </button>
      </div>

      {ai.running && <Thinking seconds={seconds} onCancel={ai.cancel} what="Looking at the meeting" />}
      {ai.error && <AiErrorMessage error={ai.error} />}

      {result && !ai.running && (
        <div className="ai-result">
          <ModeBadge mode={result.mode} />
          <p className="ai-summary">{result.briefing.summary}</p>

          <h4 className="ai-subheading">Blockers</h4>
          {result.briefing.blockers.length === 0 ? (
            <p className="muted">None.</p>
          ) : (
            <ul className="ai-list">
              {result.briefing.blockers.map((b) => (
                <li key={b.title}>
                  <strong>{b.title}</strong>
                  {b.reason && <span className="muted"> · {b.reason.replace(/_/g, ' ')}</span>}
                </li>
              ))}
            </ul>
          )}

          {result.briefing.suggested_actions.length > 0 && (
            <>
              <h4 className="ai-subheading">Suggested actions</h4>
              <ul className="ai-list">
                {result.briefing.suggested_actions.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </>
          )}

          {proposal && (
            <div className="ai-proposal">
              <p>
                <strong>Suggested new time:</strong> {whenFmt.format(new Date(proposal.start_time))} –{' '}
                {timeFmt.format(new Date(proposal.end_time))}
                {proposal.reason && <span className="muted"> ({proposal.reason})</span>}
              </p>
              <p className="muted ai-small">Checked as free for every participant when suggested.</p>
              {!confirming ? (
                <button type="button" className="btn" onClick={() => setConfirming(true)}>
                  Apply new time…
                </button>
              ) : (
                <div className="ai-confirm" role="group" aria-label="Confirm new time">
                  <p>
                    Move “{meeting.title}” from {whenFmt.format(new Date(meeting.start_time))} to{' '}
                    {whenFmt.format(new Date(proposal.start_time))}? Dependent meetings may move too.
                  </p>
                  <div className="dialog-actions">
                    <button type="button" className="btn" onClick={() => setConfirming(false)} disabled={applying}>
                      Keep current time
                    </button>
                    <button type="button" className="btn btn-primary" onClick={applyNewTime} disabled={applying}>
                      {applying ? 'Moving…' : 'Move meeting'}
                    </button>
                  </div>
                </div>
              )}
              {applyError && <p className="form-error">Couldn't move the meeting: {applyError}</p>}
            </div>
          )}

          {result.rejected.length > 0 && (
            <details className="ai-details">
              <summary>{result.rejected.length} AI suggestion(s) left out</summary>
              <ul className="ai-list">
                {result.rejected.map((r, i) => (
                  <li key={i}>
                    {describe(r.item)} <span className="muted">· {rejectionLabel(r.reason)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          <RunDetails requestId={result.request_id} steps={result.steps} />
        </div>
      )}
    </section>
  );
}

function describe(item: unknown) {
  if (item && typeof item === 'object') {
    const o = item as Record<string, unknown>;
    if (typeof o.title === 'string') return `“${o.title}”`;
    if (typeof o.start_time === 'string') return `New time ${o.start_time}`;
  }
  return 'A suggestion';
}
