// Staff use the portal-management interface on the Worker, not the portfolio
// UI on Pages. Keep recovery emails and the shell at the same path.
export const PORTAL_ADMIN_PATH = '/portal-admin/';

// The paths a client site still delegates to this Worker: the API its own
// integration calls, tracking collection and the media bucket. /admin is gone.
export const TENANT_WORKER_PATHS = [
  '/api/*',
  '/track.js',
  '/media/*',
] as const;
