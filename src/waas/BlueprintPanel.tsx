import { useMemo } from 'react';
import { Sparkles, Settings2 } from 'lucide-react';
import type { HubClient, HubInvoice } from '../../shared/hub';
import { hubTenantBilling, projectTypeLabels, projectTypes } from '../../shared/hub';
import { money } from './ui';

// The secondary column: what the blueprints look like across the portfolio, the
// churn risk the invoices already reveal, and one bar that summarises the whole
// picture in a sentence.
export function BlueprintPanel({
  clients,
  invoices,
  onOpenSettings,
}: {
  clients: HubClient[];
  invoices: HubInvoice[];
  onOpenSettings?: () => void;
}) {
  const byType = useMemo(() => {
    const rows = projectTypes.map((type) => ({ type, label: projectTypeLabels[type], count: 0 }));
    for (const client of clients) {
      const row = rows.find((item) => item.type === client.project_type);
      if (row) row.count += 1;
    }
    return rows;
  }, [clients]);
  const maxCount = Math.max(1, ...byType.map((row) => row.count));

  const risk = useMemo(() => {
    const totals = { overdue: 0, overdueAmount: 0, unpaid: 0, never: 0, healthy: 0 };
    for (const client of clients) {
      const view = hubTenantBilling(
        client,
        invoices.filter((invoice) => invoice.client_id === client.id),
      );
      if (view.overdue_count > 0) {
        totals.overdue += 1;
        totals.overdueAmount += view.due_total;
      } else if (view.unpaid_count > 0) totals.unpaid += 1;
      else if (view.invoice_count === 0) totals.never += 1;
      else totals.healthy += 1;
    }
    return totals;
  }, [clients, invoices]);

  const active = clients.filter((client) => client.status === 'active').length;
  const suspended = clients.length - active;
  const nextCycle = (() => {
    const upcoming = clients
      .filter((client) => client.status === 'active')
      .map((client) => ({ client, view: hubTenantBilling(client, []) }))
      .sort((a, b) => a.view.next_invoice_at - b.view.next_invoice_at)[0];
    if (!upcoming) return 'Nu există clienți activi de facturat.';
    const when = new Date(upcoming.view.next_invoice_at).toLocaleDateString('ro-RO', {
      day: '2-digit',
      month: 'short',
    });
    return `${upcoming.client.company_name} · ${when} · ${money(upcoming.client.monthly_fee)}`;
  })();

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2.5 rounded-lg border border-line-soft bg-raised px-3 py-2.5">
        <Sparkles size={15} className="shrink-0 text-accent" />
        <p className="min-w-0 flex-1 text-[12px] leading-snug text-[#c9c9c9]">
          <strong className="font-semibold text-white">{active} clienți activi</strong>
          {suspended > 0 && `, ${suspended} sub kill-switch`}
          {risk.overdue > 0
            ? ` · ${risk.overdue} cu facturi restante (${money(risk.overdueAmount)})`
            : ' · nicio factură restantă'}
          {' · '}
          {clients.length - risk.never} site-uri cu istoric de ping. Următorul ciclu: {nextCycle}
        </p>
        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            title="Setările platformei"
            aria-label="Setările platformei"
            className="shrink-0 rounded-md p-1 text-[#666666] transition-colors duration-200 hover:bg-[#333333] hover:text-white"
          >
            <Settings2 size={14} />
          </button>
        )}
      </div>

      <div className="space-y-3">
        <div className="space-y-2">
          {byType.map((row) => (
            <div key={row.type} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-[11px]">
                <span className="text-[#c9c9c9]">{row.label}</span>
                <span className="font-semibold text-white">{row.count}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-[#2a2a2a]">
                <div
                  className="h-full rounded-full bg-accent transition-all duration-300"
                  style={{ width: `${(row.count / maxCount) * 100}%` }}
                />
              </div>
            </div>
          ))}
        </div>
        <dl className="grid grid-cols-2 gap-2 border-t border-line pt-3 text-[11px]">
          <div className="space-y-0.5">
            <dt className="waas-label">Risc churn</dt>
            <dd className="font-semibold text-bad">
              {risk.overdue + risk.unpaid} <span className="font-normal text-[#8b8b8b]">clienți</span>
            </dd>
          </div>
          <div className="space-y-0.5">
            <dt className="waas-label">Fără nicio factură</dt>
            <dd className="font-semibold text-warn">
              {risk.never} <span className="font-normal text-[#8b8b8b]">clienți</span>
            </dd>
          </div>
          <div className="space-y-0.5">
            <dt className="waas-label">La zi</dt>
            <dd className="font-semibold text-ok">
              {risk.healthy} <span className="font-normal text-[#8b8b8b]">clienți</span>
            </dd>
          </div>
          <div className="space-y-0.5">
            <dt className="waas-label">Facturi restante</dt>
            <dd className="font-semibold text-white">{money(risk.overdueAmount)}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
