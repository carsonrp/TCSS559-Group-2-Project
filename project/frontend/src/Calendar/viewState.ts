// Remembers where the calendar was (view, date and time-of-day scroll) so a
// page reload, or switching to another tab and back, opens it in the same
// place. Kept in sessionStorage: it survives reloads of this browser tab, and
// a new tab or a new visit starts on today again.

const STORAGE_KEY = 'meetingloop.calendarView';

export const VIEWS = ['dayGridMonth', 'timeGridWeek', 'timeGridDay', 'listWeek'] as const;
export const DEFAULT_VIEW = 'timeGridWeek';
export const DEFAULT_SCROLL_TIME = '07:00:00';

export interface CalendarPosition {
  /** FullCalendar view type, e.g. "timeGridWeek". */
  view: string;
  /** ISO date-time inside the visible range (the view's current start). */
  date: string;
  /** Time of day at the top of the time grid, "HH:MM:SS". */
  scrollTime?: string;
}

export function readPosition(): CalendarPosition | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null');
    if (!saved || !(VIEWS as readonly string[]).includes(saved.view) || Number.isNaN(Date.parse(saved.date))) {
      return null;
    }
    const scrollTime = /^\d{2}:\d{2}:\d{2}$/.test(saved.scrollTime) ? saved.scrollTime : undefined;
    return { view: saved.view, date: saved.date, scrollTime };
  } catch {
    return null;
  }
}

export function savePosition(changes: Partial<CalendarPosition>) {
  try {
    const current = readPosition() ?? { view: DEFAULT_VIEW, date: new Date().toISOString() };
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, ...changes }));
  } catch {
    // Storage unavailable (private mode, quota): the calendar just opens on today.
  }
}

/**
 * Time of day shown at the top of a time grid that is scrolled to `scrollTop`
 * of `scrollHeight` (the grid covers 24 hours), rounded to 15 minutes.
 */
export function scrollTimeFrom(scrollTop: number, scrollHeight: number) {
  if (scrollHeight <= 0) return DEFAULT_SCROLL_TIME;
  const minutes = Math.round(((scrollTop / scrollHeight) * 24 * 60) / 15) * 15;
  const clamped = Math.min(Math.max(minutes, 0), 23 * 60 + 45);
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}:00`;
}
