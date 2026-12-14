import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { ActionItemSuggestions, ProposedActionItem, rejectionLabel, suggestActionItems } from '../api/ai';
import {
  ACTION_ITEM_TRANSITIONS,
  ActionItem,
  ActionItemStatus,
  createActionItem,
  fetchActionItems,
  MeetingDetail,
  updateActionItem,
  updateActionItemStatus,
} from '../api/meetings';
import { AiErrorMessage, ModeBadge, RunDetails, Thinking, useAiRequest, useElapsed } from './shared';
import './AI.css';

const dueFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

const STATUS_LABEL: Record<ActionItemStatus, string> = {
  proposed: 'Proposed by AI',
  open: 'Open',
  done: 'Done',
  dropped: 'Dropped',
  rejected: 'Rejected',
};

const ACTION_LABEL: Record<ActionItemStatus, string> = {
  open: 'Confirm',
  rejected: 'Reject',
  done: 'Mark done',
  dropped: 'Drop',
  proposed: 'Propose',
};

const toDueDate = (day: string) => (day ? `${day}T17:00:00.000Z` : null);
const toDayInput = (due: string | null) => (due ? due.slice(0, 10) : '');

function formatDue(due: string | null) {
  if (!due) return null;
  // Date-only values are calendar dates: show them without a time zone shift.
  const date = /^\d{4}-\d{2}-\d{2}$/.test(due) ? new Date(`${due}T12:00:00`) : new Date(due);
  return Number.isNaN(date.getTime()) ? due : dueFmt.format(date);
}

