import { useCallback, useEffect, useState } from 'react';
import { fetchMeeting, MeetingDetail } from '../api/meetings';
import { statusColor, statusLabel } from './status';
import MeetingInsightsSection from '../Insights/MeetingInsightsSection';
import { isAdmin, useSession } from '../api/auth';
import AiBriefingSection from '../AI/AiBriefingSection';
import ActionItemsSection from '../AI/ActionItemsSection';
import DependenciesSection from './DependenciesSection';
import { AttendeeList, MeetingActions } from './MeetingEditor';

interface Props {
  meetingId: number;
  onClose: () => void;
  /** The meeting changed (for example moved by the AI briefing): refresh the calendar. */
  onChanged?: () => void;
}

const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export default function MeetingDetails({ meetingId, onClose, onChanged }: Props) {
  // Meeting Insights are admin-only.
  const admin = isAdmin(useSession());
  const [meeting, setMeeting] = useState<MeetingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [itemsVersion, setItemsVersion] = useState(0);

  useEffect(() => {
    let active = true;
    setMeeting(null);
    setError(null);
    fetchMeeting(meetingId)
      .then((m) => active && setMeeting(m))
      .catch((err) => active && setError((err as Error).message));
    return () => {
      active = false;
    };
  }, [meetingId]);

  // After a reschedule: reload this meeting and let the calendar refetch
  // (dependency rules may have moved other meetings too).
  const handleRescheduled = useCallback(() => {
    fetchMeeting(meetingId)
      .then(setMeeting)
      .catch((err) => setError((err as Error).message));
    onChanged?.();
  }, [meetingId, onChanged]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="overlay" onClick={onClose}>
      <aside className="panel" role="dialog" aria-label="Meeting details" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="panel-close" aria-label="Close" onClick={onClose}>
          ×
        </button>

        {error && <p className="form-error">{error}</p>}
        {!meeting && !error && <p className="muted">Loading…</p>}

        {meeting && (
          <>
            <span className="status-pill" style={{ background: statusColor(meeting.status) }}>
              {statusLabel(meeting.status)}
            </span>
            <h2 className="panel-title">{meeting.title}</h2>
            <p className="panel-when">
              {dateFmt.format(new Date(meeting.start_time))}
              <br />
              {timeFmt.format(new Date(meeting.start_time))} – {timeFmt.format(new Date(meeting.end_time))}
            </p>

            {meeting.description && <p className="panel-description">{meeting.description}</p>}

            <MeetingActions
              key={meeting.id}
              meeting={meeting}
              onSaved={handleRescheduled}
              onDeleted={() => {
                onChanged?.();
                onClose();
              }}
            />

            <h3 className="panel-heading">Organizer</h3>
            <PersonRow name={meeting.organizer.name} sub={`${meeting.organizer.role} · ${meeting.organizer.email}`} />

            <h3 className="panel-heading">Attendees ({meeting.attendees.length})</h3>
            <AttendeeList
              meeting={meeting}
              onChanged={handleRescheduled}
              renderPerson={(a) => <PersonRow name={a.name} sub={`${a.role} · ${a.timezone}`} tag={a.required ? undefined : 'Optional'} />}
            />

            <DependenciesSection key={meeting.start_time} meeting={meeting} refreshKey={itemsVersion} />

            {admin && <MeetingInsightsSection meetingId={meeting.id} />}

            <AiBriefingSection meeting={meeting} onRescheduled={handleRescheduled} />
            <ActionItemsSection meeting={meeting} onItemsChanged={() => setItemsVersion((v) => v + 1)} />
          </>
        )}
      </aside>
    </div>
  );
}

function PersonRow({ name, sub, tag }: { name: string; sub: string; tag?: string }) {
  const initials = name
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('');
  return (
    <div className="person">
      <span className="avatar">{initials}</span>
      <span className="person-text">
        <span className="person-name">
          {name} {tag && <span className="tag">{tag}</span>}
        </span>
        <span className="person-sub">{sub}</span>
      </span>
    </div>
  );
}
