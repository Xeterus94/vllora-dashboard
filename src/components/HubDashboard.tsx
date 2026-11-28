import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  CalendarClock,
  CheckCircle2,
  Copy,
  Download,
  Euro,
  ExternalLink,
  FileText,
  KeyRound,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  ShieldCheck,
  ShieldOff,
  Users,
} from 'lucide-react';
import type {
  HubAlert,
  HubClient,
  HubInvoice,
  HubOverview,
  ProjectType,
} from '../../shared/hub';
import { pingWindowMs, projectTypeLabels } from '../../shared/hub';
import type { HubSession } from '../lib/hub-api';
import { hubApi, HubError } from '../lib/hub-api';
import { Alert, Empty, Field, Panel, VlloraLogo } from './PortalUI';

const money = (value: number) =>
  new Intl.NumberFormat('ro-RO', {
    style: 'currency',
    currency: 'RON',
    maximumFractionDigits: 2,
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

type Tab = 'clients' | 'billing' | 'alerts';

const errorText = (error: unknown) =>
  error instanceof HubError
    ? error.message
    : 'Operațiunea nu a putut fi finalizată.';

export function HubDashboard({
  session,
  onLogout,
}: {
  session: HubSession;
  onLogout: () => void;
}) {
  const [tab, setTab] = useState<Tab>('clients'),
    [overview, setOverview] = useState<HubOverview>(),
    [clients, setClients] = useState<HubClient[]>([]),
    [invoices, setInvoices] = useState<HubInvoice[]>([]),
    [alerts, setAlerts] = useState<HubAlert[]>([]),
    [oblioReady, setOblioReady] = useState(true),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setError('');
    try {
      const [summary, list, bills, issues] = await Promise.all([
        hubApi.overview(),
        hubApi.clients(),
        hubApi.invoices(),
        hubApi.alerts(),
      ]);
      setOverview(summary);
      setClients(list.clients);
      setInvoices(bills.invoices);
      setOblioReady(bills.oblio_configured);
      setAlerts(issues.alerts);
    } catch (e) {
      if (e instanceof HubError && e.status === 401) return onLogout();
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [onLogout]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (action: () => Promise<string | void>) => {
    setError('');
    setNotice('');
    try {
      const text = await action();
      await load();
      if (text) setNotice(text);
    } catch (e) {
      if (e instanceof HubError && e.status === 401) return onLogout();
      setError(errorText(e));
    }
  };

  const logout = () =>
    void act(async () => {
      await hubApi.logout();
      onLogout();
    });

  return (
    <div className="portal-shell hub-shell">
      <header className="topbar">
        <div className="wrap head-inner">
          <div className="brand-lockup">
            <VlloraLogo />
            <div>
              <p>Vllora Studio</p>
              <span className="eyebrow tenant-label">Master Agency Hub</span>
            </div>
          </div>
          <div className="controls">
            <span className="badge">{session.email}</span>
            <button className="button secondary" onClick={logout}>
              <LogOut size={16} /> Deconectare
            </button>
          </div>
        </div>
      </header>
      <main className="wrap page stack">
        {error && <Alert>{error}</Alert>}
        {notice && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
        <section className="card-grid">
          <Kpi
            icon={<Euro size={18} />}
            label="MRR lunar"
            value={overview ? money(overview.mrr) : '—'}
            hint="Suma abonamentelor active"
          />
          <Kpi
            icon={<Users size={18} />}
            label="Clienți activi"
            value={overview ? String(overview.active_clients) : '—'}
            hint={
              overview
                ? `${overview.suspended_clients} suspendați · ${overview.disconnected} fără ping`
                : ''
            }
          />
          <Kpi
            icon={<FileText size={18} />}
            label="Facturi neîncasate"
            value={overview ? money(overview.unpaid_total) : '—'}
            hint={
              overview
                ? `${overview.unpaid_count} facturi emise, neîncasate`
                : ''
            }
          />
          <Kpi
            icon={<AlertTriangle size={18} />}
            label="Alerte deschise"
            value={overview ? String(overview.open_alerts) : '—'}
            hint="Erori trimise de site-urile clienților"
          />
        </section>
        <nav className="tabs portal-tabs" aria-label="Hub">
          <button
            aria-current={tab === 'clients' ? 'page' : undefined}
            onClick={() => setTab('clients')}
          >
            <Users size={16} /> Clienți &amp; Site-uri
          </button>
          <button
            aria-current={tab === 'billing' ? 'page' : undefined}
            onClick={() => setTab('billing')}
          >
            <FileText size={16} /> Facturare &amp; SAGA
          </button>
          <button
            aria-current={tab === 'alerts' ? 'page' : undefined}
            onClick={() => setTab('alerts')}
          >
            <AlertTriangle size={16} /> Alerte Tehnice
          </button>
        </nav>
        {loading && <p role="status">Se încarcă datele agenției…</p>}
        {tab === 'clients' && (
          <ClientsTab clients={clients} act={act} reload={load} />
        )}
        {tab === 'billing' && (
          <BillingTab
            invoices={invoices}
            oblioReady={oblioReady}
            act={act}
          />
        )}
        {tab === 'alerts' && <AlertsTab alerts={alerts} act={act} />}
      </main>
    </div>
  );
}

function Kpi({
  icon,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="stat-card">
      <span className="eyebrow">
        {icon} {label}
      </span>
      <strong style={{ fontSize: '1.7rem', lineHeight: 1.15 }}>{value}</strong>
      {hint && <p className="muted">{hint}</p>}
    </div>
  );
}

function CopyLicense({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="button secondary small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          window.setTimeout(() => setDone(false), 2000);
        } catch {
          setDone(false);
        }
      }}
    >
      {done ? <CheckCircle2 size={14} /> : <Copy size={14} />}
      {done ? 'Copiată' : 'Copiază licența'}
    </button>
  );
}

function ClientsTab({
  clients,
  act,
  reload,
}: {
  clients: HubClient[];
  act: (action: () => Promise<string | void>) => Promise<void>;
  reload: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<HubClient | 'new' | null>(null);
  const [busy, setBusy] = useState('');
  // A licence is readable once, right after creation. It lives in its own panel
  // so it survives the form closing and is not lost with the form state.
  const [created, setCreated] = useState<{ license: string; domain: string } | null>(
    null,
  );
  // Revealing a licence is a deliberate, audited request: the list never carries
  // the secret, so a screenshot of the table is not a leak.
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const now = Date.now();

  const openSso = (client: HubClient) =>
    void act(async () => {
      setBusy(`sso:${client.id}`);
      try {
        const result = await hubApi.sso(client.id);
        // Opening in a new tab must happen inside the click's task, otherwise
        // the popup blocker sees it as an unsolicited window.
        window.open(result.url, '_blank', 'noopener,noreferrer');
        return `Link SSO generat pentru ${result.domain} (valabil ${result.expires_in} secunde).`;
      } finally {
        setBusy('');
      }
    });

  return (
    <div className="stack">
      <Panel
        title="Clienți & site-uri"
        description="Fiecare client are un domeniu, o licență și un comutator activ/suspendat."
      >
        <div className="controls">
          <button
            className="button primary"
            onClick={() => setEditing('new')}
          >
            <Plus size={16} /> Adaugă client
          </button>
          <button className="button secondary" onClick={() => void reload()}>
            <RefreshCw size={16} /> Actualizează
          </button>
        </div>
        {clients.length === 0 ? (
          <Empty>Nu există clienți încă. Adaugă primul client.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Domeniu</th>
                  <th>Tip</th>
                  <th>Conexiune</th>
                  <th>Licență</th>
                  <th>Tarif</th>
                  <th>Acțiuni</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((client) => {
                  const expired =
                    !client.last_ping ||
                    now - client.last_ping > pingWindowMs;
                  return (
                    <tr key={client.id}>
                      <td>
                        <strong>{client.company_name}</strong>
                        {client.contact_email && (
                          <div className="muted small">
                            {client.contact_email}
                          </div>
                        )}
                      </td>
                      <td>
                        <a
                          href={`https://${client.store_domain}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {client.store_domain} <ExternalLink size={12} />
                        </a>
                      </td>
                      <td>{projectTypeLabels[client.project_type]}</td>
                      <td>
                        {client.status === 'suspended' ? (
                          <span className="badge">Suspendat</span>
                        ) : expired ? (
                          <span className="badge">
                            <CalendarClock size={12} /> {ago(client.last_ping)}
                          </span>
                        ) : (
                          <span className="badge good">
                            <BadgeCheck size={12} /> {ago(client.last_ping)}
                          </span>
                        )}
                      </td>
                      <td>
                        <code>
                          {revealed[client.id] ?? `vllora_live_••••${client.license_hint}`}
                        </code>
                        <div className="controls">
                          <button
                            type="button"
                            className="button secondary small"
                            disabled={busy === `reveal:${client.id}`}
                            onClick={() =>
                              void act(async () => {
                                const current = revealed[client.id];
                                if (current) {
                                  setRevealed(({ [client.id]: _, ...rest }) => rest);
                                  return;
                                }
                                setBusy(`reveal:${client.id}`);
                                try {
                                  const result =
                                    await hubApi.revealLicense(client.id);
                                  setRevealed((values) => ({
                                    ...values,
                                    [client.id]: result.license_key,
                                  }));
                                } finally {
                                  setBusy('');
                                }
                              })
                            }
                            aria-pressed={revealed[client.id] !== undefined}
                          >
                            <KeyRound size={14} />
                            {revealed[client.id] === undefined
                              ? 'Arată'
                              : 'Ascunde'}
                          </button>
                          {revealed[client.id] && (
                            <CopyLicense value={revealed[client.id]} />
                          )}
                        </div>
                      </td>
                      <td>
                        {money(client.monthly_fee)}
                        <div className="muted small">
                          ziua {client.billing_day}
                        </div>
                      </td>
                      <td>
                        <div className="controls">
                          <button
                            className="button primary small"
                            disabled={busy === `sso:${client.id}` || client.status !== 'active'}
                            onClick={() => openSso(client)}
                            title={
                              client.status === 'active'
                                ? 'Deschide /admin pe site-ul clientului'
                                : 'Reactivează clientul pentru SSO'
                            }
                          >
                            <ShieldCheck size={14} /> Administrează Site (Super Admin)
                          </button>
                          <button
                            className="button secondary small"
                            onClick={() => setEditing(client)}
                          >
                            <Pencil size={14} /> Editează
                          </button>
                          {client.site_status === 'missing' && (
                            <button
                              className="button secondary small"
                              onClick={() =>
                                void act(async () => {
                                  const result = await hubApi.provision(client.id);
                                  return result.provisioned === 'created'
                                    ? `Site creat în portal pentru ${client.store_domain}. Acum poți deschide administrarea.`
                                    : `Clientul a fost legat de site-ul existent ${client.store_domain}.`;
                                })
                              }
                            >
                              <Rocket size={14} /> Creează site în portal
                            </button>
                          )}
                          <button
                            className="button secondary small"
                            onClick={() =>
                              void act(async () => {
                                const result = await hubApi.setStatus(
                                  client.id,
                                  client.status === 'active'
                                    ? 'suspended'
                                    : 'active',
                                );
                                return result.client.status === 'suspended'
                                  ? `${client.company_name} a fost suspendat: site-ul și /admin sunt oprite.`
                                  : `${client.company_name} a fost reactivat.`;
                              })
                            }
                          >
                            {client.status === 'active' ? (
                              <>
                                <ShieldOff size={14} /> Suspendă
                              </>
                            ) : (
                              <>
                                <ShieldCheck size={14} /> Reactivează
                              </>
                            )}
                          </button>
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
        >
          <div className="secret">
            <code>{created.license}</code>
            <div className="controls">
              <CopyLicense value={created.license} />
              <button
                type="button"
                className="button secondary small"
                onClick={() => setCreated(null)}
              >
                Am copiat-o
              </button>
            </div>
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
            await reload();
          }}
          act={act}
        />
      )}
    </div>
  );
}

function ClientForm({
  client,
  close,
  saved,
  act,
}: {
  client: HubClient | null;
  close: () => void;
  saved: (license?: string, domain?: string) => Promise<void>;
  act: (action: () => Promise<string | void>) => Promise<void>;
}) {
  const [license, setLicense] = useState('');
  return (
    <Panel
      title={client ? `Editează ${client.company_name}` : 'Adaugă client'}
      description={
        client
          ? 'Domeniul rămâne neschimbat: licența și linkul SSO sunt legate de el.'
          : 'Licența se generează automat și se afișează o singură dată.'
      }
    >
      {license && (
        <div className="secret">
          <strong>Licență nouă</strong>
          <code>{license}</code>
          <p className="muted small">
            Pune-o în variabila de mediu a site-ului clientului și păstreaz-o
            doar acolo.
          </p>
          <CopyLicense value={license} />
        </div>
      )}
      <form
        className="stack"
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
          if (!client) {
            input.store_domain = String(fields.get('store_domain') ?? '')
              .trim()
              .toLowerCase();
          }
          void act(async () => {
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
        <div className="form-grid">
          <Field label="Nume firmă">
            <input
              name="company_name"
              defaultValue={client?.company_name ?? ''}
              maxLength={160}
              required
            />
          </Field>
          <Field
            label="Domeniu magazin"
            hint={
              client
                ? 'Domeniul nu se poate schimba după creare.'
                : 'Exact hostname-ul site-ului, fără https:// sau /.'
            }
          >
            <input
              name="store_domain"
              defaultValue={client?.store_domain ?? ''}
              maxLength={253}
              required
              disabled={Boolean(client)}
              pattern="[a-z0-9.-]+"
            />
          </Field>
          <Field label="Tip proiect">
            <select
              name="project_type"
              defaultValue={client?.project_type ?? 'booking'}
            >
              <option value="ecommerce">{projectTypeLabels.ecommerce}</option>
              <option value="booking">{projectTypeLabels.booking}</option>
            </select>
          </Field>
          <Field label="CUI">
            <input name="cui" defaultValue={client?.cui ?? ''} maxLength={24} />
          </Field>
          <Field label="Nr. Registrul Comerțului">
            <input
              name="reg_com"
              defaultValue={client?.reg_com ?? ''}
              maxLength={40}
            />
          </Field>
          <Field label="Adresă">
            <input
              name="address"
              defaultValue={client?.address ?? ''}
              maxLength={240}
            />
          </Field>
          <Field label="Persoană de contact">
            <input
              name="contact_name"
              defaultValue={client?.contact_name ?? ''}
              maxLength={120}
            />
          </Field>
          <Field label="Email contact">
            <input
              name="contact_email"
              type="email"
              defaultValue={client?.contact_email ?? ''}
              maxLength={254}
            />
          </Field>
          <Field label="Tarif lunar (RON)">
            <input
              name="monthly_fee"
              type="number"
              min={0}
              step="0.01"
              defaultValue={client?.monthly_fee ?? 0}
            />
          </Field>
          <Field label="Ziua de facturare" hint="1–28, ca să existe în orice lună.">
            <input
              name="billing_day"
              type="number"
              min={1}
              max={28}
              defaultValue={client?.billing_day ?? 1}
            />
          </Field>
        </div>
        <div className="controls">
          <button className="button primary">
            {client ? 'Salvează modificările' : 'Creează clientul'}
          </button>
          <button type="button" className="button secondary" onClick={close}>
            Închide
          </button>
          {client && (
            <button
              type="button"
              className="button secondary"
              onClick={() =>
                void act(async () => {
                  const result = await hubApi.rotateLicense(client.id);
                  setLicense(result.license_key);
                  await saved(result.license_key, client.store_domain);
                  return 'Licența a fost schimbată. Cea veche nu mai funcționează.';
                })
              }
            >
              <KeyRound size={15} /> Rotește licența
            </button>
          )}
        </div>
      </form>
    </Panel>
  );
}

function BillingTab({
  invoices,
  oblioReady,
  act,
}: {
  invoices: HubInvoice[];
  oblioReady: boolean;
  act: (action: () => Promise<string | void>) => Promise<void>;
}) {
  return (
    <div className="stack">
      <Panel
        title="Facturare & SAGA"
        description="Facturile de mentenanță se emit în Oblio, se salvează în R2 și se trimit pe email."
      >
        {!oblioReady && (
          <p className="error">
            Oblio nu este configurat: setează VLLORA_OBLIO_EMAIL,
            VLLORA_OBLIO_SECRET și VLLORA_OBLIO_CIF.
          </p>
        )}
        <div className="controls">
          <button
            className="button primary"
            disabled={!oblioReady}
            onClick={() =>
              void act(async () => {
                const result = await hubApi.runInvoices();
                const parts = [
                  `${result.issued.length} facturi emise pentru ${result.period}`,
                  result.skipped.length
                    ? `${result.skipped.length} deja emise`
                    : '',
                  result.failed.length
                    ? `${result.failed.length} eșuate: ${result.failed
                        .map((item) => item.error)
                        .join('; ')}`
                    : '',
                ].filter(Boolean);
                return parts.join(' · ');
              })
            }
          >
            <Plus size={16} /> Emite Factură Acum
          </button>
        </div>
        {invoices.length === 0 ? (
          <Empty>Nu există facturi emise.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Factură</th>
                  <th>Client</th>
                  <th>Sumă</th>
                  <th>Emisă</th>
                  <th>Stare</th>
                  <th>Acțiuni</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td>
                      <code>{invoice.invoice_number}</code>
                    </td>
                    <td>{invoice.client_name}</td>
                    <td>{money(invoice.amount)}</td>
                    <td>{day(invoice.issued_at)}</td>
                    <td>
                      <span
                        className={`badge ${invoice.status === 'paid' ? 'good' : ''}`}
                      >
                        {invoice.status === 'paid' ? 'Încasată' : 'Neîncasată'}
                      </span>
                    </td>
                    <td>
                      <div className="controls">
                        {invoice.has_pdf && (
                          <a
                            className="button secondary small"
                            href={`/api/hub/invoices/${invoice.id}/pdf`}
                          >
                            <Download size={14} /> PDF
                          </a>
                        )}
                        {invoice.status === 'unpaid' && (
                          <button
                            className="button secondary small"
                            onClick={() =>
                              void act(async () => {
                                await hubApi.markPaid(invoice.id);
                                return `${invoice.invoice_number} a fost marcată ca încasată.`;
                              })
                            }
                          >
                            <CheckCircle2 size={14} /> Marchează încasat
                          </button>
                        )}
                        {invoice.document_url && (
                          <a
                            className="button secondary small"
                            href={invoice.document_url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <ExternalLink size={14} /> Oblio
                          </a>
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

function AlertsTab({
  alerts,
  act,
}: {
  alerts: HubAlert[];
  act: (action: () => Promise<string | void>) => Promise<void>;
}) {
  const open = alerts.filter((alert) => !alert.resolved),
    closed = alerts.filter((alert) => alert.resolved);
  return (
    <div className="stack">
      <Panel
        title="Alerte tehnice"
        description="Erorile primite de la site-urile clienților prin verificarea de licență."
      >
        {alerts.length === 0 ? (
          <Empty>Nicio alertă. Site-urile nu au raportat erori.</Empty>
        ) : (
          <div className="stack">
            {[...open, ...closed].map((alert) => (
              <div
                key={alert.id}
                className={alert.resolved ? 'empty' : 'notice'}
              >
                <div>
                  <strong>{alert.client_name}</strong>{' '}
                  <span className="badge">{alert.alert_type}</span>
                </div>
                <p>{alert.message}</p>
                <p className="muted small">
                  {new Date(alert.created_at).toLocaleString('ro-RO')}
                </p>
                <button
                  className="button secondary small"
                  onClick={() =>
                    void act(async () => {
                      await hubApi.resolveAlert(alert.id, !alert.resolved);
                      return alert.resolved
                        ? 'Alerta a fost redeschisă.'
                        : 'Alerta a fost marcată rezolvată.';
                    })
                  }
                >
                  {alert.resolved ? (
                    <>
                      <RefreshCw size={14} /> Redeschide
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={14} /> Marchează Rezolvat
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
