import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  BadgeCheck,
  Bell,
  ChevronRight,
  Command,
  CreditCard,
  Database,
  ExternalLink,
  FileText,
  Gauge,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Mail,
  Percent,
  Plus,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import {
  hubTenantBilling,
  pingWindowMs,
  projectTypeLabels,
  type HubAlert,
  type HubInvoice,
  type HubTenant,
} from '../../shared/hub';
import type { HubSession } from '../lib/hub-api';
import { hubApi } from '../lib/hub-api';
import {
  noteSignedOut,
  useActivity,
  useAlerts,
  useClients,
  useInvoices,
  useOverview,
  useRefreshHub,
} from '../lib/hub-query';
import { BlueprintPanel } from './BlueprintPanel';
import { ClientForm } from './ClientForm';
import { RevenueChart } from './RevenueChart';
import { TenantDrawer } from './TenantDrawer';
import { TenantTable, type RowAction } from './TenantTable';
import {
  AlertTypeIcon,
  Button,
  CopyButton,
  Dot,
  Empty,
  IconTile,
  LoadError,
  Loading,
  Panel,
  Pill,
  Sparkline,
  ago,
  dateTime,
  day,
  money,
  shortMoney,
} from './ui';

type Section = 'overview' | 'tenants' | 'billing' | 'alerts' | 'settings';

const navigation: {
  group: string;
  items: { id: Section; label: string; icon: typeof Users; hint: string }[];
}[] = [
  {
    group: 'WaaS control',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard, hint: 'Venituri și stare' },
      { id: 'tenants', label: 'Tenanți & Site-uri', icon: Users, hint: 'Portofoliu WaaS' },
      {
        id: 'alerts',
        label: 'Uptime & API Alerts',
        icon: Activity,
        hint: 'Erori de la site-uri',
      },
    ],
  },
  {
    group: 'Billing & infra',
    items: [
      { id: 'billing', label: 'WaaS Billing & SAGA', icon: FileText, hint: 'Oblio & SAGA' },
      { id: 'settings', label: 'Platform Settings', icon: Server, hint: 'Configurare' },
    ],
  },
];

