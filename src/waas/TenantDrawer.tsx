import { useEffect } from 'react';
import {
  CreditCard,
  ExternalLink,
  Pencil,
  PauseCircle,
  PlayCircle,
  Receipt,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import {
  hubTenantBilling,
  projectTypeLabels,
  type HubAlert,
  type HubInvoice,
  type HubTenant,
} from '../../shared/hub';
import { hubApi } from '../lib/hub-api';
import { hubKeys } from '../lib/hub-query';
import {
  AlertTypeIcon,
  Button,
  Empty,
  Loading,
  Pill,
  ago,
  dateTime,
  day,
  money,
} from './ui';

// The client's file: everything the table cannot hold, read lazily (the history
// is a separate request, so opening a row never delays the list).
export function TenantDrawer({
  client,
  invoices,
  alerts,
  onClose,
  onEdit,
  onSso,
  onStatus,
  onInvoice,
  onDelete,
}: {
  client: HubTenant;
  invoices: HubInvoice[];
  alerts: HubAlert[];
  onClose: () => void;
  onEdit: () => void;
  onSso: () => void;
  onStatus: () => void;
  onInvoice: () => void;
  onDelete: () => void;
}) {
  const own = invoices.filter((invoice) => invoice.client_id === client.id);
  const view = hubTenantBilling(client, own);
  // The list endpoint already orders the newest first, so the open alerts of
  // this client are simply every unresolved one it owns.
  const open = alerts.filter((alert) => alert.client_id === client.id && !alert.resolved);
  const history = useQuery({
    queryKey: [...hubKeys.activity, 'client', client.id],
    queryFn: () => hubApi.clientActivity(client.id),
  });

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label={`Fișa clientului ${client.company_name}`}>
      <button
        type="button"
        aria-label="Închide fișa"
        onClick={onClose}
        className="absolute inset-0 bg-black/60"
      />
      <aside className="waas-scroll relative flex h-full w-full max-w-[520px] flex-col overflow-y-auto border-l border-line-strong bg-[#1e1e1e]">
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line bg-[#1e1e1e] px-5 py-4">
          <div className="min-w-0 space-y-1">
            <p className="waas-label">{projectTypeLabels[client.project_type]}</p>
            <h2 className="truncate text-lg font-semibold text-white">{client.company_name}</h2>
            <a
              href={`https://${client.store_domain}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-[#9ca3af] hover:text-accent"
            >
              {client.store_domain} <ExternalLink size={10} />
            </a>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Închide"
            className="rounded-lg p-1.5 text-[#8b8b8b] transition-colors duration-200 hover:bg-raised hover:text-white"
          >
            <X size={16} />
          </button>
        </header>

        <div className="space-y-5 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            {client.status === 'suspended' ? (
              <Pill tone="bad">Suspendat</Pill>
            ) : view.overdue_count > 0 ? (
              <Pill tone="bad">Restant</Pill>
            ) : view.unpaid_count > 0 ? (
              <Pill tone="warn">Factură neîncasată</Pill>
            ) : (
              <Pill tone="ok">Activ</Pill>
            )}
            <Pill tone="muted" dot={false}>
              {money(client.monthly_fee)}/lună
            </Pill>
            <Pill tone="muted" dot={false}>
              ziua {client.billing_day}
            </Pill>
            <Pill tone="muted" dot={false}>
              {client.ssl_active === false ? 'SSL expirat' : 'SSL activ'}
            </Pill>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {[
              ['Total facturat', money(view.billed_total)],
              ['Total încasat', money(view.paid_total)],
              ['Restanță deschisă', money(view.due_total)],
              ['Următoarea factură', day(view.next_invoice_at)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-line bg-[#222222] px-3 py-2">
                <p className="waas-label">{label}</p>
                <p className="mt-1 text-sm font-semibold text-white">{value}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            <Button tone="primary" onClick={onSso} disabled={client.status !== 'active'}>
              <ShieldCheck size={12} /> Super Admin SSO
            </Button>
            <Button onClick={onInvoice}>
              <Receipt size={12} /> Factură Oblio
            </Button>
            <Button onClick={onEdit}>
              <Pencil size={12} /> Editează
            </Button>
            <Button
              tone={client.status === 'active' ? 'danger' : 'success'}
              onClick={onStatus}
            >
              {client.status === 'active' ? (
                <>
                  <PauseCircle size={12} /> Suspendă
                </>
              ) : (
                <>
                  <PlayCircle size={12} /> Reactivează
                </>
              )}
            </Button>
            <Button tone="ghost" onClick={onDelete}>
              <Trash2 size={12} /> Șterge
            </Button>
          </div>

          <section className="space-y-2">
            <h3 className="waas-label">Date de facturare</h3>
            <dl className="divide-y divide-line rounded-lg border border-line bg-[#222222] text-[12px]">
              {[
                ['CUI', client.cui || '—'],
                ['Reg. Com.', client.reg_com || '—'],
                ['Adresă', client.address || '—'],
                ['Contact', client.contact_name || '—'],
                ['Email', client.contact_email || '—'],
                ['Licență', `vllora_live_••••${client.license_hint}`],
                ['Tenant portal', client.site_id || 'neprovisionat'],
                ['Ping', `${ago(client.last_ping)} (${dateTime(client.last_ping)})`],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3 px-3 py-2">
                  <dt className="text-[#7a7a7a]">{label}</dt>
                  <dd className="max-w-[62%] break-words text-right text-[#d7d7d7]">{value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="waas-label">Facturi</h3>
              <span className="text-[11px] text-[#7a7a7a]">{own.length} în total</span>
            </div>
            {own.length === 0 ? (
              <Empty>Nicio factură emisă pentru acest client.</Empty>
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line bg-[#222222]">
                {own.slice(0, 6).map((invoice) => (
                  <li key={invoice.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-[12px] text-white">{invoice.invoice_number}</p>
                      <p className="text-[11px] text-[#7a7a7a]">{day(invoice.issued_at)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-semibold text-[#d7d7d7]">
                        {money(invoice.amount, 2)}
                      </span>
                      <Pill tone={invoice.status === 'paid' ? 'ok' : 'warn'}>
                        {invoice.status === 'paid' ? 'Încasată' : 'Neîncasată'}
                      </Pill>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="waas-label">Alerte deschise</h3>
              <span className="text-[11px] text-[#7a7a7a]">{open.length}</span>
            </div>
            {open.length === 0 ? (
              <Empty>Nicio alertă deschisă.</Empty>
            ) : (
              <ul className="space-y-2">
                {open.slice(0, 4).map((alert) => (
                  <li
                    key={alert.id}
                    className="flex gap-2 rounded-lg border border-line bg-[#222222] p-2.5"
                  >
                    <AlertTypeIcon type={alert.alert_type} />
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-bad">
                        {alert.alert_type}
                      </p>
                      <p className="line-clamp-2 text-[12px] text-[#c9c9c9]">{alert.message}</p>
                      <p className="text-[10px] text-[#666666]">{dateTime(alert.created_at)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2 pb-6">
            <h3 className="waas-label">Istoric operațiuni</h3>
            {history.isLoading ? (
              <Loading label="Se încarcă istoricul…" />
            ) : history.data?.activity.length ? (
              <ol className="space-y-0 rounded-lg border border-line bg-[#222222]">
                {history.data.activity.map((item, index, all) => (
                  <li
                    key={item.id}
                    className={`flex gap-3 px-3 py-2 ${index < all.length - 1 ? 'border-b border-line' : ''}`}
                  >
                    <CreditCard size={12} className="mt-0.5 shrink-0 text-[#666666]" />
                    <div className="min-w-0">
                      <p className="text-[12px] text-[#d7d7d7]">{item.label}</p>
                      <p className="text-[10px] text-[#666666]">
                        {dateTime(item.at)}
                        {item.actor ? ` · ${item.actor}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <Empty>Nicio operațiune înregistrată pentru acest client.</Empty>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
