import type { HubInvoice } from '../../shared/hub';

// Billed vs collected, per month, as a plain SVG. The hub already ships one
// chart library for the master dashboard; a small bar chart here keeps the hub
// bundle honest and works without any runtime chart dependency.
type Month = { key: string; label: string; billed: number; paid: number };

const months = (invoices: HubInvoice[], count = 6): Month[] => {
  const now = new Date(),
    rows: Month[] = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 1));
    rows.push({
      key: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`,
      label: date.toLocaleDateString('ro-RO', { month: 'short', timeZone: 'UTC' }),
      billed: 0,
      paid: 0,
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
  }
  return rows;
};

const money = (value: number) =>
  new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 }).format(value);

export function HubInvoicesChart({ invoices }: { invoices: HubInvoice[] }) {
  const rows = months(invoices),
    max = Math.max(1, ...rows.map((row) => row.billed)),
    width = 320,
    height = 120,
    slot = width / rows.length,
    bar = slot * 0.44;

  return (
    <figure className="space-y-3">
      <svg
        viewBox={`0 0 ${width} ${height + 34}`}
        className="h-40 w-full"
        role="img"
        aria-label="Facturi emise și încasate în ultimele 6 luni"
      >
        {[0.25, 0.5, 0.75].map((line) => (
          <line
            key={line}
            x1="0"
            x2={width}
            y1={height - height * line}
            y2={height - height * line}
            className="hub-chart-grid"
          />
        ))}
        {rows.map((row, index) => {
          const x = index * slot,
            billed = (row.billed / max) * height,
            paid = (row.paid / max) * height;
          return (
            <g key={row.key}>
              <rect
                x={x + slot / 2 - bar}
                y={height - billed}
                width={bar}
                height={Math.max(billed, row.billed ? 2 : 0)}
                rx="3"
                className="hub-chart-billed"
              >
                <title>{`${row.label}: emis ${money(row.billed)} RON`}</title>
              </rect>
              <rect
                x={x + slot / 2}
                y={height - paid}
                width={bar}
                height={Math.max(paid, row.paid ? 2 : 0)}
                rx="3"
                className="hub-chart-paid"
              >
                <title>{`${row.label}: încasat ${money(row.paid)} RON`}</title>
              </rect>
              <text
                x={x + slot / 2}
                y={height + 16}
                textAnchor="middle"
                className="hub-chart-label"
              >
                {row.label}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="flex flex-wrap items-center gap-4 text-xs font-semibold uppercase tracking-wide text-slate-500">
        <span className="flex items-center gap-2">
          <i className="hub-chart-key hub-chart-billed" aria-hidden="true" /> Emis
        </span>
        <span className="flex items-center gap-2">
          <i className="hub-chart-key hub-chart-paid" aria-hidden="true" /> Încasat
        </span>
      </figcaption>
    </figure>
  );
}
