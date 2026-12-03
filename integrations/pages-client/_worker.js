// Optional adapter for a client's separate Cloudflare Pages deployment.
// The site delegates only what the platform still serves to it: the client API,
// tracking collection and the media bucket. The old /admin app is gone, so the
// site keeps its own pages and calls the API from its own integration.
const delegated = (pathname) =>
  pathname.startsWith('/api/') ||
  pathname === '/track.js' ||
  pathname.startsWith('/media/');
// The hub's SSO link is redeemed on the tenant host, so the adapter must let it
// through: /api/sso is matched by the /api/* prefix above.
export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!delegated(pathname)) {
      return env.ASSETS.fetch(request);
    }
    if (!env.VLLORA_PORTAL) {
      return new Response('Portalul client nu este configurat.', {
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
      });
    }
    // Keep the original hostname, method, path, headers and body. The portal
    // Worker's existing hostname and session checks still apply.
    return env.VLLORA_PORTAL.fetch(request);
  },
};