const sectionTitles: Record<Section, { title: string; subtitle: string }> = {
  overview: {
    title: 'Overview',
    subtitle: 'Venituri recurente, portofoliu și ce cere atenție acum.',
  },
  tenants: {
    title: 'Tenanți & Site-uri',
    subtitle: 'Fiecare client WaaS: domeniu, blueprint, licență și kill-switch.',
  },
  billing: {
    title: 'WaaS Billing & SAGA',
    subtitle: 'Facturile de abonament, din Oblio până în SAGA.',
  },
  alerts: {
    title: 'Uptime & API Alerts',
    subtitle: 'Erorile trimise de site-urile clienților prin verificarea de licență.',
  },
  settings: {
    title: 'Platform Settings',
    subtitle: 'Cum este configurată consola și ce lipsește din mediul worker-ului.',
  },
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
    [error, setError] = useState(''),
    [query, setQuery] = useState(''),
    [searchOpen, setSearchOpen] = useState(false),
    [sidebar, setSidebar] = useState(false),
    [form, setForm] = useState<HubTenant | 'new' | null>(null),
    [drawer, setDrawer] = useState<string | null>(null),
    [action, setAction] = useState<RowAction | null>(null),
    [busy, setBusy] = useState(''),
    [created, setCreated] = useState<{ license: string; domain: string } | null>(null);

  const overview = useOverview(),
    clients = useClients(),
    invoices = useInvoices(),
    alerts = useAlerts(),
    activity = useActivity(),
    refresh = useRefreshHub();

  const tenants = clients.data?.tenants ?? [],
    allInvoices = invoices.data?.invoices ?? [],
    allAlerts = alerts.data?.alerts ?? [],
    openAlerts = allAlerts.filter((alert) => !alert.resolved);

  useEffect(() => {
    if (!notice && !error) return;
    const timer = window.setTimeout(() => {
      setNotice('');
      setError('');
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [notice, error]);

  // ⌘K / Ctrl+K opens the tenant search, like the hint in the header promises.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
      if (event.key === 'Escape') setSearchOpen(false);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const run = async (work: () => Promise<string | void>) => {
    setError('');
    setNotice('');
    try {
      const text = await work();
      await refresh();
      if (text) setNotice(text);
    } catch (e) {
      if (e && typeof e === 'object' && 'status' in e && e.status === 401) return onLogout();
      setError(e instanceof Error ? e.message : 'Operațiunea nu a putut fi finalizată.');
    }
  };

  const logout = () =>
    void run(async () => {
      // Order matters: the server session goes first, then the screen forgets
      // the operator, and the cache must not treat the 401s in between as an
      // expired session (they would reload the page mid-logout).
      noteSignedOut();
      await hubApi.logout();
      onLogout();
    });

  const openSso = (client: HubTenant) =>
    void run(async () => {
      setBusy(`sso:${client.id}`);
      try {
        const result = await hubApi.sso(client.id);
        // Inside the click's task, or the popup blocker refuses the window.
        window.open(result.url, '_blank', 'noopener,noreferrer');
        // Says where it goes and for how long: the link is not a permanent key.
        return `Se deschide https://${result.domain}/admin cu o sesiune de agenție (link valabil ${result.expires_in} secunde).`;
      } finally {
        setBusy('');
      }
    });

  const toggleStatus = (client: HubTenant) =>
    void run(async () => {
      const next = client.status === 'active' ? 'suspended' : 'active';
      const result = await hubApi.setStatus(client.id, next);
      return result.client.status === 'suspended'
        ? `${client.company_name} a fost suspendat: site-ul și /admin sunt oprite.`
        : `${client.company_name} a fost reactivat.`;
    });

  const provision = (client: HubTenant) =>
    void run(async () => {
      setBusy(`provision:${client.id}`);
      try {
        const result = await hubApi.provision(client.id);
        return result.provisioned === 'created'
          ? `Site creat în portal pentru ${client.store_domain}. Acum poți deschide administrarea.`
          : `Clientul a fost legat de site-ul existent ${client.store_domain}.`;
      } finally {
        setBusy('');
      }
    });

  const removeClient = (client: HubTenant) =>
    void run(async () => {
      await hubApi.deleteClient(client.id);
      setAction(null);
      setDrawer(null);
      return `${client.company_name} a fost șters. Site-ul din portal a rămas neatins.`;
    });

  const runInvoice = (client: HubTenant) =>
    void run(async () => {
      setBusy(`invoice:${client.id}`);
      try {
        const result = await hubApi.runInvoices(client.id);
        setAction(null);
        if (result.issued.length)
          return `Factura ${result.issued[0].invoice_number} emisă în Oblio pentru ${client.company_name}.`;
        return `Nicio factură nouă pentru ${client.company_name}: ${result.skipped[0]?.reason ?? result.failed[0]?.error ?? 'deja emisă'}.`;
      } finally {
        setBusy('');
      }
    });

  const drawerTenant = tenants.find((client) => client.id === drawer) ?? null;

  return (
    <div className="waas-scroll flex min-h-screen bg-canvas text-body">
      {/* Sidebar: 224px, grouped, the session at the bottom. */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 flex w-56 shrink-0 flex-col border-r border-line-strong bg-panel transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebar ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-14 items-center gap-2.5 border-b border-line px-4">
          <span className="grid size-8 place-items-center rounded-lg bg-accent text-[#1a1a1a]">
            <Sparkles size={16} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold leading-tight text-white">
              Vllora Studio
            </p>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#666666]">
              WaaS OS
            </p>
          </div>
        </div>

        <nav aria-label="Secțiunile consolei" className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4">
          {navigation.map((group) => (
            <div key={group.group} className="space-y-1">
              <p className="waas-label px-2 pb-1">{group.group}</p>
              {group.items.map(({ id, label, icon: Icon, hint }) => {
                const current = section === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={current ? 'page' : undefined}
                    title={hint}
                    onClick={() => {
                      setSection(id);
                      setSidebar(false);
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition-colors duration-200 ${
                      current
                        ? 'bg-accent/15 text-accent'
                        : 'text-[#9ca3af] hover:bg-[#2a2a2a] hover:text-white'
                    }`}
                  >
                    <Icon size={15} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    {id === 'alerts' && openAlerts.length > 0 && (
                      <span className="rounded-full bg-bad px-1.5 text-[10px] font-bold leading-4 text-[#1a1a1a]">
                        {openAlerts.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="border-t border-line px-2.5 py-3">
          <div className="flex items-center gap-2.5 rounded-lg bg-[#2a2a2a] px-2.5 py-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-full border border-accent/40 bg-accent/15 text-[11px] font-bold uppercase text-accent">
              {session.email.slice(0, 2)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-medium text-white" title={session.email}>
                {session.email.split('@')[0]}
              </p>
              <p className="waas-label !text-[9px] !tracking-[0.08em] text-accent">
                WaaS Operator
              </p>
            </div>
            <button
              type="button"
              onClick={logout}
              title="Deconectare"
              aria-label="Deconectare"
              data-testid="hub-logout-side"
              className="rounded-md p-1 text-[#8b8b8b] transition-colors duration-200 hover:bg-[#333333] hover:text-bad"
            >
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>
      {sidebar && (
        <button
          type="button"
          aria-label="Închide meniul"
          onClick={() => setSidebar(false)}
          className="fixed inset-0 z-20 bg-black/60 lg:hidden"
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header: breadcrumb left, search + health + session right. */}
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line-strong bg-panel px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebar(true)}
              aria-label="Deschide meniul"
              className="rounded-lg border border-line-soft p-1.5 text-[#9ca3af] lg:hidden"
            >
              <LayoutDashboard size={15} />
            </button>
            <p className="flex min-w-0 items-center gap-1.5 text-[13px]">
              <span className="hidden text-[#8b8b8b] sm:inline">Vllora Studio WaaS</span>
              <ChevronRight size={13} className="hidden shrink-0 text-[#666666] sm:inline" />
              <span className="truncate font-medium text-accent">
                {sectionTitles[section].title}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative hidden md:block">
              <Search
                size={13}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#666666]"
              />
              <input
                type="search"
                value={query}
                onFocus={() => setSearchOpen(true)}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Caută domeniu sau firmă…"
                aria-label="Caută în hub"
                className="w-56 rounded-lg border border-[#3a3a3a] bg-[#2a2a2a] py-1.5 pl-7 pr-12 text-xs text-white placeholder:text-[#666666] outline-none transition-colors duration-200 focus:border-accent"
              />
              <kbd className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 rounded border border-[#3a3a3a] bg-[#1e1e1e] px-1 text-[9px] font-semibold text-[#8b8b8b]">
                ⌘ K
              </kbd>
            </div>
            <button
              type="button"
              onClick={() => setSection('alerts')}
              aria-label={`Alerte: ${openAlerts.length} deschise`}
              title={`${openAlerts.length} alerte deschise`}
              className="relative grid size-8 place-items-center rounded-lg border border-line-soft bg-raised text-[#9ca3af] transition-colors duration-200 hover:border-[#4a4a4a] hover:text-white"
            >
              <Bell size={14} />
              {openAlerts.length > 0 && (
                <span className="absolute -right-0.5 -top-0.5 grid size-3.5 place-items-center rounded-full bg-bad text-[8px] font-bold text-[#1a1a1a]">
                  {openAlerts.length > 9 ? '9+' : openAlerts.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSection('settings')}
              aria-label="Sănătatea worker-ului"
              title="Sănătatea API & a worker-ului"
              className="grid size-8 place-items-center rounded-lg border border-line-soft bg-raised text-[#9ca3af] transition-colors duration-200 hover:border-[#4a4a4a] hover:text-white"
            >
              <Gauge size={14} />
            </button>
            <button
              type="button"
              onClick={logout}
              aria-label="Deconectare"
              title={session.email}
              data-testid="hub-logout"
              className="relative grid size-9 place-items-center rounded-full bg-gradient-to-br from-accent to-[#f0b35c] p-[1.5px]"
            >
              <span className="grid size-full place-items-center rounded-full bg-panel text-[10px] font-bold uppercase text-accent">
                {session.email.slice(0, 2)}
              </span>
            </button>
          </div>
        </header>

        <main className="min-w-0 flex-1 space-y-4 px-3 py-4 sm:px-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight text-white">
                {sectionTitles[section].title}
              </h1>
              <p className="text-[13px] text-[#8b8b8b]">{sectionTitles[section].subtitle}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="hidden items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-1 text-[11px] text-[#8b8b8b] sm:flex">
                <BadgeCheck size={12} className="text-ok" /> {session.email}
              </span>
              <Button
                onClick={() => void refresh()}
                disabled={overview.isFetching}
                title="Reîncarcă datele agenției"
                testId="hub-refresh"
              >
                {overview.isFetching ? (
                  <LoaderCircle size={13} className="animate-spin" />
                ) : (
                  <Percent size={13} />
                )}
                Actualizează
              </Button>
              <Button tone="primary" onClick={() => setForm('new')} testId="hub-new-client">
                <Plus size={13} /> Provisionează Site WaaS
              </Button>
            </div>
          </div>

          {(error || notice) && (
            <div className="space-y-2" aria-live="polite">
              {error && (
                <p
                  role="alert"
                  className="rounded-lg border border-bad/30 bg-bad/10 px-3 py-2 text-[13px] font-medium text-bad"
                >
                  {error}
                </p>
              )}
              {notice && (
                <p
                  role="status"
                  className="rounded-lg border border-ok/30 bg-ok/10 px-3 py-2 text-[13px] font-medium text-ok"
                >
                  {notice}
                </p>
              )}
            </div>
          )}

          {form && (
            <ClientForm
              client={form === 'new' ? null : form}
              close={() => setForm(null)}
              onSaved={(license, domain) => {
                setForm(null);
                if (license) setCreated({ license, domain: domain ?? '' });
              }}
              run={run}
            />
          )}

          {section === 'overview' && (
            <OverviewSection
              overview={overview.data}
              clients={tenants}
              invoices={allInvoices}
              alerts={allAlerts}
              loading={overview.isLoading || clients.isLoading}
              error={overview.error ?? clients.error}
              go={setSection}
              onProvision={() => setForm('new')}
            />
          )}

          {created && (
            <Panel
              className="waas-fade-up border-ok/30"
              title="Licența clientului nou"
              description={`Pune această cheie în variabila de mediu a site-ului ${created.domain}. Se afișează o singură dată.`}
              actions={<Button tone="ghost" onClick={() => setCreated(null)}>Am copiat-o</Button>}
            >
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-[#1a1a1a] p-3">
                <code
                  data-testid="hub-license"
                  className="min-w-0 flex-1 break-all font-mono text-[12px] text-ok"
                >
                  {created.license}
                </code>
                <CopyButton value={created.license} />
              </div>
            </Panel>
          )}

          {section === 'tenants' && (
            <div className="space-y-4">
              {action?.kind === 'invoice' && (
                <Panel
                  className="waas-fade-up"
                  title={`Emitere factură · ${action.client.company_name}`}
                  description={`Abonament ${money(action.client.monthly_fee)} pentru luna curentă, prin Oblio.`}
                  actions={
                    <Button tone="ghost" onClick={() => setAction(null)}>
                      Renunță
                    </Button>
                  }
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      tone="primary"
                      disabled={busy === `invoice:${action.client.id}`}
                      onClick={() => runInvoice(action.client)}
                    >
                      <FileText size={12} /> Emite acum în Oblio
                    </Button>
                    <p className="text-[12px] text-[#8b8b8b]">
                      O singură factură pe lună: dacă a fost deja emisă, operațiunea este ignorată.
                    </p>
                  </div>
                </Panel>
              )}
              <TenantTable
                clients={tenants}
                invoices={allInvoices}
                loading={clients.isLoading}
                error={clients.error}
                action={action}
                setAction={setAction}
                onOpen={(client) => setDrawer(client.id)}
                onEdit={(client) => setForm(client)}
                onNew={() => setForm('new')}
                onSso={openSso}
                onStatus={toggleStatus}
                onDelete={removeClient}
                onProvision={provision}
              />
            </div>
          )}

          {section === 'billing' && (
            <BillingSection
              invoices={allInvoices}
              tenants={tenants}
              oblioReady={invoices.data?.oblio_configured ?? true}
              loading={invoices.isLoading}
              error={invoices.error}
              run={run}
            />
          )}

          {section === 'alerts' && (
            <AlertsSection
              alerts={allAlerts}
              loading={alerts.isLoading}
              error={alerts.error}
              run={run}
            />
          )}

          {section === 'settings' && (
            <SettingsSection
              session={session}
              overview={overview.data}
              activity={activity.data?.activity ?? []}
              activityLoading={activity.isLoading}
              alerts={allAlerts}
              invoices={allInvoices}
              tenants={tenants}
            />
          )}
        </main>
      </div>

      {searchOpen && (
        <SearchPalette
          tenants={tenants}
          query={query}
          setQuery={setQuery}
          close={() => setSearchOpen(false)}
          open={(client) => {
            setSearchOpen(false);
            setDrawer(client.id);
          }}
        />
      )}

      {drawerTenant && (
        <TenantDrawer
          client={drawerTenant}
          invoices={allInvoices}
          alerts={allAlerts}
          onClose={() => setDrawer(null)}
          onEdit={() => {
            setDrawer(null);
            setForm(drawerTenant);
          }}
          onSso={() => openSso(drawerTenant)}
          onStatus={() => toggleStatus(drawerTenant)}
          onInvoice={() => {
            setDrawer(null);
            setAction({ kind: 'invoice', client: drawerTenant });
          }}
          onDelete={() => setAction({ kind: 'delete', client: drawerTenant })}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Overview

type OverviewData = {
  mrr: number;
  active_clients: number;
  suspended_clients: number;
  unpaid_total: number;
  unpaid_count: number;
  open_alerts: number;
  disconnected: number;
};

function OverviewSection({
  overview,
  clients,
  invoices,
  alerts,
  loading,
  error,
  go,
  onProvision,
}: {
  overview?: OverviewData;
  clients: HubTenant[];
  invoices: HubInvoice[];
  alerts: HubAlert[];
  loading: boolean;
  error: unknown;
  go: (section: Section) => void;
  onProvision: () => void;
}) {
  const monthly = useMemo(() => {
    const rows = new Map<string, number[]>();
    for (const invoice of invoices) {
      const date = new Date(invoice.issued_at),
        key = `${date.getUTCFullYear()}-${date.getUTCMonth()}`;
      rows.set(key, [...(rows.get(key) ?? []), invoice.amount]);
    }
    return [...rows.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-5)
      .map(([, amounts]) => amounts.reduce((sum, value) => sum + value, 0));
  }, [invoices]);

  const recent = alerts.filter((alert) => !alert.resolved).slice(0, 4);
  const dueSoon = clients
    .filter((client) => client.status === 'active')
    .map((client) => ({
      client,
      view: hubTenantBilling(
        client,
        invoices.filter((invoice) => invoice.client_id === client.id),
      ),
    }))
    .filter((row) => row.view.overdue_count > 0)
    .slice(0, 3);

  const cards = [
    {
      label: 'Net MRR (abonamente WaaS)',
      value: overview ? money(overview.mrr) : '—',
      hint: overview
        ? `${overview.active_clients} active · ${overview.suspended_clients} suspendate`
        : '',
      icon: Wallet,
      values: monthly.length ? monthly : [1, 1, 1, 1, 1],
      tone: 'text-ok',
      footer: 'Venit recurent lunar, din abonamentele active',
    },
    {
      label: 'Tenanți activi',
      value: overview ? String(overview.active_clients) : '—',
      hint: overview ? `${overview.disconnected} fără ping în 24h` : '',
      icon: Users,
      values: [2, 3, 3, 4, Math.max(1, overview?.active_clients ?? 1)],
      tone: 'text-accent',
      footer: 'Site-uri care răspund la licență',
    },
    {
      label: 'Facturi recurente restante',
      value: overview ? money(overview.unpaid_total) : '—',
      hint: overview ? `${overview.unpaid_count} facturi neîncasate` : '',
      icon: CreditCard,
      values: [1, 2, 2, 3, Math.max(1, overview?.unpaid_count ?? 1)],
      tone: 'text-warn',
      footer: 'Sume emise în Oblio și neîncasate',
    },
    {
      label: 'Sănătate API & alerte',
      value: overview ? String(overview.open_alerts) : '—',
      hint: overview ? 'erori deschise de la site-uri' : '',
      icon: Activity,
      values: [5, 4, 3, 2, Math.max(1, overview?.open_alerts ?? 1)],
      tone: (overview?.open_alerts ?? 0) > 0 ? 'text-bad' : 'text-ok',
      footer: 'Verificări de licență eșuate și ping-uri lipsă',
    },
  ];

  return (
    <div className="space-y-4">
      <LoadError error={error} />
      {loading && <Loading label="Se încarcă datele agenției…" />}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ label, value, hint, icon, values, tone, footer }) => (
          <article key={label} className="waas-card p-4">
            <div className="flex items-start justify-between gap-2">
              <p className="waas-label max-w-[70%] leading-snug">{label}</p>
              <IconTile icon={icon} size={26} tone="muted" />
            </div>
            <div className="mt-3 flex items-end justify-between gap-3">
              <p className={`text-2xl font-bold tracking-tight ${tone}`}>{value}</p>
              <Sparkline values={values} tone={label.includes('restante') ? 'bad' : 'accent'} />
            </div>
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2.5">
              <p className="truncate text-[11px] text-[#7a7a7a]" title={footer}>
                {hint || footer}
              </p>
              <span
                className="text-[#666666]"
                title={footer}
                aria-label={footer}
                role="img"
              >
                <ArrowUpRight size={12} />
              </span>
            </div>
          </article>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-12">
        <Panel
          className="xl:col-span-8"
          title="WaaS Recurring Revenue Trend"
          description="MRR facturat în Oblio vs. încasat, pe 6 luni."
          actions={
            <Button size="sm" onClick={() => go('billing')}>
              <FileText size={12} /> Facturare
            </Button>
          }
        >
          {invoices.length ? (
            <RevenueChart invoices={invoices} />
          ) : (
            <Empty>
              Nu există facturi emise încă. Prima factură se emite din WaaS Billing &amp; SAGA.
            </Empty>
          )}
        </Panel>

        <Panel
          className="xl:col-span-4"
          title="Blueprint & churn risk"
          description="Distribuția portofoliului și riscul dedus din facturi."
          actions={
            <Button size="sm" tone="ghost" onClick={onProvision} title="Provisionează un site">
              <Plus size={12} />
            </Button>
          }
        >
          <BlueprintPanel
            clients={clients}
            invoices={invoices}
            onOpenSettings={() => go('settings')}
          />
        </Panel>
      </div>

      <div className="grid gap-4 xl:grid-cols-12">
        <Panel
          className="xl:col-span-8"
          title="Tenanți recenți"
          description="Ultimii clienți adăugați, cu abonamentul lor."
          actions={
            <Button size="sm" onClick={() => go('tenants')}>
              <Users size={12} /> Toți tenanții
            </Button>
          }
          bodyClassName="p-0"
        >
          {clients.length === 0 ? (
            <div className="p-4">
              <Empty>Niciun tenant încă. Provisionează primul site WaaS.</Empty>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {[...clients]
                .sort((a, b) => b.created_at - a.created_at)
                .slice(0, 5)
                .map((client) => (
                  <li
                    key={client.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 transition-colors duration-200 hover:bg-[#2a2a2a]/50"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-white">
                        {client.company_name}
                      </p>
                      <p className="text-[11px] text-[#7a7a7a]">
                        {client.store_domain} · {projectTypeLabels[client.project_type]}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-semibold text-[#d7d7d7]">
                        {money(client.monthly_fee)}
                      </span>
                      {client.status === 'suspended' ? (
                        <Pill tone="bad">Suspendat</Pill>
                      ) : !client.last_ping || Date.now() - client.last_ping > pingWindowMs ? (
                        <Pill tone="warn">Fără ping</Pill>
                      ) : (
                        <Pill tone="ok">Activ</Pill>
                      )}
                    </div>
                  </li>
                ))}
            </ul>
          )}
        </Panel>

        <Panel
          className="xl:col-span-4"
          title="Alerte recente"
          description={`${alerts.filter((alert) => !alert.resolved).length} deschise`}
          actions={
            <Button size="sm" onClick={() => go('alerts')}>
              <Activity size={12} /> Toate
            </Button>
          }
          bodyClassName="p-0"
        >
          {recent.length === 0 ? (
            <div className="p-4">
              <Empty>Nicio alertă deschisă. Site-urile nu au raportat erori.</Empty>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {recent.map((alert) => (
                <li key={alert.id} className="flex gap-2.5 px-4 py-2.5">
                  <AlertTypeIcon type={alert.alert_type} />
                  <div className="min-w-0">
                    <p className="truncate text-[12px] font-medium text-white">
                      {alert.client_name}
                    </p>
                    <p className="line-clamp-2 text-[11px] text-[#8b8b8b]">{alert.message}</p>
                    <p className="text-[10px] text-[#666666]">{ago(alert.created_at)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {dueSoon.length > 0 && (
        <Panel
          title="Facturi restante"
          description="Clienții cu abonament neîncasat pe o lună încheiată."
          bodyClassName="p-0"
        >
          <ul className="divide-y divide-line">
            {dueSoon.map(({ client, view }) => (
              <li
                key={client.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-white">
                    {client.company_name}
                  </p>
                  <p className="text-[11px] text-[#7a7a7a]">
                    {view.overdue_count} facturi restante · cea mai veche{' '}
                    {day(view.overdue_since)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-semibold text-bad">
                    {money(view.due_total)}
                  </span>
                  <Button size="sm" onClick={() => go('billing')}>
                    <CreditCard size={11} /> Încasare
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

// ----------------------------------------------------------------- Billing

function BillingSection({
  invoices,
  tenants,
  oblioReady,
  loading,
  error,
  run,
}: {
  invoices: HubInvoice[];
  tenants: HubTenant[];
  oblioReady: boolean;
  loading: boolean;
  error: unknown;
  run: (work: () => Promise<string | void>) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [filter, setFilter] = useState<'all' | 'unpaid' | 'paid'>('all');
  const rows = invoices.filter((invoice) =>
    filter === 'all' ? true : invoice.status === filter,
  );
  const totalBilled = invoices.reduce((sum, invoice) => sum + invoice.amount, 0),
    totalPaid = invoices
      .filter((invoice) => invoice.status === 'paid')
      .reduce((sum, invoice) => sum + invoice.amount, 0),
    totalDue = totalBilled - totalPaid;
  const collected = totalBilled ? Math.round((totalPaid / totalBilled) * 100) : 0;

  const issueAll = () => {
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
  };

  return (
    <div className="space-y-4">
      <LoadError error={error} />
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: 'Facturat total', value: money(totalBilled), icon: FileText, tone: 'accent' },
          { label: 'Încasat', value: money(totalPaid), icon: Wallet, tone: 'ok' },
          { label: 'De încasat', value: money(totalDue), icon: CreditCard, tone: 'bad' },
        ].map(({ label, value, icon, tone }) => (
          <article key={label} className="waas-card flex items-center gap-3 p-4">
            <IconTile icon={icon} tone={tone === 'accent' ? 'accent' : tone === 'ok' ? 'ok' : 'bad'} size={34} />
            <div className="min-w-0">
              <p className="waas-label">{label}</p>
              <p className="text-xl font-bold text-white">{value}</p>
            </div>
          </article>
        ))}
      </div>

      {!oblioReady && (
        <p
          role="alert"
          className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[13px] text-warn"
        >
          Oblio nu este configurat: setează VLLORA_OBLIO_EMAIL, VLLORA_OBLIO_SECRET și
          VLLORA_OBLIO_CIF. Facturile existente rămân vizibile.
        </p>
      )}

      <Panel
        title="Facturare & SAGA"
        description={`${invoices.length} facturi · ${collected}% încasate. Emise în Oblio, salvate în R2, trimise pe email.`}
        bodyClassName="p-0"
        actions={
          <>
            <div className="flex rounded-lg border border-line-soft p-0.5">
              {(['all', 'unpaid', 'paid'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setFilter(value)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors duration-200 ${
                    filter === value ? 'bg-accent/15 text-accent' : 'text-[#8b8b8b] hover:text-white'
                  }`}
                >
                  {value === 'all' ? 'Toate' : value === 'unpaid' ? 'Neîncasate' : 'Încasate'}
                </button>
              ))}
            </div>
            <Button
              tone="primary"
              testId="invoice-run"
              disabled={!oblioReady || busy}
              onClick={issueAll}
            >
              <Plus size={13} /> Emite facturile lunii
            </Button>
          </>
        }
      >
        {loading && (
          <div className="p-4">
            <Loading label="Se încarcă facturile…" />
          </div>
        )}
        {!loading && rows.length === 0 && (
          <div className="p-4">
            <Empty>
              {tenants.length === 0
                ? 'Nu există clienți de facturat. Provisionează primul site WaaS.'
                : 'Nu există facturi emise.'}
            </Empty>
          </div>
        )}
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line">
                  {['Factură', 'Client', 'Sumă', 'Emisă', 'Stare', 'Acțiuni'].map((label) => (
                    <th key={label} className="waas-label px-4 py-2.5 whitespace-nowrap">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((invoice) => (
                  <tr
                    key={invoice.id}
                    className="border-b border-line transition-colors duration-200 hover:bg-[#2a2a2a]/50"
                  >
                    <td className="px-4 py-2.5">
                      <code className="font-mono text-[11px] text-[#d7d7d7]">
                        {invoice.invoice_number}
                      </code>
                    </td>
                    <td className="px-4 py-2.5 text-[13px] text-white">{invoice.client_name}</td>
                    <td className="px-4 py-2.5 text-[13px] font-semibold text-white">
                      {money(invoice.amount, 2)}
                    </td>
                    <td className="px-4 py-2.5 text-[12px] text-[#9ca3af]">
                      {day(invoice.issued_at)}
                    </td>
                    <td className="px-4 py-2.5">
                      <Pill tone={invoice.status === 'paid' ? 'ok' : 'warn'}>
                        {invoice.status === 'paid' ? 'Încasată' : 'Neîncasată'}
                      </Pill>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {invoice.has_pdf && (
                          <Button
                            size="sm"
                            href={`/api/hub/invoices/${invoice.id}/pdf`}
                            testId={`pdf-${invoice.id}`}
                          >
                            PDF
                          </Button>
                        )}
                        {invoice.status === 'unpaid' && (
                          <Button
                            size="sm"
                            tone="success"
                            testId={`paid-${invoice.id}`}
                            onClick={() =>
                              void run(async () => {
                                const result = await hubApi.markPaid(invoice.id);
                                return result.oblio === 'ok'
                                  ? `${invoice.invoice_number} marcată încasată și în Oblio.`
                                  : `${invoice.invoice_number} marcată încasată; Oblio nu a confirmat.`;
                              })
                            }
                          >
                            Marchează încasat
                          </Button>
                        )}
                        {invoice.document_url && (
                          <Button size="sm" tone="ghost" href={invoice.document_url} target="_blank">
                            <ExternalLink size={11} /> Oblio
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
    </div>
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
  run: (work: () => Promise<string | void>) => Promise<void>;
}) {
  const open = alerts.filter((alert) => !alert.resolved),
    closed = alerts.filter((alert) => alert.resolved);
  const types = [
    ...open.reduce((map, alert) => {
      map.set(alert.alert_type, (map.get(alert.alert_type) ?? 0) + 1);
      return map;
    }, new Map<string, number>()),
  ].sort((a, b) => b[1] - a[1]);

  return (
    <div className="space-y-4">
      <LoadError error={error} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <article className="waas-card p-4">
          <p className="waas-label">Alerte deschise</p>
          <p className={`mt-2 text-2xl font-bold ${open.length ? 'text-bad' : 'text-ok'}`}>
            {open.length}
          </p>
        </article>
        <article className="waas-card p-4">
          <p className="waas-label">Rezolvate</p>
          <p className="mt-2 text-2xl font-bold text-white">{closed.length}</p>
        </article>
        <article className="waas-card p-4">
          <p className="waas-label">Tipul dominant</p>
          <p className="mt-2 truncate text-sm font-semibold text-white">
            {types[0]?.[0] ?? 'niciunul'}
          </p>
        </article>
        <article className="waas-card p-4">
          <p className="waas-label">Ultima alertă</p>
          <p className="mt-2 text-sm font-semibold text-white">{ago(alerts[0]?.created_at)}</p>
        </article>
      </div>

      <Panel
        title="Uptime & API alerts"
        description="Erorile primite de la site-uri prin verificarea de licență. O alertă per tip și client."
        bodyClassName="p-0"
      >
        {loading && (
          <div className="p-4">
            <Loading label="Se încarcă alertele…" />
          </div>
        )}
        {!loading && alerts.length === 0 && (
          <div className="p-4">
            <Empty>Nicio alertă. Site-urile nu au raportat erori.</Empty>
          </div>
        )}
        {alerts.length > 0 && (
          <ul className="divide-y divide-line">
            {[...open, ...closed].map((alert) => (
              <li key={alert.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                <AlertTypeIcon type={alert.alert_type} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-[13px] font-medium text-white">
                      {alert.client_name}
                    </strong>
                    <Pill tone={alert.resolved ? 'ok' : 'bad'}>{alert.alert_type}</Pill>
                    {alert.resolved && <Pill tone="muted">Rezolvată</Pill>}
                  </div>
                  <p className="text-[12px] text-[#c9c9c9]">{alert.message}</p>
                  <p className="text-[10px] text-[#666666]">{dateTime(alert.created_at)}</p>
                </div>
                <Button
                  size="sm"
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
                  {alert.resolved ? 'Redeschide' : 'Marchează rezolvată'}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- Settings

function SettingsSection({
  session,
  overview,
  activity,
  activityLoading,
  alerts,
  invoices,
  tenants,
}: {
  session: HubSession;
  overview?: OverviewData;
  activity: import('../../shared/hub').HubActivity[];
  activityLoading: boolean;
  alerts: HubAlert[];
  invoices: HubInvoice[];
  tenants: HubTenant[];
}) {
  const rows: { label: string; value: string; ok: boolean; icon: typeof ShieldCheck }[] = [
    {
      label: 'Sesiune hub (KV)',
      value: `activă pentru ${session.email}`,
      ok: true,
      icon: ShieldCheck,
    },
    {
      label: 'Google OAuth',
      value: 'configurat prin GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET',
      ok: true,
      icon: Mail,
    },
    {
      label: 'Oblio (SAGA)',
      value: invoices.length
        ? `${invoices.filter((invoice) => invoice.status === 'unpaid').length} facturi neîncasate`
        : 'nicio factură emisă încă',
      ok: true,
      icon: FileText,
    },
    {
      label: 'Baza de date D1',
      value: `${tenants.length} clienți · ${invoices.length} facturi · ${alerts.length} alerte`,
      ok: true,
      icon: Database,
    },
  ];
  return (
    <div className="grid gap-4 xl:grid-cols-12">
      <Panel className="xl:col-span-7" title="Starea platformei" description="Legăturile consoli cu serviciile worker-ului.">
        <ul className="space-y-2">
          {rows.map(({ label, value, ok, icon }) => (
            <li
              key={label}
              className="flex items-center gap-3 rounded-lg border border-line bg-[#222222] px-3 py-2.5"
            >
              <IconTile icon={icon} tone={ok ? 'ok' : 'bad'} size={30} />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-medium text-white">{label}</p>
                <p className="truncate text-[11px] text-[#8b8b8b]">{value}</p>
              </div>
              <Pill tone={ok ? 'ok' : 'bad'}>{ok ? 'Conectat' : 'Configurare'}</Pill>
            </li>
          ))}
        </ul>
        {overview && (
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ['MRR', money(overview.mrr)],
              ['Clienți', String(overview.active_clients + overview.suspended_clients)],
              ['Restant', shortMoney(overview.unpaid_total)],
              ['Alerte', String(overview.open_alerts)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-line bg-[#1e1e1e] px-3 py-2">
                <p className="waas-label">{label}</p>
                <p className="mt-1 text-sm font-semibold text-white">{value}</p>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        className="xl:col-span-5"
        title="Jurnal operator"
        description="Ultimele operațiuni din consolă."
        bodyClassName="p-0"
      >
        {activityLoading ? (
          <div className="p-4">
            <Loading label="Se încarcă jurnalul…" />
          </div>
        ) : activity.length === 0 ? (
          <div className="p-4">
            <Empty>Nicio operațiune înregistrată încă.</Empty>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {activity.map((item) => (
              <li key={item.id} className="flex items-start gap-2.5 px-4 py-2.5">
                <span className="mt-1.5 shrink-0">
                  <Dot tone="warn" />
                </span>
                <div className="min-w-0">
                  <p className="text-[12px] text-[#d7d7d7]">{item.label}</p>
                  <p className="text-[10px] text-[#666666]">
                    {dateTime(item.at)}
                    {item.actor ? ` · ${item.actor}` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

// ----------------------------------------------------------- Search palette

function SearchPalette({
  tenants,
  query,
  setQuery,
  close,
  open,
}: {
  tenants: HubTenant[];
  query: string;
  setQuery: (value: string) => void;
  close: () => void;
  open: (client: HubTenant) => void;
}) {
  const needle = query.trim().toLowerCase();
  const matches = tenants
    .filter((client) =>
      needle
        ? [client.company_name, client.store_domain, client.cui]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(needle))
        : true,
    )
    .slice(0, 6);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-24" role="dialog" aria-modal="true" aria-label="Caută tenanți">
      <button type="button" aria-label="Închide căutarea" onClick={close} className="absolute inset-0" />
      <div className="waas-fade-up relative w-full max-w-lg overflow-hidden rounded-xl border border-line-soft bg-[#222222]">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <Search size={14} className="text-[#666666]" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Domeniu, firmă sau CUI…"
            aria-label="Caută tenanți"
            className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-[#666666] outline-none"
          />
          <kbd className="rounded border border-[#3a3a3a] bg-[#1e1e1e] px-1.5 text-[10px] text-[#8b8b8b]">
            ESC
          </kbd>
        </div>
        <ul className="max-h-72 overflow-y-auto py-1">
          {matches.length === 0 && (
            <li className="px-3 py-6 text-center text-xs text-[#8b8b8b]">
              Niciun tenant găsit.
            </li>
          )}
          {matches.map((client) => (
            <li key={client.id}>
              <button
                type="button"
                onClick={() => open(client)}
                className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors duration-200 hover:bg-[#2a2a2a]"
              >
                <IconTile icon={Command} size={26} tone="muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-medium text-white">
                    {client.company_name}
                  </span>
                  <span className="block truncate text-[11px] text-[#7a7a7a]">
                    {client.store_domain}
                  </span>
                </span>
                {client.status === 'suspended' ? (
                  <Pill tone="bad">Suspendat</Pill>
                ) : (
                  <Pill tone="ok">Activ</Pill>
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
