// Vllora Studio · Master Agency Hub. The hub administers the agency's clients:
// who they are, what they pay, and whether their site is still allowed to run.
// It is a separate registry from `sites` (which is the portal tenant), but a
// client owns exactly one store domain, and that domain is the tenant host.

// Three kinds of work, in the agency's words: a shop, a booking site, or a
// presentation site (services + contact, no cart and no calendar).
export const projectTypes = ['ecommerce', 'booking', 'prezentare'] as const;
export type ProjectType = (typeof projectTypes)[number];
export const isProjectType = (value: unknown): value is ProjectType =>
  typeof value === 'string' && (projectTypes as readonly string[]).includes(value);

export const projectTypeLabels: Record<ProjectType, string> = {
  ecommerce: 'Magazin online',
  booking: 'Programări / rezervări',
  prezentare: 'Prezentare',
};

export const clientStatuses = ['active', 'suspended'] as const;
export type ClientStatus = (typeof clientStatuses)[number];
export const isClientStatus = (value: unknown): value is ClientStatus =>
  typeof value === 'string' &&
  (clientStatuses as readonly string[]).includes(value);

export const invoiceStatuses = ['unpaid', 'paid'] as const;
export type InvoiceStatus = (typeof invoiceStatuses)[number];

export const licensePrefix = 'vllora_live_';
// 32 hex characters after the prefix: enough entropy to be unguessable, short
// enough to paste into a site's environment variables.
export const licensePattern = /^vllora_live_[0-9a-f]{32}$/;

export type HubClient = {
  id: string;
  company_name: string;
  cui: string | null;
  reg_com: string | null;
  address: string | null;
  contact_name: string | null;
  contact_email: string | null;
  store_domain: string;
  // The portal tenant this client owns, when the domain is already provisioned.
  site_id: string | null;
  site_status: 'active' | 'suspended' | 'missing';
  project_type: ProjectType;
  // Only the last four characters: the full licence is fetched on demand so it
  // never sits in a list payload.
  license_hint: string;
  monthly_fee: number;
  billing_day: number;
  status: ClientStatus;
  last_ping: number | null;
  created_at: number;
};

export type HubInvoice = {
  id: string;
  client_id: string;
  client_name: string;
  invoice_number: string;
  amount: number;
  status: InvoiceStatus;
  // True when the PDF is in R2 and can be downloaded again.
  has_pdf: boolean;
  issued_at: number;
  // Kept outside the table: the hub only stores the artefact, not the provider
  // identifiers, but the UI can still open the source document.
  document_url?: string | null;
  // Result of the e-mail delivery attempt: the invoice is already issued, so a
  // failed mail is a warning, not a failure of the operation.
  email?: 'sent' | 'failed' | 'no_recipient' | 'not_configured';
};

export type HubAlert = {
  id: string;
  client_id: string;
  client_name: string;
  alert_type: string;
  message: string;
  resolved: boolean;
  created_at: number;
};

// The tenant row in the control plane: the commercial record plus what may be
// read from the portal tenant (SSL is Cloudflare's, so it has no row of its own).
export type HubTenant = HubClient & {
  ssl_active: boolean | null;
};

// Everything money-related about one client, derived from its invoices once, in
// one place: the table cell, the KPI and the chart must not each round a total
// differently. `billing_day` comes from the client, so it is passed in.
export type HubTenantBilling = {
  billed_total: number;
  paid_total: number;
  due_total: number;
  invoice_count: number;
  unpaid_count: number;
  overdue_count: number;
  paid_count: number;
  // The latest invoice that is still unpaid (or null): what the row shows as
  // "scadentă", and whether its month has already passed.
  due_since: number | null;
  overdue_since: number | null;
  last_invoice_at: number | null;
  last_payment_at: number | null;
  // Next occurrence of the client's billing day, in local time.
  next_invoice_at: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

// The invoice for month M is due in month M: an August invoice unpaid in
// September is past due. Using the month of issue keeps the rule honest for a
// client whose billing day is the 28th.
const startOfMonth = (value: number) => {
  const date = new Date(value);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
};

export const nextBillingDay = (billingDay: number, from = new Date()) => {
  const day = Math.min(28, Math.max(1, Math.round(billingDay) || 1));
  const candidate = new Date(
    from.getFullYear(),
    from.getMonth(),
    day,
    9,
    0,
    0,
  );
  if (candidate.getTime() < from.getTime() - DAY_MS)
    candidate.setMonth(candidate.getMonth() + 1);
  return candidate.getTime();
};

export const hubTenantBilling = (
  client: Pick<HubClient, 'billing_day'>,
  invoices: Pick<HubInvoice, 'client_id' | 'amount' | 'status' | 'issued_at'>[],
  now = Date.now(),
): HubTenantBilling => {
  const view: HubTenantBilling = {
    billed_total: 0,
    paid_total: 0,
    due_total: 0,
    invoice_count: 0,
    unpaid_count: 0,
    overdue_count: 0,
    paid_count: 0,
    due_since: null,
    overdue_since: null,
    last_invoice_at: null,
    last_payment_at: null,
    next_invoice_at: nextBillingDay(client.billing_day),
  };
  const currentMonth = startOfMonth(now);
  for (const invoice of invoices) {
    view.billed_total += invoice.amount;
    view.invoice_count += 1;
    if (invoice.issued_at > (view.last_invoice_at ?? 0))
      view.last_invoice_at = invoice.issued_at;
    if (invoice.status === 'paid') {
      view.paid_total += invoice.amount;
      view.paid_count += 1;
      if (invoice.issued_at > (view.last_payment_at ?? 0))
        view.last_payment_at = invoice.issued_at;
      continue;
    }
    view.due_total += invoice.amount;
    view.unpaid_count += 1;
    if (view.due_since === null || invoice.issued_at > view.due_since)
      view.due_since = invoice.issued_at;
    if (startOfMonth(invoice.issued_at) < currentMonth) {
      view.overdue_count += 1;
      if (view.overdue_since === null || invoice.issued_at > view.overdue_since)
        view.overdue_since = invoice.issued_at;
    }
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  view.billed_total = round(view.billed_total);
  view.paid_total = round(view.paid_total);
  view.due_total = round(view.due_total);
  return view;
};

// One line of the operator's audit trail, as the sidebar shows it: who did what,
// already in Romanian and already scoped to the hub's own actions.
export type HubActivity = {
  id: number;
  action: string;
  label: string;
  actor: string | null;
  site_id: string | null;
  at: number;
};

export type HubOverview = {
  mrr: number;
  active_clients: number;
  suspended_clients: number;
  unpaid_total: number;
  unpaid_count: number;
  open_alerts: number;
  // A site that stopped pinging for more than a day is treated as disconnected,
  // but only when it was ever seen; a new client is not "down" on day one.
  disconnected: number;
  currency: 'RON';
};

// The licence check answers these states; a suspended client must be stopped on
// the public site, not only in this dashboard.
export const licenseStates = ['active', 'suspended', 'unknown'] as const;
export type LicenseState = (typeof licenseStates)[number];

// A client is "connected" when it pinged in the last 24 hours.
export const pingWindowMs = 24 * 60 * 60 * 1000;

// The portal blueprint a hub project turns into when its site is provisioned.
export const projectSiteType: Record<
  ProjectType,
  'ecommerce' | 'appointments' | 'presentation'
> = { ecommerce: 'ecommerce', booking: 'appointments', prezentare: 'presentation' };
