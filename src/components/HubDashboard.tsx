import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Euro,
  FileText,
  KeyRound,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type {
  HubAlert,
  HubClient,
  HubInvoice,
  ProjectType,
} from '../../shared/hub';
import { pingWindowMs, projectTypes, projectTypeLabels } from '../../shared/hub';
import type { HubSession } from '../lib/hub-api';
import { hubApi, HubError } from '../lib/hub-api';
import {
  useAlerts,
  useClients,
  useInvoices,
  noteSignedOut,
  useOverview,
  useRefreshHub,
} from '../lib/hub-query';
import { HubInvoicesChart } from './HubInvoicesChart';

const money = (value: number, digits = 2) =>
  new Intl.NumberFormat('ro-RO', {
    style: 'currency',
    currency: 'RON',
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(value);

const day = (value: number | null) =>
  value ? new Date(value).toLocaleDateString('ro-RO') : '—';

const ago = (value: number | null) => {
  if (!value) return 'niciodată';
  const minutes = Math.round((Date.now() - value) / 60000);
  if (minutes < 2) return 'chiar acum';
  if (minutes < 60) return `acum ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `acum ${hours} h`;
  return day(value);
};

type Section = 'overview' | 'clients' | 'billing' | 'alerts';

const sections: { id: Section; label: string; icon: typeof Users }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'clients', label: 'Clienți & Site-uri', icon: Users },
  { id: 'billing', label: 'Facturare & SAGA', icon: FileText },
  { id: 'alerts', label: 'Alerte & Monitorizare', icon: Activity },
];

const errorText = (error: unknown) =>
  error instanceof HubError
    ? error.message
    : 'Operațiunea nu a putut fi finalizată.';

// Small labels shared by the panels, so a state reads the same on every screen.
const Pill = ({
  tone = 'muted',
  children,
}: {
  tone?: 'muted' | 'good' | 'warn' | 'bad';
  children: React.ReactNode;
}) => {
  const tones = {
    muted: 'bg-slate-100 text-slate-600 border-slate-200',
    good: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    warn: 'bg-amber-50 text-amber-800 border-amber-200',
    bad: 'bg-rose-50 text-rose-700 border-rose-200',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${tones[tone]}`}
    >
      {children}
    </span>
  );
};

const Button = ({
  children,
  onClick,
  disabled,
  tone = 'secondary',
  href,
  testId,
  title,
  submit = false,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: 'primary' | 'secondary' | 'danger';
  href?: string;
  testId?: string;
  title?: string;
  // A form's primary action has to be a real submit button, or Enter and the
  // click both do nothing.
  submit?: boolean;
}) => {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50';
  const tones = {
    primary: 'bg-[#6b1c2e] text-[#f6e6bc] hover:bg-[#57172a]',
    secondary: 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
    danger: 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100',
  };
  const className = `${base} ${tones[tone]}`;
  // A disabled link is not a thing: it renders as a disabled button so the
  // reason (title) is still reachable.
  return href && !disabled ? (
    <a href={href} className={className} title={title} data-testid={testId}>
      {children}
    </a>
  ) : (
    <button
      type={submit ? 'submit' : 'button'}
      onClick={onClick}
      disabled={disabled}
      title={title}
      data-testid={testId}
      className={className}
    >
      {children}
    </button>
  );
};

