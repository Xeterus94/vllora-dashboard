import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  MoreHorizontal,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Receipt,
  RotateCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  hubTenantBilling,
  pingWindowMs,
  projectTypeLabels,
  type HubTenant,
  type HubTenantBilling,
} from '../../shared/hub';
import { hubApi } from '../lib/hub-api';
import {
  Button,
  ConfirmBar,
  CopyButton,
  Empty,
  LoadError,
  Loading,
  Panel,
  Pill,
  ago,
  dateTime,
  day,
  money,
} from './ui';

export type RowAction =
  | { kind: 'status'; client: HubTenant }
  | { kind: 'invoice'; client: HubTenant }
  | { kind: 'delete'; client: HubTenant }
  | { kind: 'edit'; client: HubTenant }
  | { kind: 'sso'; client: HubTenant };

// One row per tenant, every cell an operation the operator actually performs.
// The menu (three dots) is the destructive/low-frequency half: kill-switch,
// invoice, edit, delete.
export function TenantTable({
  clients,
  invoices,
  loading,
  error,
  action,
  setAction,
  onOpen,
  onEdit,
  onNew,
  onSso,
  onStatus,
  onDelete,
  onProvision,
}: {
  clients: HubTenant[];
  invoices: import('../../shared/hub').HubInvoice[];
  loading: boolean;
  error: unknown;
  action: RowAction | null;
  setAction: (action: RowAction | null) => void;
  onOpen: (client: HubTenant) => void;
  onEdit: (client: HubTenant) => void;
  onNew: () => void;
  onSso: (client: HubTenant) => void;
  onStatus: (client: HubTenant) => void;
  onDelete: (client: HubTenant) => void;
  onProvision: (client: HubTenant) => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [menu, setMenu] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);

  const billing = useMemo(() => {
    const map = new Map<string, HubTenantBilling>();
    for (const client of clients) {
      map.set(
        client.id,
        hubTenantBilling(
          client,
          invoices.filter((invoice) => invoice.client_id === client.id),
        ),
      );
    }
    return map;
  }, [clients, invoices]);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return clients;
    return clients.filter((client) =>
      [client.company_name, client.store_domain, client.cui, client.contact_email]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle)),
    );
  }, [clients, query]);

  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));

  const reveal = async (client: HubTenant) => {
    setBusy(`reveal:${client.id}`);
    try {
      const result = await hubApi.revealLicense(client.id);
      setRevealed((values) => ({ ...values, [client.id]: result.license_key }));
    } finally {
      setBusy('');
    }
  };

  const rotate = async (client: HubTenant) => {
    setBusy(`rotate:${client.id}`);
    try {
      const result = await hubApi.rotateLicense(client.id);
      setRevealed((values) => ({ ...values, [client.id]: result.license_key }));
    } finally {
      setBusy('');
    }
  };

  return (
    <Panel
      className="overflow-hidden"
      bodyClassName="p-0"
      title="Tenanți WaaS & subscripții active"
      description="Fiecare rând: domeniul, blueprint-ul, licența și ce se poate face acum."
      actions={
        <>
          <div className="relative">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Caută firmă, domeniu, CUI…"
              aria-label="Caută tenanți"
              className="w-56 rounded-lg border border-line-soft bg-[#1e1e1e] px-3 py-1.5 text-xs text-white placeholder:text-[#666666] outline-none transition-colors duration-200 focus:border-accent"
            />
          </div>
          <Button tone="primary" onClick={onNew} testId="tenant-new">
            <Plus size={13} /> Provisionează Site WaaS
          </Button>
        </>
      }
    >
      {error ? (
        <div className="p-4">
          <LoadError error={error} />
        </div>
      ) : null}
      {loading && (
        <div className="p-4">
          <Loading label="Se încarcă tenanții…" />
        </div>
      )}
      {!loading && rows.length === 0 && (
        <div className="p-4">
          <Empty>
            {query
              ? 'Niciun tenant nu corespunde căutării.'
              : 'Nu există tenanți încă. Provisionează primul site WaaS.'}
          </Empty>
        </div>
      )}

      {rows.length > 0 && (
        <div className="min-w-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1020px] border-collapse text-left">
              <colgroup>
                <col className="w-9" />
                <col className="w-[210px]" />
                <col className="w-[220px]" />
                <col className="w-[160px]" />
                <col className="w-[150px]" />
                <col className="w-[150px]" />
                <col className="w-[200px]" />
                <col />
              </colgroup>
              <thead>
                <tr className="border-b border-line">
                  <th className="w-10 px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Selectează toți tenanții"
                      checked={allSelected}
                      onChange={(event) =>
                        setSelected(
                          event.target.checked ? new Set(rows.map((row) => row.id)) : new Set(),
                        )
                      }
                      className="size-3.5 rounded border-line-soft bg-[#1e1e1e]"
                    />
                  </th>
                  {[
                    'Tenant & firmă',
                    'Domeniu & blueprint',
                    'Status subscripție',
                    'Heartbeat & SSL',
                    'Plan lunar WaaS',
                    'Cheie licență',
                    'Acțiuni',
                  ].map((label) => (
                    <th
                      key={label}
                      className="waas-label px-3 py-2.5 font-bold whitespace-nowrap"
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((client) => {
                  const view = billing.get(client.id)!;
                  const stale =
                    !client.last_ping || Date.now() - client.last_ping > pingWindowMs;
                  const overdue = view.overdue_count > 0,
                    pending = !overdue && (view.unpaid_count > 0 || client.site_status === 'missing');
                  const open = expanded === client.id;
                  return (
                    <Fragment key={client.id}>
                      <tr
                        className="group border-b border-line align-top transition-colors duration-200 hover:bg-[#2a2a2a]/50"
                      >
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Selectează ${client.company_name}`}
                            checked={selected.has(client.id)}
                            onChange={(event) => {
                              const next = new Set(selected);
                              if (event.target.checked) next.add(client.id);
                              else next.delete(client.id);
                              setSelected(next);
                            }}
                            className="size-3.5 rounded border-line-soft bg-[#1e1e1e]"
                          />
                        </td>
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            onClick={() => onOpen(client)}
                            className="block max-w-[210px] truncate text-left text-[13px] font-medium text-white hover:text-accent"
                            title="Deschide fișa clientului"
                          >
                            {client.company_name}
                          </button>
                          <p className="text-[11px] text-[#7a7a7a]">
                            {client.cui ? `CUI ${client.cui}` : 'fără CUI'}
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          <a
                            href={`https://${client.store_domain}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[13px] text-white hover:text-accent"
                          >
                            {client.store_domain}
                            <ExternalLink size={10} className="text-[#666666]" />
                          </a>
                          <div className="mt-1">
                            <Pill tone="muted" dot={false}>
                              {projectTypeLabels[client.project_type]}
                            </Pill>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            {client.status === 'suspended' ? (
                              <Pill tone="bad">Suspendat</Pill>
                            ) : overdue ? (
                              <Pill tone="bad">Restant</Pill>
                            ) : pending ? (
                              <Pill tone="warn">Pending</Pill>
                            ) : (
                              <Pill tone="ok">Activ</Pill>
                            )}
                            {/* A real switch, not a checkbox under a decorative
                                span: keyboard reachable and its state announced.
                                It is the kill-switch the operator uses daily. */}
                            <button
                              type="button"
                              role="switch"
                              aria-checked={client.status === 'active'}
                              aria-label={`${client.company_name}: activ sau suspendat`}
                              title={
                                client.status === 'active'
                                  ? 'Suspendă (kill-switch)'
                                  : 'Reactivează clientul'
                              }
                              onClick={() => onStatus(client)}
                              className={`relative h-4 w-7 shrink-0 rounded-full transition-colors duration-200 ${
                                client.status === 'active' ? 'bg-ok' : 'bg-[#4a4a4a]'
                              } after:absolute after:left-0.5 after:top-0.5 after:size-3 after:rounded-full after:bg-[#1a1a1a] after:transition-transform after:duration-200 ${
                                client.status === 'active' ? 'after:translate-x-3' : ''
                              }`}
                            />
                          </div>
                          <p className="mt-1 text-[11px] text-[#7a7a7a]">
                            {client.status === 'suspended'
                              ? 'Kill-switch activ'
                              : client.site_status === 'missing'
                                ? 'Fără site în portal'
                                : 'Site în portal'}
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          <p className="flex items-center gap-1.5 text-[12px]">
                            <span
                              className={`inline-block size-1.5 rounded-full ${
                                client.status === 'suspended'
                                  ? 'bg-[#666666]'
                                  : stale
                                    ? 'bg-bad'
                                    : 'bg-ok'
                              }`}
                            />
                            <span className={stale ? 'text-bad' : 'text-[#c9c9c9]'}>
                              {client.status === 'suspended'
                                ? 'oprit'
                                : stale
                                  ? 'fără ping'
                                  : 'online'}
                            </span>
                          </p>
                          <p className="text-[11px] text-[#7a7a7a]">
                            ping {ago(client.last_ping)}
                          </p>
                          <p className="text-[11px]">
                            <span
                              className={
                                client.ssl_active === false ? 'text-bad' : 'text-[#7a7a7a]'
                              }
                            >
                              SSL{' '}
                              {client.ssl_active === true
                                ? 'activ'
                                : client.ssl_active === false
                                  ? 'expirat'
                                  : 'n/a'}
                            </span>
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          <p className="text-[13px] font-semibold text-white">
                            {money(client.monthly_fee, 2)}
                            <span className="text-[11px] font-normal text-[#7a7a7a]">/lună</span>
                          </p>
                          <p className="text-[11px] text-[#7a7a7a]">
                            facturare ziua {client.billing_day}
                          </p>
                          <p className="text-[11px]">
                            {view.due_total > 0 ? (
                              <span className="text-bad">restant {money(view.due_total)}</span>
                            ) : (
                              <span className="text-ok">la zi</span>
                            )}
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          <code className="block max-w-[190px] truncate rounded-md border border-line bg-[#1a1a1a] px-2 py-1 font-mono text-[11px] text-[#d7d7d7]">
                            {revealed[client.id] ?? `vllora_live_••••${client.license_hint}`}
                          </code>
                          <div className="mt-1.5 flex items-center gap-1">
                            <Button
                              size="sm"
                              testId={`reveal-${client.id}`}
                              ariaLabel={revealed[client.id] ? 'Ascunde licența' : 'Arată licența'}
                              title={revealed[client.id] ? 'Ascunde licența' : 'Arată licența completă'}
                              disabled={busy === `reveal:${client.id}`}
                              onClick={() =>
                                revealed[client.id]
                                  ? setRevealed(({ [client.id]: _, ...rest }) => rest)
                                  : void reveal(client)
                              }
                            >
                              {revealed[client.id] ? <EyeOff size={11} /> : <Eye size={11} />}
                            </Button>
                            {revealed[client.id] && (
                              <CopyButton value={revealed[client.id]} label="" />
                            )}
                            <Button
                              size="sm"
                              ariaLabel="Rotește licența"
                              title="Emite o licență nouă; cea veche moare imediat"
                              disabled={busy === `rotate:${client.id}`}
                              onClick={() => void rotate(client)}
                            >
                              <RotateCw size={11} />
                            </Button>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-nowrap items-center gap-1.5">
                            <Button
                              size="sm"
                              tone="primary"
                              testId={`sso-${client.id}`}
                              ariaLabel="Deschide admin-ul site-ului"
                              disabled={client.status !== 'active' || !client.site_id}
                              title={
                                client.status !== 'active'
                                  ? 'Reactivează clientul pentru a deschide administrarea'
                                  : !client.site_id
                                    ? 'Creează mai întâi site-ul în portal'
                                    : `Deschide https://${client.store_domain}/admin cu o sesiune de agenție valabilă 60 de secunde`
                              }
                              onClick={() => onSso(client)}
                            >
                              <ShieldCheck size={11} /> Deschide admin-ul
                            </Button>
                            <Button
                              size="sm"
                              testId={`cms-${client.id}`}
                              ariaLabel="Deschide Editorul Vizual (CMS)"
                              disabled={!client.site_id || client.status === 'suspended'}
                              title={
                                client.site_id
                                  ? 'Deschide editorul vizual al site-ului'
                                  : 'Creează mai întâi site-ul în portal'
                              }
                              href={
                                client.site_id
                                  ? `/admin/?editSite=${client.site_id}&view=cms`
                                  : undefined
                              }
                            >
                              <Pencil size={11} /> CMS
                            </Button>
                            {client.site_status === 'missing' && (
                              <Button
                                size="sm"
                                ariaLabel="Creează site în portal"
                                title="Creează tenantul în portal pentru acest domeniu"
                                onClick={() => onProvision(client)}
                              >
                                <Plus size={11} /> Site
                              </Button>
                            )}
                            <div className="relative" ref={menu === client.id ? menuRef : undefined}>
                              <Button
                                size="sm"
                                tone="ghost"
                                aria-label={`Mai multe acțiuni pentru ${client.company_name}`}
                                title="Mai multe acțiuni"
                                testId={`menu-${client.id}`}
                                onClick={() => setMenu(menu === client.id ? null : client.id)}
                              >
                                <MoreHorizontal size={14} />
                              </Button>
                              {menu === client.id && (
                                <div
                                  role="menu"
                                  className="waas-fade-up absolute right-0 top-full z-20 mt-1 w-64 overflow-hidden rounded-lg border border-line-soft bg-[#262626] py-1"
                                >
                                  <MenuItem
                                    icon={client.status === 'active' ? PauseCircle : PlayCircle}
                                    label={
                                      client.status === 'active'
                                        ? 'Suspendă (kill-switch)'
                                        : 'Reactivează clientul'
                                    }
                                    onClick={() => {
                                      setMenu(null);
                                      onStatus(client);
                                    }}
                                  />
                                  <MenuItem
                                    icon={Receipt}
                                    label="Emite factură Oblio"
                                    onClick={() => {
                                      setMenu(null);
                                      setAction({ kind: 'invoice', client });
                                    }}
                                  />
                                  <MenuItem
                                    icon={Pencil}
                                    label="Editează datele clientului"
                                    onClick={() => {
                                      setMenu(null);
                                      onEdit(client);
                                    }}
                                  />
                                  <MenuItem
                                    icon={CreditCard}
                                    label={open ? 'Ascunde istoricul' : 'Istoric & plăți'}
                                    onClick={() => {
                                      setMenu(null);
                                      setExpanded(open ? null : client.id);
                                    }}
                                  />
                                  <MenuItem
                                    icon={Trash2}
                                    label="Șterge clientul"
                                    tone="bad"
                                    onClick={() => {
                                      setMenu(null);
                                      setAction({ kind: 'delete', client });
                                    }}
                                  />
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                      {open && (
                        <tr className="border-b border-line bg-[#1e1e1e]">
                          <td />
                          <td colSpan={7} className="px-3 py-4">
                            <div className="grid gap-4 lg:grid-cols-3">
                              <div className="space-y-2">
                                <p className="waas-label">Contact & facturare</p>
                                <p className="text-[12px] text-[#c9c9c9]">
                                  {client.contact_name || 'Fără persoană de contact'}
                                </p>
                                <p className="text-[12px] text-[#8b8b8b]">
                                  {client.contact_email || 'Fără email'}
                                </p>
                                <p className="text-[11px] text-[#7a7a7a]">
                                  Reg. Com. {client.reg_com || '—'}
                                </p>
                                <p className="text-[11px] text-[#7a7a7a]">
                                  {client.address || 'Fără adresă'}
                                </p>
                              </div>
                              <div className="space-y-1.5">
                                <p className="waas-label">Ciclul de facturare</p>
                                <Row label="Următoarea factură" value={day(view.next_invoice_at)} />
                                <Row label="Ultima factură" value={day(view.last_invoice_at)} />
                                <Row label="Ultima încasare" value={day(view.last_payment_at)} />
                                <Row
                                  label="Total facturat / încasat"
                                  value={`${money(view.billed_total)} / ${money(view.paid_total)}`}
                                />
                                <Row
                                  label="Facturi (total / restante)"
                                  value={`${view.invoice_count} / ${view.overdue_count}`}
                                />
                              </div>
                              <div className="space-y-2">
                                <p className="waas-label">Acțiuni rapide</p>
                                <div className="flex flex-wrap gap-1.5">
                                  <Button size="sm" onClick={() => onEdit(client)}>
                                    <Pencil size={11} /> Editează
                                  </Button>
                                  <Button
                                    size="sm"
                                    onClick={() => setAction({ kind: 'invoice', client })}
                                  >
                                    <Receipt size={11} /> Emite factură
                                  </Button>
                                  <Button
                                    size="sm"
                                    tone={client.status === 'active' ? 'danger' : 'success'}
                                    onClick={() => onStatus(client)}
                                  >
                                    {client.status === 'active' ? (
                                      <>
                                        <PauseCircle size={11} /> Suspendă
                                      </>
                                    ) : (
                                      <>
                                        <PlayCircle size={11} /> Reactivează
                                      </>
                                    )}
                                  </Button>
                                  <Button
                                    size="sm"
                                    href={client.site_id ? `/admin/?editSite=${client.site_id}` : undefined}
                                    disabled={!client.site_id}
                                  >
                                    <ChevronRight size={11} /> Deschide în portal
                                  </Button>
                                </div>
                                <p className="text-[11px] text-[#7a7a7a]">
                                  Client din {dateTime(client.created_at)}
                                  {client.site_id ? ` · tenant ${client.site_id}` : ' · fără tenant'}
                                </p>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {selected.size > 0 && (
            <div className="flex flex-wrap items-center gap-3 border-t border-line bg-raised px-4 py-2.5">
              <p className="text-xs text-[#c9c9c9]">
                {selected.size} {selected.size === 1 ? 'tenant selectat' : 'tenanți selectați'}
              </p>
              <Button
                size="sm"
                onClick={() => {
                  const first = rows.find((row) => selected.has(row.id));
                  if (first) setAction({ kind: 'invoice', client: first });
                }}
              >
                <Receipt size={11} /> Emite facturi pentru selecție
              </Button>
              <Button size="sm" tone="ghost" onClick={() => setSelected(new Set())}>
                Golește selecția
              </Button>
            </div>
          )}
        </div>
      )}

      {action?.kind === 'delete' && (
        <div className="border-t border-line p-3">
          <ConfirmBar
            question={`Ștergi clientul ${action.client.company_name}?`}
            detail="Licența moare imediat. Site-ul din portal rămâne și se șterge separat din dashboard."
            confirmLabel="Șterge clientul"
            onConfirm={() => onDelete(action.client)}
            onCancel={() => setAction(null)}
          />
        </div>
      )}
    </Panel>
  );
}

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-baseline justify-between gap-2 text-[11px]">
    <span className="text-[#7a7a7a]">{label}</span>
    <span className="font-medium text-[#d7d7d7]">{value}</span>
  </div>
);

function MenuItem({
  icon: Icon,
  label,
  onClick,
  tone = 'normal',
}: {
  icon: typeof Pencil;
  label: string;
  onClick: () => void;
  tone?: 'normal' | 'bad';
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors duration-200 hover:bg-[#333333] ${
        tone === 'bad' ? 'text-bad' : 'text-[#c9c9c9] hover:text-white'
      }`}
    >
      <Icon size={13} /> {label}
    </button>
  );
}
