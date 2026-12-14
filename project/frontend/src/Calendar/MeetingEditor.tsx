import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { addAttendee, deleteMeeting, fetchUsers, MeetingDetail, Person, removeAttendee, updateMeeting } from '../api/meetings';

function toLocalInput(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface Props {
  meeting: MeetingDetail;
  onSaved: () => void;
  onDeleted: () => void;
}

export function MeetingActions({ meeting, onSaved, onDeleted }: Props) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [title, setTitle] = useState(meeting.title);
  const [start, setStart] = useState(toLocalInput(meeting.start_time));
  const [end, setEnd] = useState(toLocalInput(meeting.end_time));
  const [description, setDescription] = useState(meeting.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setTitle(meeting.title);
    setStart(toLocalInput(meeting.start_time));
    setEnd(toLocalInput(meeting.end_time));
    setDescription(meeting.description ?? '');
    setConfirmDelete(false);
  }, [meeting.title, meeting.start_time, meeting.end_time, meeting.description, meeting.status]);

  const run = async (action: () => Promise<unknown>, after: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      after();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return setError('Title is required.');
    if (new Date(end) <= new Date(start)) return setError('End time must be after start time.');
    const requested = new Date(start).toISOString();
    run(
      async () => {
        const saved = await updateMeeting(meeting.id, {
          title: title.trim(),
          description: description.trim(),
          start_time: requested,
          end_time: new Date(end).toISOString(),
        });
        if (saved && new Date(saved.start_time).toISOString() !== requested) {
          const when = new Date(saved.start_time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
          setNotice(`Moved to ${when}, the earliest time allowed by the meetings it depends on.`);
        } else {
          setNotice(null);
        }
      },
      () => {
        setEditing(false);
        onSaved();
      }
    );
  };

  const cancelled = meeting.status === 'cancelled';

  return (
    <div className="meeting-actions">
      {!editing && (
        <div className="ai-row">
          <button type="button" className="btn btn-small" onClick={() => setEditing(true)} disabled={busy}>
            Edit
          </button>
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() => run(() => updateMeeting(meeting.id, { status: cancelled ? 'scheduled' : 'cancelled' }), onSaved)}
          >
            {cancelled ? 'Restore meeting' : 'Cancel meeting'}
          </button>
          {!confirmDelete ? (
            <button type="button" className="btn btn-small" disabled={busy} onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-small btn-primary" disabled={busy} onClick={() =>
                  run(
                    () =>
                      deleteMeeting(meeting.id).catch((err) => {
                        if ((err as { status?: number }).status === 409 || /foreign key|still referenced/i.test((err as Error).message)) {
                          throw new Error('This meeting is linked to other meetings or action items, so it can’t be deleted. Cancel it instead.');
                        }
                        throw err;
                      }),
                    onDeleted
                  )
                }>
                Delete for good
              </button>
              <button type="button" className="btn btn-small" onClick={() => setConfirmDelete(false)}>
                Keep it
              </button>
            </>
          )}
        </div>
      )}

      {editing && (
        <form onSubmit={save}>
          <label className="field">
            <span>Title</span>
            <input className="ai-input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <div className="field-row">
            <label className="field">
              <span>Starts</span>
              <input className="ai-input" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label className="field">
              <span>Ends</span>
              <input className="ai-input" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>Description</span>
            <textarea className="ai-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Save changes
            </button>
          </div>
        </form>
      )}

      {notice && <p className="muted ai-small">{notice}</p>}
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}

export function AttendeeList({
  meeting,
  onChanged,
  renderPerson,
}: {
  meeting: MeetingDetail;
  onChanged: () => void;
  renderPerson: (attendee: MeetingDetail['attendees'][number]) => ReactNode;
}) {
  const [users, setUsers] = useState<Person[]>([]);
  const [userId, setUserId] = useState('');
  const [required, setRequired] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchUsers()
      .then(setUsers)
      .catch(() => setUsers([]));
  }, []);

  const taken = new Set([meeting.organizer_id, ...meeting.attendees.map((a) => a.user_id)]);

  const change = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setUserId('');
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!userId) return setError('Choose a person to add.');
    change(() => addAttendee(meeting.id, Number(userId), required));
  };

  return (
    <>
      <ul className="people">
        {meeting.attendees.map((a) => (
          <li key={a.user_id} className="attendee-row">
            {renderPerson(a)}
            <button
              type="button"
              className="btn btn-small"
              aria-label={`Remove ${a.name}`}
              disabled={busy}
              onClick={() => change(() => removeAttendee(meeting.id, a.user_id))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form className="ai-row" onSubmit={add}>
        <select className="ai-input" value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Person to add">
          <option value="">Add a person…</option>
          {users
            .filter((u) => !taken.has(u.id))
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
        </select>
        <label className="muted ai-small">
          <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required
        </label>
        <button type="submit" className="btn btn-small btn-primary" disabled={busy}>
          Add
        </button>
      </form>
      {error && <p className="form-error">{error}</p>}
    </>
  );
}
