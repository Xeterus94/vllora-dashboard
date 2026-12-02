import type {
  HubAlert,
  HubClient,
  HubInvoice,
  HubOverview,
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
  // Which social buttons the login screen may show; a provider without its
  // variables on the server is simply not offered. This one is mounted outside
  // /api/hub (it must answer before there is a session), so it is not `hub()`.
  oauthProviders: async () => {
    const response = await fetch('/api/oauth/providers', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!response.ok) throw new HubError(response.status, 'Furnizori indisponibili.');
    return (await response.json()) as {
      configured: boolean;
      providers: Record<string, boolean>;
    };
  },
  logout: () => hubEmpty('/auth/logout', 'POST'),
  overview: () => hub<HubOverview>('/overview'),
  clients: () =>
    hub<{ clients: HubClient[]; ping_window_ms: number }>('/clients'),
  createClient: (input: Record<string, unknown>) =>
    hub<{ client: HubClient; license_key: string }>('/clients', 'POST', input),
  updateClient: (id: string, input: Record<string, unknown>) =>
    hub<{ client: HubClient }>(`/clients/${id}`, 'PATCH', input),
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
  resolveAlert: (id: string, resolved = true) =>
    hub<{ alert: HubAlert }>(`/alerts/${id}/resolve`, 'POST', { resolved }),
};
