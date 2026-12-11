import { useCallback, useEffect, useRef, useState } from 'react';
import type { UIEvent } from 'react';
import FullCalendar from '@fullcalendar/react';
import type {
  CalendarRef,
  DateSelectInfo,
  DatesSetInfo,
  EventClickInfo,
  EventInput,
  EventSourceFuncInfo,
} from '@fullcalendar/react';
import themePlugin from '@fullcalendar/react/themes/monarch';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import timeGridPlugin from '@fullcalendar/react/timegrid';
import listPlugin from '@fullcalendar/react/list';
import interactionPlugin from '@fullcalendar/react/interaction';

// stylesheets
import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/monarch/theme.css';
import '@fullcalendar/react/themes/monarch/palettes/purple.css';
import './Calendar.css';

import { API_BASE_LABEL, fetchMeetings, MeetingSummary } from '../api/meetings';
import { statusColor, statusLabel, STATUS_COLORS } from './status';
import MeetingDetails from './MeetingDetails';
import CreateMeetingDialog from './CreateMeetingDialog';
import AudioMeetingDialog from '../AI/AudioMeetingDialog';
import type { MeetingDraft } from '../api/ai';
import { DEFAULT_SCROLL_TIME, DEFAULT_VIEW, readPosition, savePosition, scrollTimeFrom } from './viewState';

function toEvent(meeting: MeetingSummary): EventInput {
  return {
    id: String(meeting.id),
    title: meeting.title,
    start: meeting.start_time,
    end: meeting.end_time,
    color: statusColor(meeting.status),
    // The dark palette would otherwise use dark event text; white reads well on every status color.
    contrastColor: '#ffffff',
    extendedProps: { meeting },
  };
}

export default function Calendar() {
  const calendarRef = useRef<CalendarRef>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedMeetingId, setSelectedMeetingId] = useState<number | null>(null);
  const [newRange, setNewRange] = useState<{ start: Date; end: Date; draft?: MeetingDraft } | null>(null);
  const [audioOpen, setAudioOpen] = useState(false);
  // Where the calendar was before a reload or a tab switch. Read once: the
  // initial* options only apply when the calendar first renders.
  const [startPosition] = useState(readPosition);

  // Remember the view and date whenever they change (navigation, view buttons).
  const handleDatesSet = useCallback((info: DatesSetInfo) => {
    savePosition({ view: info.view.type, date: info.view.currentStart.toISOString() });
  }, []);

  // Remember how far the time grid is scrolled, as a time of day. Scroll
  // events are frequent, so the write waits until scrolling pauses.
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const handleScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const view = calendarRef.current?.getApi().view.type ?? '';
    if (!view.startsWith('timeGrid') || target.scrollHeight <= target.clientHeight) return;
    const { scrollTop, scrollHeight } = target;
    clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => savePosition({ scrollTime: scrollTimeFrom(scrollTop, scrollHeight) }), 200);
  }, []);
  useEffect(() => () => clearTimeout(scrollTimer.current), []);

  // FullCalendar calls this whenever the visible date range changes.
  const loadEvents = useCallback(async (info: EventSourceFuncInfo): Promise<EventInput[]> => {
    try {
      const meetings = await fetchMeetings(info.start, info.end);
      setError(null);
      return meetings.map(toEvent);
    } catch (err) {
      setError(
        `Couldn't load meetings: ${(err as Error).message}. Is the backend running at ${API_BASE_LABEL}?`
      );
      return [];
    }
  }, []);

  const handleEventClick = (info: EventClickInfo) => {
    info.jsEvent.preventDefault();
    setSelectedMeetingId(Number(info.event.id));
  };

  const handleSelect = (info: DateSelectInfo) => {
    let { start, end } = info;
    // Selecting whole days in month view: default to a 1-hour 9am meeting on the first day.
    if (info.allDay) {
      start = new Date(start);
      start.setHours(9, 0, 0, 0);
      end = new Date(start.getTime() + 60 * 60 * 1000);
    }
    setNewRange({ start, end });
    calendarRef.current?.getApi().unselect();
  };

  const openNewMeeting = () => {
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() + 1);
    setNewRange({ start, end: new Date(start.getTime() + 60 * 60 * 1000) });
  };

  // An AI draft from audio opens the regular form, prefilled; the user creates it.
  const handleDraft = (draft: MeetingDraft) => {
    const start = draft.start_time ? new Date(draft.start_time) : null;
    const end = draft.end_time ? new Date(draft.end_time) : null;
    if (start && end) {
      setNewRange({ start, end, draft });
    } else {
      const next = new Date();
      next.setMinutes(0, 0, 0);
      next.setHours(next.getHours() + 1);
      setNewRange({ start: next, end: new Date(next.getTime() + 60 * 60 * 1000), draft });
    }
    setAudioOpen(false);
  };

  const handleCreated = (id: number) => {
    setNewRange(null);
    calendarRef.current?.getApi().refetchEvents();
    setSelectedMeetingId(id);
  };

  return (
    <div className="calendar-page">
      <div className="calendar-toolbar">
        <div className="calendar-legend">
          {Object.keys(STATUS_COLORS).map((status) => (
            <span key={status} className="legend-item">
              <span className="legend-dot" style={{ background: STATUS_COLORS[status] }} />
              {statusLabel(status)}
            </span>
          ))}
        </div>
        <div className="calendar-actions">
          <button type="button" className="btn" onClick={() => setAudioOpen(true)} title="Record or upload audio, then review the meeting">
            🎙 From audio
          </button>
          <button type="button" className="btn btn-primary" onClick={openNewMeeting}>
            + New meeting
          </button>
        </div>
      </div>

      {error && <div className="calendar-error">{error}</div>}

      <div className="calendar-shell" onScrollCapture={handleScroll}>
        <FullCalendar
          ref={calendarRef}
          plugins={[themePlugin, dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
          initialView={startPosition?.view ?? DEFAULT_VIEW}
          initialDate={startPosition?.date}
          datesSet={handleDatesSet}
          headerToolbar={{
            start: 'prev,next today',
            center: 'title',
            end: 'dayGridMonth,timeGridWeek,timeGridDay,listWeek',
          }}
          // Fixed height: time-grid views scroll internally through the full 24 hours,
          // so meetings at any hour (e.g. across time zones) are never hidden.
          height={760}
          nowIndicator
          navLinks
          dayMaxEvents
          selectable
          selectMirror
          scrollTime={startPosition?.scrollTime ?? DEFAULT_SCROLL_TIME}
          // Keep the scroll position when moving between weeks or days.
          scrollTimeReset={false}
          businessHours={{ daysOfWeek: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '17:00' }}
          events={loadEvents}
          eventClick={handleEventClick}
          select={handleSelect}
        />
      </div>

      {selectedMeetingId !== null && (
        <MeetingDetails
          meetingId={selectedMeetingId}
          onClose={() => setSelectedMeetingId(null)}
          onChanged={() => calendarRef.current?.getApi().refetchEvents()}
        />
      )}

      {audioOpen && <AudioMeetingDialog onClose={() => setAudioOpen(false)} onDraft={handleDraft} />}

      {newRange && (
        <CreateMeetingDialog
          initialStart={newRange.start}
          initialEnd={newRange.end}
          draft={newRange.draft}
          onClose={() => setNewRange(null)}
          onCreated={handleCreated}
        />
      )}
    </div>
  );
}