// The meeting's action items, plus "notes to action items": the AI Service
// proposes items from notes (checked against the notes and participants), the
// user picks which to keep, and the picked ones are saved to the Monolith as
// "proposed" until someone confirms them.
export default function ActionItemsSection({ meeting, onItemsChanged }: { meeting: MeetingDetail; onItemsChanged?: () => void }) {
  const people = useMemo(() => {
    const map = new Map<number, string>([[meeting.organizer_id, meeting.organizer.name]]);
    meeting.attendees.forEach((a) => map.set(a.user_id, a.name));
    return map;
  }, [meeting]);
  const ownerName = (id: number | null) => (id == null ? 'No owner' : people.get(id) ?? `User ${id}`);

  // ---- Existing items ----
  const [items, setItems] = useState<ActionItem[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await fetchActionItems(meeting.id));
      setListError(null);
    } catch (err) {
      setListError((err as Error).message);
    }
  }, [meeting.id]);

  useEffect(() => {
    load();
  }, [load]);

  const changeStatus = async (item: ActionItem, status: ActionItemStatus) => {
    setBusyId(item.id);
    try {
      const updated = await updateActionItemStatus(item.id, status);
      setItems((current) => current?.map((i) => (i.id === item.id ? { ...i, ...updated } : i)) ?? null);
      setListError(null);
      onItemsChanged?.();
    } catch (err) {
      setListError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  // ---- Manual items and edits ----
  const [newText, setNewText] = useState('');
  const [newOwner, setNewOwner] = useState('');
  const [newDue, setNewDue] = useState('');
  const [editing, setEditing] = useState<{ id: number; owner: string; due: string } | null>(null);

  const addManual = async (e: FormEvent) => {
    e.preventDefault();
    if (!newText.trim()) return setListError('Describe the action item.');
    setBusyId(-1);
    try {
      await createActionItem(meeting.id, {
        description: newText.trim(),
        owner_id: newOwner ? Number(newOwner) : null,
        due_date: toDueDate(newDue),
      });
      setNewText('');
      setNewOwner('');
      setNewDue('');
      load();
      onItemsChanged?.();
    } catch (err) {
      setListError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    setBusyId(editing.id);
    try {
      const updated = await updateActionItem(editing.id, {
        owner_id: editing.owner ? Number(editing.owner) : null,
        due_date: toDueDate(editing.due),
      });
      setItems((current) => current?.map((i) => (i.id === updated.id ? { ...i, ...updated } : i)) ?? null);
      setEditing(null);
      setListError(null);
      onItemsChanged?.();
    } catch (err) {
      setListError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const ownerOptions = Array.from(people.entries()).map(([id, name]) => (
    <option key={id} value={id}>
      {name}
    </option>
  ));

  // ---- Notes to suggestions ----
  const [notes, setNotes] = useState('');
  const [suggestions, setSuggestions] = useState<ActionItemSuggestions | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const [saveErrors, setSaveErrors] = useState<string[]>([]);
  const ai = useAiRequest<ActionItemSuggestions>();
  const seconds = useElapsed(ai.running);

  const suggest = async () => {
    setSaveErrors([]);
    const data = await ai.run((signal) => suggestActionItems(meeting.id, notes, signal));
    if (data) {
      setSuggestions(data);
      setSelected(new Set(data.proposed.map((_, i) => i)));
    }
  };

  const toggle = (index: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  // Saves exactly the reviewed items (the chain is not run again, which could
  // return different items). The Monolith re-checks owners and dates.
  const saveSelected = async () => {
    if (!suggestions) return;
    setSaving(true);
    const errors: string[] = [];
    const kept: ProposedActionItem[] = [];
    for (let index = 0; index < suggestions.proposed.length; index += 1) {
      const item = suggestions.proposed[index];
      if (!selected.has(index)) continue;
      try {
        await createActionItem(meeting.id, { ...item, origin: 'ai' });
      } catch (err) {
        errors.push(`“${item.description}”: ${(err as Error).message}`);
        kept.push(item);
      }
    }
    setSaving(false);
    setSaveErrors(errors);
    if (errors.length === 0) {
      setSuggestions(null);
      setNotes('');
    } else {
      // Leave only the items that failed, so they can be retried or dropped.
      setSuggestions({ ...suggestions, proposed: kept });
      setSelected(new Set(kept.map((_, i) => i)));
    }
    load();
  };

  return (
    <section className="ai-section" aria-label="Action items">
      <h3 className="panel-heading">Action items{items ? ` (${items.length})` : ''}</h3>
      {listError && <p className="form-error">{listError}</p>}
      {!items && !listError && <p className="muted">Loading action items…</p>}
      {items && items.length === 0 && <p className="muted">No action items yet.</p>}
      {items && items.length > 0 && (
        <ul className="ai-items">
          {items.map((item) => (
            <li key={item.id} className={`ai-item ai-item-${item.status}`}>
              <div className="ai-item-main">
                <span className="ai-item-text">{item.description}</span>
                <span className="ai-item-meta">
                  <span className={`ai-status ai-status-${item.status}`}>{STATUS_LABEL[item.status]}</span>
                  {ownerName(item.owner_id)}
                  {item.due_date && <> · due {formatDue(item.due_date)}</>}
                  {item.origin === 'ai' && <> · from AI</>}
                </span>
                {item.evidence_quote && <q className="ai-quote">{item.evidence_quote}</q>}
                {editing?.id === item.id && (
                  <div className="ai-row">
                    <select className="ai-input" value={editing.owner} onChange={(e) => setEditing({ ...editing, owner: e.target.value })} aria-label="Owner">
                      <option value="">No owner</option>
                      {ownerOptions}
                    </select>
                    <input className="ai-input" type="date" value={editing.due} onChange={(e) => setEditing({ ...editing, due: e.target.value })} aria-label="Due date" />
                    <button type="button" className="btn btn-small btn-primary" disabled={busyId === item.id} onClick={saveEdit}>
                      Save
                    </button>
                    <button type="button" className="btn btn-small" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </div>
                )}
              </div>
              {ACTION_ITEM_TRANSITIONS[item.status].length > 0 && (
                <div className="ai-item-actions">
                  {(item.status === 'open' || item.status === 'proposed') && editing?.id !== item.id && (
                    <button
                      type="button"
                      className="btn btn-small"
                      onClick={() => setEditing({ id: item.id, owner: item.owner_id ? String(item.owner_id) : '', due: toDayInput(item.due_date) })}
                    >
                      Edit
                    </button>
                  )}
                  {ACTION_ITEM_TRANSITIONS[item.status].map((next) => (
                    <button
                      key={next}
                      type="button"
                      className={`btn btn-small${next === 'open' && item.status === 'proposed' ? ' btn-primary' : ''}`}
                      disabled={busyId === item.id}
                      onClick={() => changeStatus(item, next)}
                    >
                      {item.status === 'done' && next === 'open' ? 'Reopen' : ACTION_LABEL[next]}
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <h4 className="ai-subheading">Add an action item</h4>
      <form onSubmit={addManual}>
        <input
          className="ai-input"
          style={{ width: '100%', boxSizing: 'border-box' }}
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          placeholder="What needs to be done?"
          aria-label="New action item"
        />
        <div className="ai-row">
          <select className="ai-input" value={newOwner} onChange={(e) => setNewOwner(e.target.value)} aria-label="New action item owner">
            <option value="">No owner</option>
            {ownerOptions}
          </select>
          <input className="ai-input" type="date" value={newDue} onChange={(e) => setNewDue(e.target.value)} aria-label="New action item due date" />
          <button type="submit" className="btn btn-small btn-primary" disabled={busyId === -1}>
            Add
          </button>
        </div>
      </form>

      <h4 className="ai-subheading">From meeting notes</h4>
      <label className="field ai-notes">
        <span className="muted ai-small">Paste the notes; the AI suggests action items for this meeting's participants.</span>
        <textarea
          rows={5}
          value={notes}
          maxLength={20000}
          placeholder="e.g. Daniel will send the roadmap summary by 2026-12-15."
          onChange={(e) => setNotes(e.target.value)}
          disabled={ai.running || saving}
        />
      </label>
      <div className="ai-row">
        <button type="button" className="btn btn-primary" onClick={suggest} disabled={ai.running || saving || !notes.trim()}>
          Suggest action items
        </button>
      </div>

      {ai.running && <Thinking seconds={seconds} onCancel={ai.cancel} what="Reading the notes" />}
      {ai.error && <AiErrorMessage error={ai.error} />}

      {suggestions && !ai.running && (
        <div className="ai-result">
          <ModeBadge mode={suggestions.mode} />
          {suggestions.proposed.length === 0 ? (
            <p className="muted">No action items found in these notes.</p>
          ) : (
            <ul className="ai-items">
              {suggestions.proposed.map((item, index) => (
                <li key={index} className="ai-item">
                  <label className="ai-pick">
                    <input type="checkbox" checked={selected.has(index)} onChange={() => toggle(index)} disabled={saving} />
                    <span className="ai-item-main">
                      <span className="ai-item-text">{item.description}</span>
                      <span className="ai-item-meta">
                        {ownerName(item.owner_id)}
                        {item.due_date && <> · due {formatDue(item.due_date)}</>}
                      </span>
                      <q className="ai-quote">{item.evidence_quote}</q>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}

          {suggestions.rejected.length > 0 && (
            <details className="ai-details">
              <summary>{suggestions.rejected.length} suggestion(s) left out by the checks</summary>
              <ul className="ai-list">
                {suggestions.rejected.map((r, i) => {
                  const d = (r.item as { description?: unknown } | null)?.description;
                  return (
                    <li key={i}>
                      {typeof d === 'string' ? `“${d}”` : 'An item'} <span className="muted">· {rejectionLabel(r.reason)}</span>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}

          {saveErrors.length > 0 && (
            <div className="form-error">
              Some items weren't saved:
              <ul className="ai-list">
                {saveErrors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          )}

          {suggestions.proposed.length > 0 && (
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={() => setSuggestions(null)} disabled={saving}>
                Discard
              </button>
              <button type="button" className="btn btn-primary" onClick={saveSelected} disabled={saving || selected.size === 0}>
                {saving ? 'Saving…' : `Save ${selected.size} action items`}
              </button>
            </div>
          )}
          <RunDetails requestId={suggestions.request_id} steps={suggestions.steps} />
        </div>
      )}
    </section>
  );
}
