import { useCallback, useEffect, useState } from 'react';
import { AuthScreens } from './components/AuthScreens';
import { MasterDashboard } from './components/MasterDashboard';
import { Alert } from './components/PortalUI';
import { brandStyle, readPortalBrand } from './lib/brand';
import { ApiError, message, request, type Identity } from './lib/api';

// This bundle is the staff console (/portal-admin/ and the platform host).
// The client-facing /admin portal is gone: a tenant domain no longer serves
// this app at all, so there is no tenant brand to read and no client branch
// below. Client accounts use the API with their own integration.
const portalBrand = readPortalBrand();
export default function App() {
  const [identity, setIdentity] = useState<Identity | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    request<Identity>('/auth/me')
      .then(
        (v) => {
          if (active) setIdentity(v);
        },
        (e) => {
          if (active && (!(e instanceof ApiError) || e.status !== 401))
            setError(message(e));
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  const signedOut = useCallback(() => setIdentity(null), []);
  if (loading)
    return (
      <main
        className={`auth-shell ${portalBrand?.scheme === 'dark' ? 'dark-portal' : ''}`}
        style={brandStyle(portalBrand)}
      >
        <p role="status">Se încarcă consola…</p>
      </main>
    );
  if (error)
    return (
      <main
        className={`auth-shell ${portalBrand?.scheme === 'dark' ? 'dark-portal' : ''}`}
        style={brandStyle(portalBrand)}
      >
        <div className="auth-card">
          <Alert>{error}</Alert>
          <button
            className="button primary"
            onClick={() => {
              setLoading(true);
              setError('');
              setAttempt((v) => v + 1);
            }}
          >
            Reîncearcă
          </button>
        </div>
      </main>
    );
  if (!identity || identity.must_change_password)
    return (
      <AuthScreens
        identity={identity}
        portalBrand={portalBrand}
        resetToken=""
        onLogin={(v) => setIdentity(v)}
        onLogout={signedOut}
        onDismissReset={() => undefined}
      />
    );
  return identity.user.role === 'super_admin' ? (
    <MasterDashboard
      user={identity.user}
      onLogout={signedOut}
      // The hub hands over the tenant it wants to edit (?editSite=site_…), so
      // “Deschide Editorul Vizual (CMS)” lands in the editor, not the list.
      requestedSite={new URLSearchParams(location.search).get('editSite') ?? ''}
      startInContent={new URLSearchParams(location.search).get('view') !== 'sites'}
    />
  ) : null;
}
