import type {
  HubActivity,
  HubAlert,
  HubClient,
  HubInvoice,
  HubOverview,
  HubTenant,
} from '../../shared/hub';

// The hub is a second console in the same SPA: it always talks to the platform
// origin (/api/hub/…), never to a tenant prefix, and never through the client
// portal's own request() mount.
export type HubSession = {
  email: string;
  created_at: number;
  configured?: boolean;
};

export class HubError extends Error {
  constructor(
    public status: number,
    text: string,
  ) {
    super(text);
  }
}

// Endpoints that answer with no body (logout) or with a redirect (PDF) must not
// go through the JSON path, or a successful 204 would read as a failure.
async function hubEmpty(path: string, method = 'GET'): Promise<void> {
  const response = await fetch(`/api/hub${path}`, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok)
    throw new HubError(
      response.status,
      (await response.json().catch(() => null))?.error ||
        'Cererea nu a putut fi finalizată.',
    );
}

async function hub<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/hub${path}`, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers:
      body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null)
    throw new HubError(
      response.status,
      (data && typeof data.error === 'string' && data.error) ||
        'Cererea nu a putut fi finalizată.',
    );
  return data as T;
}

export const hubApi = {
  login: (email: string, password: string) =>
    fetch('/api/hub/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }).then(async (response) => {
      const data = await response.json().catch(() => null);
      if (!response.ok)
        throw new HubError(
          response.status,
          (data && data.error) || 'Autentificare eșuată.',
        );
      return data as { session: HubSession };
    }),
  me: () => hub<{ session: HubSession }>('/auth/me'),
  // Whether the Google button may be shown (its variables exist on the server).
  // Mounted outside /api/hub because it must answer before there is a session,
  // so it does not go through `hub()`.
  oauthProviders: async () => {
    const response = await fetch('/api/oauth/providers', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!response.ok)
      throw new HubError(response.status, 'Login-ul cu Google este indisponibil.');
    return (await response.json()) as {
      configured: boolean;
      providers: { google: boolean };
    };
  },
  logout: () => hubEmpty('/auth/logout', 'POST'),
  overview: () => hub<HubOverview>('/overview'),
  clients: () =>
    hub<{ clients: HubClient[]; ping_window_ms: number }>('/clients'),
  // The table's own read: the same rows plus the portal tenant's TLS state.
  tenants: () =>
    hub<{ tenants: HubTenant[]; ping_window_ms: number }>('/tenants'),
  createClient: (input: Record<string, unknown>) =>
    hub<{ client: HubClient; license_key: string }>('/clients', 'POST', input),
  updateClient: (id: string, input: Record<string, unknown>) =>
    hub<{ client: HubClient }>(`/clients/${id}`, 'PATCH', input),
  // A client with invoices cannot be removed: the hub keeps the history and
  // offers the kill-switch instead (the API answers 409 with that reason).
  deleteClient: (id: string) => hubEmpty(`/clients/${id}`, 'DELETE'),
  setStatus: (id: string, status: 'active' | 'suspended') =>
    hub<{ client: HubClient }>(`/clients/${id}/status`, 'POST', { status }),
  provision: (id: string) =>
    hub<{ provisioned: string; site_id: string; client: HubClient }>(
      `/clients/${id}/provision`,
      'POST',
      {},
    ),
  link: (id: string) =>
    hub<{ linked: boolean; client: HubClient }>(`/clients/${id}/link`, 'POST', {}),
  revealLicense: (id: string) =>
    hub<{ license_key: string }>(`/clients/${id}/license`),
  rotateLicense: (id: string) =>
    hub<{ client: HubClient; license_key: string }>(
      `/clients/${id}/license`,
      'POST',
      {},
    ),
  sso: (id: string) =>
    hub<{ url: string; expires_in: number; expires_at: number; domain: string }>(
      '/generate-sso',
      'POST',
      { client_id: id },
    ),
  invoices: () =>
    hub<{ invoices: HubInvoice[]; oblio_configured: boolean }>('/invoices'),
  runInvoices: (clientId?: string) =>
    hub<{
      issued: HubInvoice[];
      skipped: { client_id: string; reason: string }[];
      failed: { client_id: string; error: string }[];
      period: string;
    }>('/invoices/run', 'POST', clientId ? { client_id: clientId } : {}),
  markPaid: (id: string, documentNumber?: string) =>
    hub<{ invoice: HubInvoice; oblio: string }>(
      `/invoices/${id}/paid`,
      'POST',
      documentNumber ? { document_number: documentNumber } : {},
    ),
  alerts: () => hub<{ alerts: HubAlert[] }>('/alerts'),
  activity: () => hub<{ activity: HubActivity[] }>('/activity'),
  clientActivity: (id: string) =>
    hub<{ activity: HubActivity[] }>(`/clients/${id}/activity`),
  resolveAlert: (id: string, resolved = true) =>
    hub<{ alert: HubAlert }>(`/alerts/${id}/resolve`, 'POST', { resolved }),
};
