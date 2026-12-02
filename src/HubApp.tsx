import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import './waas/hub.css';
import { HubDashboard } from './waas/HubDashboard';
import { HubLogin } from './components/HubLogin';
import { hubApi, HubError, type HubSession } from './lib/hub-api';

// /hub is a page of its own, not a tab of the master dashboard: the agency
// console has its own session (KV), its own credentials and its own cookie
// scope, so it must not depend on the portal's D1 user table.
export default function HubApp() {
  const [session, setSession] = useState<HubSession | null>(null),
    // A deploy can run before the SESSIONS namespace exists (see wrangler.jsonc),
    // so the shell reports that state instead of offering a login that cannot work.
    [unconfigured, setUnconfigured] = useState(''),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    document.title = 'Vllora Studio · Master Agency Hub';
    hubApi
      .me()
      .then((value) => setSession(value.session))
      .catch((error) => {
        // 401 simply means "not logged in yet"; 503 means the hub is not wired yet.
        if (error instanceof HubError && error.status === 503)
          setUnconfigured(error.message);
        else if (!(error instanceof HubError) || error.status !== 401)
          console.error(error);
      })
      .finally(() => setLoading(false));
  }, []);
  if (loading)
    return (
      <main className="grid min-h-screen place-items-center bg-canvas">
        <p role="status" className="flex items-center gap-2 text-sm text-[#9ca3af]">
          <LoaderCircle size={16} className="animate-spin text-accent" /> Se încarcă hub-ul…
        </p>
      </main>
    );
  return session ? (
    <HubDashboard session={session} onLogout={() => setSession(null)} />
  ) : (
    <HubLogin
      onLogin={() => window.location.reload()}
      unconfigured={unconfigured}
    />
  );
}
