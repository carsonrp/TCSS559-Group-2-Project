import { useCallback, useEffect, useRef, useState } from 'react';
import type { InsightsDay } from '../api/meetings';
import { formatHours } from './format';

// Person-hours per day: one series, so no legend (the title names it).
// Columns are capped at 24px with a 4px rounded top and a square baseline;
// the whole day band is the hover/focus target; the tallest day is the only
// direct label, and the table view carries every value.

const HEIGHT = 220;
const MARGIN = { top: 20, right: 8, bottom: 28, left: 40 };
const MAX_BAR = 24;
const RADIUS = 4;

const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const longFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

/** 'YYYY-MM-DD' as a local Date (no UTC shift). */
function parseDay(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Clean axis ticks: 0 and 3–5 round steps that cover max. */
export function niceTicks(max: number) {
  if (max <= 0) return [0, 1];
  const rough = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? 10 * magnitude;
  const ticks = [];
  for (let t = 0; t < max + step * 0.999; t += step) ticks.push(Number(t.toFixed(6)));
  return ticks;
}

function columnPath(x: number, y: number, width: number, height: number) {
  const r = Math.min(RADIUS, width / 2, height);
  const bottom = y + height;
  return `M${x},${bottom}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${bottom}Z`;
}

/** Measures the chart host; a callback ref so it follows the node across chart/table switches. */
function useWidth() {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) return;
    setWidth(node.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.current.observe(node);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [ref, width] as const;
}

function dayDescription(day: InsightsDay) {
  return `${longFmt.format(parseDay(day.date))}: ${formatHours(day.person_hours)} person-hours, ${day.meetings} meeting${
    day.meetings === 1 ? '' : 's'
  }, ${formatHours(day.meeting_hours)} meeting hours`;
}

export default function DailyChart({ days, timeZone }: { days: InsightsDay[]; timeZone: string }) {
  const [hostRef, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  const today = (() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  })();

  const max = Math.max(0, ...days.map((d) => d.person_hours));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const innerW = Math.max(0, width - MARGIN.left - MARGIN.right);
  const innerH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const band = days.length ? innerW / days.length : 0;
  const barW = Math.max(2, Math.min(MAX_BAR, band - 2));
  const y = (value: number) => MARGIN.top + innerH - (value / top) * innerH;
  const peak = days.reduce((best, d, i) => (d.person_hours > (days[best]?.person_hours ?? -1) ? i : best), 0);
  // Show every label on a week; thin them out so month labels never collide.
  const labelEvery = days.length <= 7 ? 1 : Math.max(1, Math.ceil(28 / Math.max(band, 1)));

  const activeDay = active !== null ? days[active] : null;

  return (
    <div className="daily-chart">
      <div className="daily-chart-head">
        <p className="card-note daily-chart-note">
          Hours × participants, counted on the day each meeting starts ({timeZone.replace(/_/g, ' ')}).
        </p>
        <button type="button" className="btn btn-small" onClick={() => setShowTable((v) => !v)} aria-pressed={showTable}>
          {showTable ? 'Show chart' : 'Show table'}
        </button>
      </div>

      {showTable ? (
        <div className="table-wrap">
          <table className="insights-table">
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col" className="num">Meetings</th>
                <th scope="col" className="num">Meeting hours</th>
                <th scope="col" className="num">Person-hours</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date}>
                  <td>{longFmt.format(parseDay(d.date))}</td>
                  <td className="num">{d.meetings}</td>
                  <td className="num">{formatHours(d.meeting_hours)}</td>
                  <td className="num">{formatHours(d.person_hours)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart-host" ref={hostRef}>
          {width > 0 && (
            <svg
              width={width}
              height={HEIGHT}
              role="img"
              aria-label={`Person-hours per day. Peak ${formatHours(max)} on ${
                days[peak] ? longFmt.format(parseDay(days[peak].date)) : 'no day'
              }.`}
              onMouseLeave={() => setActive(null)}
            >
              {ticks.map((t) => (
                <g key={t}>
                  <line
                    x1={MARGIN.left}
                    x2={width - MARGIN.right}
                    y1={y(t)}
                    y2={y(t)}
                    stroke="var(--chart-grid)"
                    strokeWidth={1}
                    shapeRendering="crispEdges"
                  />
                  <text x={MARGIN.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="axis-text">
                    {formatHours(t)}
                  </text>
                </g>
              ))}

              {days.map((d, i) => {
                const cx = MARGIN.left + band * i + band / 2;
                const barTop = y(d.person_hours);
                const barH = MARGIN.top + innerH - barTop;
                const date = parseDay(d.date);
                const isToday = d.date === today;
                return (
                  <g
                    key={d.date}
                    className={`day-col${active === i ? ' active' : ''}`}
                    tabIndex={0}
                    role="img"
                    aria-label={dayDescription(d)}
                    onMouseEnter={() => setActive(i)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                  >
                    {/* Hit target: the full day band, bigger than the mark. */}
                    <rect x={MARGIN.left + band * i} y={MARGIN.top} width={band} height={innerH} fill="transparent" />
                    {d.person_hours > 0 && (
                      <path d={columnPath(cx - barW / 2, barTop, barW, barH)} fill="var(--chart-series)" className="day-bar" />
                    )}
                    {i === peak && max > 0 && (
                      <text x={cx} y={barTop - 6} textAnchor="middle" className="value-text">
                        {formatHours(d.person_hours)}
                      </text>
                    )}
                    {i % labelEvery === 0 && (
                      <text
                        x={cx}
                        y={HEIGHT - MARGIN.bottom + 18}
                        textAnchor="middle"
                        className={`axis-text${isToday ? ' axis-today' : ''}`}
                      >
                        {days.length <= 7 ? `${weekdayFmt.format(date)} ${date.getDate()}` : date.getDate()}
                      </text>
                    )}
                  </g>
                );
              })}

              <line
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={MARGIN.top + innerH}
                y2={MARGIN.top + innerH}
                stroke="var(--border)"
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
            </svg>
          )}
          {activeDay && active !== null && (
            <div
              className="chart-tip chart-tip-card"
              role="status"
              style={{
                left: Math.min(Math.max(MARGIN.left + band * active + band / 2, 80), width - 80),
                top: Math.min(y(activeDay.person_hours), MARGIN.top + innerH - 4),
              }}
            >
              <strong>{longFmt.format(parseDay(activeDay.date))}</strong>
              <span>{formatHours(activeDay.person_hours)} person-hours</span>
              <span>
                {activeDay.meetings} meeting{activeDay.meetings === 1 ? '' : 's'} · {formatHours(activeDay.meeting_hours)} h
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
