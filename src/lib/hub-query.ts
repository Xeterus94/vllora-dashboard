import { QueryCache, QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { hubApi, HubError } from './hub-api';

// The agency hub reads the same four resources on every screen (KPIs, clients,
// invoices, alerts), so they live in one cache with one invalidation point. A
// mutation refreshes all of them: issuing an invoice changes the KPI, the list
// and the client's state at once, and a stale card would lie about money.
export const hubKeys = {
  overview: ['hub', 'overview'] as const,
  clients: ['hub', 'tenants'] as const,
  invoices: ['hub', 'invoices'] as const,
  alerts: ['hub', 'alerts'] as const,
  activity: ['hub', 'activity'] as const,
};

const STALE_MS = 30 * 1000;

// Set once the operator logged out on purpose: queries still in flight then get
// a 401, and that is not an expired session, so it must not reload the page.
let signedOut = false;
export const noteSignedOut = () => {
  signedOut = true;
};

export const createHubQueryClient = (onUnauthorized: () => void) => {
  const client = new QueryClient({
    queryCache: new QueryCache({
      // A session that ended is handled once, here, instead of in every screen.
      onError: (error) => {
        if (signedOut) return;
        if (error instanceof HubError && error.status === 401) onUnauthorized();
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: STALE_MS,
        refetchOnWindowFocus: false,
        retry: (count, error) =>
          // A 401 is a session that ended, not a flaky request.
          !(error instanceof HubError && [401, 403, 503].includes(error.status)) &&
          count < 2,
      },
      mutations: { retry: 0 },
    },
  });
  return client;
};

export const useOverview = () =>
  useQuery({
    queryKey: hubKeys.overview,
    queryFn: () => hubApi.overview(),
    // Money on the dashboard must not be minutes old.
    staleTime: 10 * 1000,
  });

export const useClients = () =>
  useQuery({ queryKey: hubKeys.clients, queryFn: () => hubApi.tenants() });

export const useInvoices = () =>
  useQuery({ queryKey: hubKeys.invoices, queryFn: () => hubApi.invoices() });

export const useAlerts = () =>
  useQuery({ queryKey: hubKeys.alerts, queryFn: () => hubApi.alerts() });

// The trail is read-only history: it changes only when the operator acts, so it
// is refreshed with the rest of the hub instead of polling.
export const useActivity = () =>
  useQuery({ queryKey: hubKeys.activity, queryFn: () => hubApi.activity() });

export const useRefreshHub = () => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['hub'] });
};
