import { useMemo, useState } from 'react';
import type { HubInvoice } from '../../shared/hub';
import { money, shortMoney } from './ui';

// Recurring revenue, six months, as a plain SVG: no chart dependency on the
// operator's critical screen. Two series per month (billed in Oblio, collected)
// and a dashed line on the cycle that is still open, so "this month is not over"
// is visible in the picture itself.
type Month = {
  key: string;
  label: string;
  billed: number;
  paid: number;
  invoices: number;
  open: boolean;
};

const buildMonths = (invoices: HubInvoice[], count = 6): Month[] => {
  const now = new Date(),
    rows: Month[] = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 1));
    rows.push({
      key: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`,
      label: date.toLocaleDateString('ro-RO', { month: 'short', timeZone: 'UTC' }).replace('.', ''),
      billed: 0,
      paid: 0,
      invoices: 0,
      open: index === 0,
    });
  }
  const byKey = new Map(rows.map((row) => [row.key, row]));
  for (const invoice of invoices) {
    const date = new Date(invoice.issued_at),
      key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`,
      row = byKey.get(key);
    if (!row) continue;
    row.billed += invoice.amount;
    if (invoice.status === 'paid') row.paid += invoice.amount;
    row.invoices += 1;
  }
  return rows;
};

const WIDTH = 620;
const HEIGHT = 220;
const PAD = { top: 18, right: 12, bottom: 30, left: 44 };

export function RevenueChart({ invoices }: { invoices: HubInvoice[] }) {
  const rows = useMemo(() => buildMonths(invoices), [invoices]);
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...rows.map((row) => Math.max(row.billed, row.paid)));
  // Round the ceiling to a friendly step so the grid labels are readable.
  const step = max > 8000 ? 2000 : max > 3000 ? 1000 : max > 800 ? 500 : 100;
  const top = Math.ceil(max / step) * step,
    plotWidth = WIDTH - PAD.left - PAD.right,
    plotHeight = HEIGHT - PAD.top - PAD.bottom,
    slot = plotWidth / rows.length,
    barWidth = Math.min(20, slot * 0.22),
    y = (value: number) => PAD.top + plotHeight - (value / top) * plotHeight,
    ticks = [0, 0.25, 0.5, 0.75, 1].map((part) => part * top),
    cycleIndex = rows.findIndex((row) => row.open);

  return (
    <figure className="min-w-0 space-y-3">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-[240px] w-full"
        role="img"
        aria-label="MRR facturat în Oblio și încasat, pe ultimele 6 luni"
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={y(tick)}
              y2={y(tick)}
              className="waas-grid-lines"
            />
            <text x={PAD.left - 8} y={y(tick) + 3} textAnchor="end" className="waas-axis-label">
              {shortMoney(tick)}
            </text>
          </g>
        ))}

        {cycleIndex >= 0 && (
          <g>
            <line
              x1={PAD.left + slot * (cycleIndex + 0.5)}
              x2={PAD.left + slot * (cycleIndex + 0.5)}
              y1={PAD.top - 6}
              y2={PAD.top + plotHeight}
              className="waas-cycle-line"
            />
            <text
              x={PAD.left + slot * (cycleIndex + 0.5) + 6}
              y={PAD.top - 7}
              className="waas-axis-label"
              fill="#e8822a"
            >
              Ciclu deschis
            </text>
          </g>
        )}

        {rows.map((row, index) => {
          const centre = PAD.left + slot * (index + 0.5),
            active = hover === index;
          return (
            <g
              key={row.key}
              onMouseEnter={() => setHover(index)}
              onFocus={() => setHover(index)}
              tabIndex={0}
              role="button"
              aria-label={`${row.label}: facturat ${money(row.billed)}, încasat ${money(row.paid)}`}
              className="outline-none"
            >
              {/* The hit area is the whole month, not the 12px bar. */}
              <rect
                x={centre - slot / 2}
                y={PAD.top}
                width={slot}
                height={plotHeight}
                fill={active ? '#2a2a2a' : 'transparent'}
              />
              <rect
                x={centre - barWidth - 2}
                y={y(row.billed)}
                width={barWidth}
                height={Math.max(0, PAD.top + plotHeight - y(row.billed))}
                rx={3}
                fill="#e8822a"
                opacity={active ? 1 : 0.85}
                style={{ transition: 'opacity 200ms ease-in-out' }}
              />
              <rect
                x={centre + 2}
                y={y(row.paid)}
                width={barWidth}
                height={Math.max(0, PAD.top + plotHeight - y(row.paid))}
                rx={3}
                fill="#e8822a"
                opacity={active ? 0.55 : 0.32}
                style={{ transition: 'opacity 200ms ease-in-out' }}
              />
              <text
                x={centre}
                y={HEIGHT - 10}
                textAnchor="middle"
                className="waas-axis-label"
                fill={row.open ? '#e8822a' : '#666666'}
              >
                {row.label}
              </text>
            </g>
          );
        })}

        {hover !== null && rows[hover] && (() => {
          const row = rows[hover],
            centre = PAD.left + slot * (hover + 0.5),
            boxWidth = 148,
            boxHeight = 62,
            boxX = Math.min(
              Math.max(centre - boxWidth / 2, PAD.left),
              WIDTH - PAD.right - boxWidth,
            ),
            boxY = Math.max(PAD.top + 2, y(Math.max(row.billed, row.paid)) - boxHeight - 10);
          return (
            <g pointerEvents="none">
              <rect
                x={boxX}
                y={boxY}
                width={boxWidth}
                height={boxHeight}
                rx={8}
                fill="#2a2a2a"
                stroke="#3a3a3a"
              />
              <text x={boxX + 10} y={boxY + 17} fill="#ffffff" fontSize={11} fontWeight={600}>
                {row.label} · {row.invoices} facturi
              </text>
              <text x={boxX + 10} y={boxY + 34} fill="#e8822a" fontSize={10} fontWeight={600}>
                Facturat {money(row.billed)}
              </text>
              <text x={boxX + 10} y={boxY + 50} fill="#9ca3af" fontSize={10} fontWeight={600}>
                Încasat {money(row.paid)}
              </text>
            </g>
          );
        })()}
      </svg>
      <figcaption className="flex flex-wrap items-center gap-4 text-[11px] text-[#8b8b8b]">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-sm bg-accent" /> Facturat (Oblio)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-sm bg-accent/35" /> Încasat în cont
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-px w-4 border-t border-dashed border-accent/70" />{' '}
          Ciclul curent
        </span>
      </figcaption>
    </figure>
  );
}
