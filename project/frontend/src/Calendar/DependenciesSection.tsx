import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  ActionItem,
  addDependency,
  addPrerequisite,
  fetchOpenActionItems,
  fetchDependencies,
  fetchMeetings,
  fetchReadiness,
  MeetingDependencies,
  MeetingDetail,
  MeetingSummary,
  Readiness,
} from '../api/meetings';

const dayFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const READINESS_LABEL = { ready: 'Ready', at_risk: 'At risk', not_ready: 'Not ready' };
const DAY_MS = 24 * 60 * 60 * 1000;

export default function DependenciesSection({ meeting, refreshKey }: { meeting: MeetingDetail; refreshKey?: number }) {
  const [deps, setDeps] = useState<MeetingDependencies | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [candidates, setCandidates] = useState<MeetingSummary[]>([]);
  const [upstreamId, setUpstreamId] = useState('');
  const [gapHours, setGapHours] = useState('24');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [openItems, setOpenItems] = useState<ActionItem[]>([]);
  const [reqKind, setReqKind] = useState<'action_item' | 'document'>('action_item');
  const [reqItem, setReqItem] = useState('');
  const [reqTitle, setReqTitle] = useState('');
  const [reqDue, setReqDue] = useState('');
  const [reqRequired, setReqRequired] = useState(true);

  const load = useCallback(() => {
    setError(null);
    Promise.all([fetchDependencies(meeting.id), fetchReadiness(meeting.id)])
      .then(([d, r]) => {
        setDeps(d);
        setReadiness(r);
      })
      .catch((err) => setError((err as Error).message));
  }, [meeting.id]);

  useEffect(load, [load, refreshKey]);

  const loadOpenItems = useCallback(() => {
    fetchOpenActionItems()
      .then(setOpenItems)
      .catch(() => setOpenItems([]));
  }, []);

  useEffect(loadOpenItems, [loadOpenItems, meeting.id]);

  const handleRequirement = async (e: FormEvent) => {
    e.preventDefault();
    if (reqKind === 'action_item' && !reqItem) return setError('Choose the action item that must be done first.');
    if (reqKind === 'document' && !reqTitle.trim()) return setError('Name the document that is needed.');
    setSaving(true);
    setError(null);
    try {
      await addPrerequisite(
        meeting.id,
        reqKind === 'action_item'
          ? { kind: 'action_item', action_item_id: Number(reqItem), required: reqRequired }
          : { kind: 'document', title: reqTitle.trim(), due_date: reqDue ? `${reqDue}T17:00:00.000Z` : null, required: reqRequired }
      );
      setReqItem('');
      setReqTitle('');
      setReqDue('');
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const start = new Date(meeting.start_time);
    fetchMeetings(new Date(start.getTime() - 90 * DAY_MS), start)
      .then((list) =>
        setCandidates(
          list
            .filter((m) => m.id !== meeting.id && m.status !== 'cancelled')
            .sort((a, b) => b.start_time.localeCompare(a.start_time))
        )
      )
      .catch(() => setCandidates([]));
  }, [meeting.id, meeting.start_time]);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!upstreamId) return setError('Choose the meeting this one depends on.');
    setSaving(true);
    setError(null);
    try {
      await addDependency(meeting.id, Number(upstreamId), Number(gapHours) || 0);
      setUpstreamId('');
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const linked = new Set(deps?.upstream.map((u) => u.upstream.id));

  return (
    <section className="ai-section" aria-label="Dependencies">
      <h3 className="panel-heading">Readiness</h3>
      {!readiness && !error && <p className="muted">Checking readiness…</p>}
      {readiness && (
        <>
          <span className={`ai-status ai-status-${readiness.status === 'ready' ? 'done' : readiness.status === 'at_risk' ? 'proposed' : 'blocked'}`}>
            {READINESS_LABEL[readiness.status]}
          </span>{' '}
          <span className="muted">
            {readiness.counts.required_done} of {readiness.counts.required} required prerequisites done
          </span>
          {[...readiness.blocking, ...readiness.at_risk, ...readiness.warnings, ...readiness.complete].length > 0 && (
            <ul className="ai-list">
              {[...readiness.blocking, ...readiness.at_risk].map((item) => (
                <li key={item.prerequisite_id}>
                  {item.title} <span className="muted">({item.reason.replace('_', ' ')})</span>
                </li>
              ))}
              {readiness.warnings.map((item) => (
                <li key={item.prerequisite_id}>
                  {item.title} <span className="muted">(optional, not done)</span>
                </li>
              ))}
              {readiness.complete.map((item) => (
                <li key={item.prerequisite_id}>
                  {item.title} <span className="muted">(done)</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <form onSubmit={handleRequirement}>
        <div className="ai-row">
          <select
            className="ai-input"
            style={{ flex: '0 0 130px' }}
            value={reqKind}
            onChange={(e) => {
              setReqKind(e.target.value as 'action_item' | 'document');
              loadOpenItems();
            }}
            aria-label="Requirement type"
          >
            <option value="action_item">Action item</option>
            <option value="document">Document</option>
          </select>
          {reqKind === 'action_item' ? (
            <select className="ai-input" value={reqItem} onFocus={loadOpenItems} onChange={(e) => setReqItem(e.target.value)} aria-label="Required action item">
              <option value="">Must be done first…</option>
              {openItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.description}
                </option>
              ))}
            </select>
          ) : (
            <>
              <input className="ai-input" value={reqTitle} onChange={(e) => setReqTitle(e.target.value)} placeholder="Document needed" aria-label="Required document" />
              <input className="ai-input" style={{ flex: '0 0 140px' }} type="date" value={reqDue} onChange={(e) => setReqDue(e.target.value)} aria-label="Document due date" />
            </>
          )}
        </div>
        <div className="ai-row">
          <label className="muted ai-small">
            <input type="checkbox" checked={reqRequired} onChange={(e) => setReqRequired(e.target.checked)} /> Required
          </label>
          <button type="submit" className="btn btn-small btn-primary" disabled={saving}>
            Add requirement
          </button>
        </div>
      </form>

      <h3 className="panel-heading">Depends on</h3>
      {deps && deps.upstream.length === 0 && <p className="muted">No earlier meetings.</p>}
      {deps && deps.upstream.length > 0 && (
        <ul className="ai-items">
          {deps.upstream.map((d) => (
            <li key={d.dependency_id} className="ai-item">
              <div className="ai-item-main">
                <span className="ai-item-text">{d.upstream.title}</span>
                <span className="ai-item-meta">
                  {dayFmt.format(new Date(d.upstream.start_time))} · at least {d.min_gap_hours} h before · {d.status}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form className="ai-row" onSubmit={handleAdd}>
        <select className="ai-input" style={{ flex: 1, minWidth: 0 }} value={upstreamId} onChange={(e) => setUpstreamId(e.target.value)} aria-label="Earlier meeting">
          <option value="">Add an earlier meeting…</option>
          {candidates
            .filter((m) => !linked.has(m.id))
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.title} ({dayFmt.format(new Date(m.start_time))})
              </option>
            ))}
        </select>
        <input
          className="ai-input ai-small"
          type="number"
          min={0}
          max={8760}
          value={gapHours}
          onChange={(e) => setGapHours(e.target.value)}
          aria-label="Minimum gap in hours"
          style={{ flex: '0 0 64px' }}
        />
        <span className="muted ai-small">h gap</span>
        <button type="submit" className="btn btn-small btn-primary" disabled={saving}>
          Add
        </button>
      </form>

      <h3 className="panel-heading">Meetings waiting on this one</h3>
      {deps && deps.downstream.length === 0 && <p className="muted">None.</p>}
      {deps && deps.downstream.length > 0 && (
        <ul className="ai-items">
          {deps.downstream.map((d) => (
            <li key={d.dependency_id} className="ai-item">
              <div className="ai-item-main">
                <span className="ai-item-text">{d.meeting.title}</span>
                <span className="ai-item-meta">
                  {dayFmt.format(new Date(d.meeting.start_time))} · {d.status}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {error && <p className="form-error">{error}</p>}
    </section>
  );
}