export function HubDashboard({
  session,
  onLogout,
}: {
  session: HubSession;
  onLogout: () => void;
}) {
  const [section, setSection] = useState<Section>('overview'),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const overview = useOverview(),
    clients = useClients(),
    invoices = useInvoices(),
    alerts = useAlerts(),
    refresh = useRefreshHub();

  // TanStack Query keeps the cache; the banner keeps only what the operator just
  // did, so a success message never outlives the action it describes.
  useEffect(() => {
    if (!notice && !error) return;
    const timer = window.setTimeout(() => {
      setNotice('');
      setError('');
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [notice, error]);

  const run = async (action: () => Promise<string | void>) => {
    setError('');
    setNotice('');
    try {
      const text = await action();
      await refresh();
      setNotice(text ?? '');
    } catch (e) {
      if (e instanceof HubError && e.status === 401) return onLogout();
      setError(errorText(e));
    }
  };

  // Logging out is a server action (it deletes the KV session and the cookie);
  // only then does the screen forget who the operator was.
  const logout = () =>
    void run(async () => {
      // Order matters: the server session goes first, then the screen forgets
      // the operator, and the cache must not treat the 401s in between as an
      // expired session (they would reload the page mid-logout).
      noteSignedOut();
      await hubApi.logout();
      onLogout();
    });

  const count = overview.data?.open_alerts ?? alerts.data?.alerts.filter((a) => !a.resolved).length ?? 0;

  return (
    <div className="min-h-screen bg-[#f8f6fa] text-slate-900">
      <div className="mx-auto flex min-h-screen w-full max-w-[1500px] flex-col lg:flex-row">
        {/* Sidebar: the four areas the agency works in, plus the session. */}
        <aside className="flex shrink-0 flex-col gap-6 border-b border-slate-200 bg-white px-4 py-5 lg:w-64 lg:border-b-0 lg:border-r lg:px-5 lg:py-7">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#6b1c2e] text-[#f6e6bc]">
              <LayoutDashboard size={19} />
            </span>
            <div className="min-w-0">
              <p className="text-[0.68rem] font-bold uppercase tracking-[0.14em] text-[#6b1c2e]/70">
                Vllora Studio
              </p>
              <p className="truncate text-sm font-semibold text-slate-900">
                Master Agency Hub
              </p>
            </div>
          </div>
          <nav aria-label="Secțiunile hub-ului" className="flex gap-1 overflow-x-auto lg:flex-col">
            {sections.map(({ id, label, icon: Icon }) => {
              const current = section === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={current ? 'page' : undefined}
                  onClick={() => setSection(id)}
                  className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition ${
                    current
                      ? 'bg-[#6b1c2e] text-[#f6e6bc]'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon size={16} />
                  <span className="whitespace-nowrap">{label}</span>
                  {id === 'alerts' && count > 0 && (
                    <span className="ml-auto rounded-full bg-rose-500 px-1.5 text-[0.65rem] font-bold text-white">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
          <div className="mt-auto hidden space-y-2 border-t border-slate-200 pt-4 lg:block">
            <p className="truncate text-xs text-slate-500" title={session.email}>
              {session.email}
            </p>
            <button
              type="button"
              onClick={logout}
              className="flex w-full items-center gap-2 rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              <LogOut size={14} /> Deconectare
            </button>
          </div>
        </aside>

        <main className="min-w-0 flex-1 space-y-5 px-4 py-6 sm:px-6 lg:px-8">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                {sections.find((item) => item.id === section)?.label}
              </h1>
              <p className="text-sm text-slate-500">
                {section === 'overview' && 'Venituri, clienți activi și ce cere atenție acum.'}
                {section === 'clients' && 'Fiecare client are un domeniu, o licență și un comutator.'}
                {section === 'billing' && 'Facturile de mentenanță, din Oblio până în SAGA.'}
                {section === 'alerts' && 'Erorile trimise de site-urile clienților.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 sm:flex">
                <BadgeCheck size={14} className="text-emerald-600" /> {session.email}
              </span>
              <Button
                onClick={() => void refresh()}
                title="Reîncarcă datele agenției"
                testId="hub-refresh"
              >
                <RefreshCw size={14} /> Actualizează
              </Button>
              <Button onClick={logout} testId="hub-logout">
                <LogOut size={14} /> Deconectare
              </Button>
            </div>
          </header>

          {(error || notice) && (
            <div className="space-y-2" aria-live="polite">
              {error && (
                <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-900">
                  {error}
                </p>
              )}
              {notice && (
                <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">
                  {notice}
                </p>
              )}
            </div>
          )}

          {section === 'overview' && (
            <OverviewSection
              overview={overview.data}
              invoices={invoices.data?.invoices ?? []}
              alerts={alerts.data?.alerts ?? []}
              loading={overview.isLoading}
              error={overview.error}
              go={setSection}
            />
          )}
          {section === 'clients' && (
            <ClientsSection
              clients={clients.data?.clients ?? []}
              loading={clients.isLoading}
              error={clients.error}
              run={run}
            />
          )}
          {section === 'billing' && (
            <BillingSection
              invoices={invoices.data?.invoices ?? []}
              oblioReady={invoices.data?.oblio_configured ?? true}
              loading={invoices.isLoading}
              error={invoices.error}
              run={run}
            />
          )}
          {section === 'alerts' && (
            <AlertsSection
              alerts={alerts.data?.alerts ?? []}
              loading={alerts.isLoading}
              error={alerts.error}
              run={run}
            />
          )}
        </main>
      </div>
    </div>
  );
}

const Panel = ({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) => (
  <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        {description && <p className="text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
    {children}
  </section>
);

const LoadError = ({ error }: { error: unknown }) =>
  error ? (
    <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
      {errorText(error)}
    </p>
  ) : null;

const Loading = ({ label }: { label: string }) => (
  <p role="status" className="flex items-center gap-2 text-sm text-slate-500">
    <LoaderCircle size={15} className="animate-spin" /> {label}
  </p>
);

// ---------------------------------------------------------------- Overview

function OverviewSection({
  overview,
  invoices,
  alerts,
  loading,
  error,
  go,
}: {
  overview?: {
    mrr: number;
    active_clients: number;
    suspended_clients: number;
    unpaid_total: number;
    unpaid_count: number;
    open_alerts: number;
    disconnected: number;
  };
  invoices: HubInvoice[];
  alerts: HubAlert[];
  loading: boolean;
  error: unknown;
  go: (section: Section) => void;
}) {
  const cards = [
    {
      label: 'MRR lunar',
      value: overview ? money(overview.mrr, 0) : '—',
      hint: 'Suma abonamentelor active',
      icon: Euro,
      tone: 'text-emerald-600',
    },
    {
      label: 'Clienți activi',
      value: overview ? String(overview.active_clients) : '—',
      hint: overview
        ? `${overview.suspended_clients} suspendați · ${overview.disconnected} fără ping`
        : '',
      icon: Users,
      tone: 'text-sky-600',
    },
    {
      label: 'Facturi neîncasate',
      value: overview ? money(overview.unpaid_total, 0) : '—',
      hint: overview ? `${overview.unpaid_count} facturi emise` : '',
      icon: FileText,
      tone: 'text-amber-600',
    },
    {
      label: 'Alerte deschise',
      value: overview ? String(overview.open_alerts) : '—',
      hint: 'Erori trimise de site-uri',
      icon: AlertTriangle,
      tone: 'text-rose-600',
    },
  ];
  const recentAlerts = alerts.filter((alert) => !alert.resolved).slice(0, 4);

  return (
    <>
      <LoadError error={error} />
      {loading && <Loading label="Se încarcă datele agenției…" />}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ label, value, hint, icon: Icon, tone }) => (
          <article
            key={label}
            className="space-y-1 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <p className="flex items-center gap-1.5 text-[0.7rem] font-bold uppercase tracking-wide text-slate-500">
              <Icon size={14} className={tone} /> {label}
            </p>
            <p className="text-2xl font-bold tracking-tight text-slate-900">{value}</p>
            {hint && <p className="text-xs text-slate-500">{hint}</p>}
          </article>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Panel
          title="Facturi pe ultimele 6 luni"
          description="Emis vs. încasat, din facturile Oblio."
          actions={
            <Button onClick={() => go('billing')}>
              <FileText size={14} /> Facturare
            </Button>
          }
        >
          {invoices.length ? (
            <HubInvoicesChart invoices={invoices} />
          ) : (
            <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
              Nu există facturi emise încă. Prima factură se emite din Facturare &amp; SAGA.
            </p>
          )}
        </Panel>

        <Panel
          title="Alerte recente"
          description="Cele mai noi erori nerezolvate."
          actions={
            <Button onClick={() => go('alerts')}>
              <Activity size={14} /> Toate
            </Button>
          }
        >
          {recentAlerts.length === 0 ? (
            <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
              Nicio alertă deschisă. Site-urile nu au raportat erori.
            </p>
          ) : (
            <ul className="space-y-2">
              {recentAlerts.map((alert) => (
                <li key={alert.id} className="rounded-xl border border-slate-200 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-sm text-slate-900">{alert.client_name}</strong>
                    <Pill tone="warn">{alert.alert_type}</Pill>
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-slate-600">{alert.message}</p>
                  <p className="mt-1 text-xs text-slate-400">
                    {new Date(alert.created_at).toLocaleString('ro-RO')}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}

// ----------------------------------------------------------------- Clients

function ClientsSection({
  clients,
  loading,
  error,
  run,
}: {
  clients: HubClient[];
  loading: boolean;
  error: unknown;
  run: (action: () => Promise<string | void>) => Promise<void>;
}) {
  const [editing, setEditing] = useState<HubClient | 'new' | null>(null),
    [busy, setBusy] = useState(''),
    [created, setCreated] = useState<{ license: string; domain: string } | null>(null),
    [revealed, setRevealed] = useState<Record<string, string>>({}),
    now = Date.now();

  const openSso = (client: HubClient) =>
    void run(async () => {
      setBusy(`sso:${client.id}`);
      try {
        const result = await hubApi.sso(client.id);
        // Opening in a new tab must happen inside the click's task, otherwise the
        // popup blocker sees it as an unsolicited window.
        window.open(result.url, '_blank', 'noopener,noreferrer');
        return `Link SSO generat pentru ${result.domain} (valabil ${result.expires_in} secunde).`;
      } finally {
        setBusy('');
      }
    });

  return (
    <>
      <LoadError error={error} />
      <Panel
        title="Clienți & site-uri"
        description="Firmă, domeniu, tip proiect, licență și comutatorul activ/suspendat."
        actions={
          <>
            <Button tone="primary" onClick={() => setEditing('new')}>
              <Plus size={14} /> Adaugă client
            </Button>
          </>
        }
      >
        {loading && <Loading label="Se încarcă clienții…" />}
        {!loading && clients.length === 0 && (
          <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
            Nu există clienți încă. Adaugă primul client.
          </p>
        )}
        {clients.length > 0 && (
          <div className="-mx-5 overflow-x-auto px-5">
            <table className="w-full min-w-[980px] border-separate border-spacing-y-2 text-sm">
              <thead>
                <tr className="text-left text-[0.68rem] uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-1">Client</th>
                  <th className="px-3 py-1">Domeniu</th>
                  <th className="px-3 py-1">Tip</th>
                  <th className="px-3 py-1">Licență</th>
                  <th className="px-3 py-1">Status</th>
                  <th className="px-3 py-1">Tarif</th>
                  <th className="px-3 py-1">Acțiuni</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((client) => {
                  const stale = !client.last_ping || now - client.last_ping > pingWindowMs;
                  return (
                    <tr key={client.id} className="align-top">
                      <td className="rounded-l-xl border border-r-0 border-slate-200 bg-white px-3 py-3">
                        <strong className="text-slate-900">{client.company_name}</strong>
                        {client.contact_email && (
                          <p className="text-xs text-slate-500">{client.contact_email}</p>
                        )}
                      </td>
                      <td className="border-y border-slate-200 bg-white px-3 py-3">
                        <a
                          href={`https://${client.store_domain}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#6b1c2e] hover:underline"
                        >
                          {client.store_domain} <ExternalLink size={11} />
                        </a>
                        <p className="text-xs text-slate-400">
                          {client.status === 'suspended'
                            ? 'Site oprit'
                            : stale
                              ? `Fără ping (${ago(client.last_ping)})`
                              : `Conectat ${ago(client.last_ping)}`}
                        </p>
                      </td>
                      <td className="border-y border-slate-200 bg-white px-3 py-3">
                        <Pill>{projectTypeLabels[client.project_type]}</Pill>
                      </td>
                      <td className="border-y border-slate-200 bg-white px-3 py-3">
                        <code className="block rounded bg-slate-100 px-2 py-1 text-xs">
                          {revealed[client.id] ?? `vllora_live_••••${client.license_hint}`}
                        </code>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <Button
                            testId={`reveal-${client.id}`}
                            disabled={busy === `reveal:${client.id}`}
                            onClick={() =>
                              void run(async () => {
                                if (revealed[client.id]) {
                                  setRevealed(({ [client.id]: _, ...rest }) => rest);
                                  return;
                                }
                                setBusy(`reveal:${client.id}`);
                                try {
                                  const result = await hubApi.revealLicense(client.id);
                                  setRevealed((values) => ({
                                    ...values,
                                    [client.id]: result.license_key,
                                  }));
                                } finally {
                                  setBusy('');
                                }
                              })
                            }
                          >
                            <KeyRound size={12} />
                            {revealed[client.id] === undefined ? 'Arată' : 'Ascunde'}
                          </Button>
                          <Button
                            onClick={() =>
                              void run(async () => {
                                const result = await hubApi.rotateLicense(client.id);
                                setRevealed((values) => ({
                                  ...values,
                                  [client.id]: result.license_key,
                                }));
                                return `Licență nouă pentru ${client.company_name}. Cea veche nu mai funcționează.`;
                              })
                            }
                          >
                            <RefreshCw size={12} /> Rotește
                          </Button>
                          {revealed[client.id] && (
                            <CopyButton value={revealed[client.id]} />
                          )}
                        </div>
                      </td>
                      <td className="border-y border-slate-200 bg-white px-3 py-3">
                        {/* A real button, not a checkbox under a decorative
                            span: it is reachable by keyboard and by a click, and
                            its state is announced. */}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={client.status === 'active'}
                          aria-label={`${client.company_name}: activ sau suspendat`}
                          onClick={() =>
                            void run(async () => {
                              const next =
                                client.status === 'active' ? 'suspended' : 'active';
                              const result = await hubApi.setStatus(client.id, next);
                              return result.client.status === 'suspended'
                                ? `${client.company_name} a fost suspendat: site-ul și /admin sunt oprite.`
                                : `${client.company_name} a fost reactivat.`;
                            })
                          }
                          className="group inline-flex items-center gap-2 text-xs font-semibold text-slate-600"
                        >
                          <span
                            className={`relative h-5 w-9 rounded-full transition ${
                              client.status === 'active'
                                ? 'bg-emerald-500'
                                : 'bg-slate-300'
                            } after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition group-hover:brightness-95 ${
                              client.status === 'active' ? 'after:translate-x-4' : ''
                            }`}
                          />
                          <span>
                            {client.status === 'active' ? 'Activ' : 'Suspendat'}
                          </span>
                        </button>
                      </td>
                      <td className="border-y border-slate-200 bg-white px-3 py-3 text-slate-700">
                        {money(client.monthly_fee)}
                        <p className="text-xs text-slate-400">ziua {client.billing_day}</p>
                      </td>
                      <td className="rounded-r-xl border border-l-0 border-slate-200 bg-white px-3 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            testId={`sso-${client.id}`}
                            disabled={busy === `sso:${client.id}` || client.status !== 'active'}
                            title={
                              client.status === 'active'
                                ? 'Deschide /admin pe site-ul clientului'
                                : 'Reactivează clientul pentru SSO'
                            }
                            onClick={() => openSso(client)}
                          >
                            <ShieldCheck size={12} /> Administrează Site (Super Admin SSO)
                          </Button>
                          <Button
                            testId={`cms-${client.id}`}
                            disabled={!client.site_id}
                            title={
                              client.site_id
                                ? 'Deschide editorul vizual al site-ului, în portal'
                                : 'Creează mai întâi site-ul în portal'
                            }
                            href={`/admin/?editSite=${client.site_id}&view=cms`}
                          >
                            <Pencil size={12} /> Deschide Editorul Vizual (CMS)
                          </Button>
                          <Button onClick={() => setEditing(client)}>
                            <Pencil size={12} /> Editează
                          </Button>
                          {client.site_status === 'missing' && (
                            <Button
                              onClick={() =>
                                void run(async () => {
                                  const result = await hubApi.provision(client.id);
                                  return result.provisioned === 'created'
                                    ? `Site creat în portal pentru ${client.store_domain}. Acum poți deschide administrarea.`
                                    : `Clientul a fost legat de site-ul existent ${client.store_domain}.`;
                                })
                              }
                            >
                              <Rocket size={12} /> Creează site în portal
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {created && (
        <Panel
          title="Licența clientului nou"
          description={`Pune această cheie în variabila de mediu a site-ului ${created.domain}. Se afișează o singură dată.`}
          actions={
            <Button onClick={() => setCreated(null)}>Am copiat-o</Button>
          }
        >
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-900 p-3">
            <code
              data-testid="hub-license"
              className="flex-1 break-all text-xs text-emerald-200"
            >
              {created.license}
            </code>
            <CopyButton value={created.license} />
          </div>
        </Panel>
      )}

      {editing && (
        <ClientForm
          client={editing === 'new' ? null : editing}
          close={() => setEditing(null)}
          saved={async (license, domain) => {
            setEditing(null);
            if (license) setCreated({ license, domain: domain ?? '' });
          }}
          run={run}
        />
      )}
    </>
  );
}

function CopyButton({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      onClick={() => {
        void navigator.clipboard
          .writeText(value)
          .then(() => {
            setDone(true);
            window.setTimeout(() => setDone(false), 2000);
          })
          .catch(() => setDone(false));
      }}
      title="Copiază licența"
    >
      {done ? <CheckCircle2 size={12} /> : <Copy size={12} />}
      {done ? 'Copiată' : 'Copiază'}
    </Button>
  );
}

function ClientForm({
  client,
  close,
  saved,
  run,
}: {
  client: HubClient | null;
  close: () => void;
  saved: (license?: string, domain?: string) => Promise<void>;
  run: (action: () => Promise<string | void>) => Promise<void>;
}) {
  const [license, setLicense] = useState('');
  const field =
    'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#6b1c2e] focus:ring-2 focus:ring-[#6b1c2e]/15';
  const label = 'text-xs font-bold uppercase tracking-wide text-slate-500';
  return (
    <Panel
      title={client ? `Editează ${client.company_name}` : 'Adaugă client'}
      description={
        client
          ? 'Domeniul rămâne neschimbat: licența și linkul SSO sunt legate de el.'
          : 'Licența se generează automat și se afișează o singură dată.'
      }
      actions={<Button onClick={close}>Închide</Button>}
    >
      {license && (
        <div className="space-y-2 rounded-xl bg-slate-900 p-3">
          <strong className="text-xs uppercase tracking-wide text-slate-300">
            Licență nouă
          </strong>
          <code className="block break-all text-xs text-emerald-200">{license}</code>
          <p className="text-xs text-slate-400">
            Pune-o în variabila de mediu a site-ului clientului și păstreaz-o doar acolo.
          </p>
          <CopyButton value={license} />
        </div>
      )}
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const input: Record<string, unknown> = {
            company_name: fields.get('company_name'),
            cui: fields.get('cui'),
            reg_com: fields.get('reg_com'),
            address: fields.get('address'),
            contact_name: fields.get('contact_name'),
            contact_email: fields.get('contact_email'),
            project_type: fields.get('project_type') as ProjectType,
            monthly_fee: Number(fields.get('monthly_fee') ?? 0),
            billing_day: Number(fields.get('billing_day') ?? 1),
          };
          if (!client)
            input.store_domain = String(fields.get('store_domain') ?? '')
              .trim()
              .toLowerCase();
          void run(async () => {
            if (client) {
              await hubApi.updateClient(client.id, input);
              await saved();
              return `Clientul ${input.company_name} a fost actualizat.`;
            }
            const result = await hubApi.createClient(input);
            setLicense(result.license_key);
            await saved(result.license_key, result.client.store_domain);
            return `Clientul ${result.client.company_name} a fost creat.`;
          });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className={label}>Nume firmă</span>
            <input name="company_name" defaultValue={client?.company_name ?? ''} maxLength={160} required className={field} />
          </label>
          <label className="space-y-1">
            <span className={label}>Domeniu magazin</span>
            <input
              name="store_domain"
              defaultValue={client?.store_domain ?? ''}
              maxLength={253}
              required
              disabled={Boolean(client)}
              pattern="[a-z0-9.-]+"
              className={`${field} disabled:bg-slate-100`}
            />
            <span className="text-xs text-slate-400">
              {client
                ? 'Domeniul nu se poate schimba după creare.'
                : 'Exact hostname-ul site-ului, fără https:// sau /.'}
            </span>
          </label>
          <label className="space-y-1">
            <span className={label}>Tip proiect</span>
            <select name="project_type" defaultValue={client?.project_type ?? 'booking'} className={field}>
              {projectTypes.map((type) => (
                <option key={type} value={type}>
                  {projectTypeLabels[type]}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className={label}>CUI</span>
            <input name="cui" defaultValue={client?.cui ?? ''} maxLength={24} className={field} />
          </label>
          <label className="space-y-1">
            <span className={label}>Nr. Registrul Comerțului</span>
            <input name="reg_com" defaultValue={client?.reg_com ?? ''} maxLength={40} className={field} />
          </label>
          <label className="space-y-1">
            <span className={label}>Adresă</span>
            <input name="address" defaultValue={client?.address ?? ''} maxLength={240} className={field} />
          </label>
          <label className="space-y-1">
            <span className={label}>Persoană de contact</span>
            <input name="contact_name" defaultValue={client?.contact_name ?? ''} maxLength={120} className={field} />
          </label>
          <label className="space-y-1">
            <span className={label}>Email contact</span>
            <input name="contact_email" type="email" defaultValue={client?.contact_email ?? ''} maxLength={254} className={field} />
          </label>
          <label className="space-y-1">
            <span className={label}>Tarif lunar (RON)</span>
            <input name="monthly_fee" type="number" min={0} step="0.01" defaultValue={client?.monthly_fee ?? 0} className={field} />
          </label>
          <label className="space-y-1">
            <span className={label}>Ziua de facturare (1–28)</span>
            <input name="billing_day" type="number" min={1} max={28} defaultValue={client?.billing_day ?? 1} className={field} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button tone="primary" submit>
            {client ? 'Salvează modificările' : 'Creează clientul'}
          </Button>
          <Button onClick={close}>Anulează</Button>
        </div>
      </form>
    </Panel>
  );
}

// ----------------------------------------------------------------- Billing

function BillingSection({
  invoices,
  oblioReady,
  loading,
  error,
  run,
}: {
  invoices: HubInvoice[];
  oblioReady: boolean;
  loading: boolean;
  error: unknown;
  run: (action: () => Promise<string | void>) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <>
      <LoadError error={error} />
      <Panel
        title="Facturare & SAGA"
        description="Facturile de mentenanță se emit în Oblio, se salvează în R2 și se trimit pe email."
        actions={
          <Button
            tone="primary"
            testId="invoice-run"
            disabled={!oblioReady || busy}
            onClick={() => {
              setBusy(true);
              void run(async () => {
                try {
                  const result = await hubApi.runInvoices();
                  const parts = [
                    `${result.issued.length} facturi emise pentru ${result.period}`,
                    result.skipped.length ? `${result.skipped.length} deja emise` : '',
                    result.failed.length
                      ? `${result.failed.length} eșuate: ${result.failed.map((item) => item.error).join('; ')}`
                      : '',
                  ].filter(Boolean);
                  return parts.join(' · ');
                } finally {
                  setBusy(false);
                }
              });
            }}
          >
            <Plus size={14} /> Emite Factură Acum
          </Button>
        }
      >
        {!oblioReady && (
          <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Oblio nu este configurat: setează VLLORA_OBLIO_EMAIL, VLLORA_OBLIO_SECRET și
            VLLORA_OBLIO_CIF.
          </p>
        )}
        {loading && <Loading label="Se încarcă facturile…" />}
        {!loading && invoices.length === 0 && (
          <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
            Nu există facturi emise.
          </p>
        )}
        {invoices.length > 0 && (
          <div className="-mx-5 overflow-x-auto px-5">
            <table className="w-full min-w-[760px] border-separate border-spacing-y-2 text-sm">
              <thead>
                <tr className="text-left text-[0.68rem] uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-1">Factură</th>
                  <th className="px-3 py-1">Client</th>
                  <th className="px-3 py-1">Sumă</th>
                  <th className="px-3 py-1">Emisă</th>
                  <th className="px-3 py-1">Stare</th>
                  <th className="px-3 py-1">Acțiuni</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="rounded-l-xl border border-r-0 border-slate-200 bg-white px-3 py-3">
                      <code className="text-xs">{invoice.invoice_number}</code>
                    </td>
                    <td className="border-y border-slate-200 bg-white px-3 py-3">
                      {invoice.client_name}
                    </td>
                    <td className="border-y border-slate-200 bg-white px-3 py-3 font-semibold">
                      {money(invoice.amount)}
                    </td>
                    <td className="border-y border-slate-200 bg-white px-3 py-3 text-slate-600">
                      {day(invoice.issued_at)}
                    </td>
                    <td className="border-y border-slate-200 bg-white px-3 py-3">
                      <Pill tone={invoice.status === 'paid' ? 'good' : 'warn'}>
                        {invoice.status === 'paid' ? 'Încasată' : 'Neîncasată'}
                      </Pill>
                    </td>
                    <td className="rounded-r-xl border border-l-0 border-slate-200 bg-white px-3 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {invoice.has_pdf && (
                          <Button href={`/api/hub/invoices/${invoice.id}/pdf`} testId={`pdf-${invoice.id}`}>
                            <Download size={12} /> PDF din R2
                          </Button>
                        )}
                        {invoice.status === 'unpaid' && (
                          <Button
                            testId={`paid-${invoice.id}`}
                            onClick={() =>
                              void run(async () => {
                                const result = await hubApi.markPaid(invoice.id);
                                return result.oblio === 'ok'
                                  ? `${invoice.invoice_number} a fost marcată ca încasată și în Oblio.`
                                  : `${invoice.invoice_number} a fost marcată încasată; Oblio nu a confirmat încasarea.`;
                              })
                            }
                          >
                            <CheckCircle2 size={12} /> Marchează Încasat
                          </Button>
                        )}
                        {invoice.document_url && (
                          <Button href={invoice.document_url}>
                            <ExternalLink size={12} /> Oblio
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

// ------------------------------------------------------------------ Alerts

function AlertsSection({
  alerts,
  loading,
  error,
  run,
}: {
  alerts: HubAlert[];
  loading: boolean;
  error: unknown;
  run: (action: () => Promise<string | void>) => Promise<void>;
}) {
  const open = alerts.filter((alert) => !alert.resolved),
    closed = alerts.filter((alert) => alert.resolved);
  return (
    <>
      <LoadError error={error} />
      <Panel
        title="Alerte & monitorizare"
        description="Erorile primite de la site-urile clienților prin verificarea de licență."
        actions={
          <>
            <Pill tone={open.length ? 'bad' : 'good'}>{open.length} deschise</Pill>
            <Pill>{closed.length} rezolvate</Pill>
          </>
        }
      >
        {loading && <Loading label="Se încarcă alertele…" />}
        {!loading && alerts.length === 0 && (
          <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">
            Nicio alertă. Site-urile nu au raportat erori.
          </p>
        )}
        {alerts.length > 0 && (
          <ul className="space-y-2">
            {[...open, ...closed].map((alert) => (
              <li
                key={alert.id}
                className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border p-3 ${
                  alert.resolved
                    ? 'border-slate-200 bg-slate-50'
                    : 'border-amber-200 bg-amber-50/60'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm text-slate-900">{alert.client_name}</strong>
                    <Pill tone={alert.resolved ? 'good' : 'warn'}>{alert.alert_type}</Pill>
                    {alert.resolved && <Pill tone="muted">Rezolvată</Pill>}
                  </div>
                  <p className="text-sm text-slate-700">{alert.message}</p>
                  <p className="text-xs text-slate-400">
                    {new Date(alert.created_at).toLocaleString('ro-RO')}
                  </p>
                </div>
                <Button
                  testId={`resolve-${alert.id}`}
                  onClick={() =>
                    void run(async () => {
                      await hubApi.resolveAlert(alert.id, !alert.resolved);
                      return alert.resolved
                        ? 'Alerta a fost redeschisă.'
                        : 'Alerta a fost marcată rezolvată.';
                    })
                  }
                >
                  {alert.resolved ? (
                    <>
                      <RefreshCw size={12} /> Redeschide
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={12} /> Marchează Rezolvat
                    </>
                  )}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
