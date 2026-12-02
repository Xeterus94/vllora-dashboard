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
