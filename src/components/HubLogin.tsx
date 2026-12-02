import { useEffect, useState, type FormEvent } from 'react';
import { LockKeyhole } from 'lucide-react';
import { hubApi, HubError } from '../lib/hub-api';
import { Alert, Field, VlloraLogo } from './PortalUI';

// A failed Google round trip comes back as a short code, never as a sentence in
// the URL, so the reason cannot be spoofed by crafting a link.
const oauthErrors: Record<string, string> = {
  cancelled: 'Autorizarea a fost anulată.',
  invalid_state: 'Sesiunea de autorizare a expirat. Încearcă din nou.',
  provider_failed: 'Google nu a confirmat autentificarea. Încearcă din nou.',
  email_missing: 'Google nu a trimis o adresă de email verificată.',
  email_not_allowed: 'Contul ales nu are acces la acest hub.',
};

// The agency login is deliberately separate from the portal login: it takes an
// email, not a username, and it never offers "forgot password" — there is one
// operator and their credentials live in the environment, not in the database.
export function HubLogin({
  onLogin,
  unconfigured = '',
}: {
  onLogin: () => void;
  // Set when the API says the hub has no credentials/KV yet: the form is then
  // useless, so it is replaced by the note about what is missing.
  unconfigured?: string;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(
      // A failed social login arrives back here with a code, not a sentence.
      () => oauthErrors[new URLSearchParams(window.location.search).get('oauth_error') ?? ''] ?? '',
    ),
    // The button only exists when the server has the Google variables; without
    // the endpoint the password form still works, so a failure hides it.
    [googleReady, setGoogleReady] = useState(false);
  useEffect(() => {
    hubApi
      .oauthProviders()
      .then((value) => setGoogleReady(Boolean(value.providers.google)))
      .catch(() => setGoogleReady(false));
  }, []);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    void hubApi
      .login(
        String(fields.get('email') ?? ''),
        String(fields.get('password') ?? ''),
      )
      .then(onLogin)
      .catch((e) => {
        setError(
          e instanceof HubError
            ? e.message
            : 'Autentificarea nu a putut fi finalizată.',
        );
      })
      .finally(() => setBusy(false));
  };
  return (
    <main className="auth-shell">
      <div className="auth-card">
        <div className="brand-lockup">
          <VlloraLogo />
          <div>
            <span className="eyebrow">Vllora Studio</span>
            <p>Master Agency Hub</p>
          </div>
        </div>
        <div className="auth-intro">
          <span className="auth-icon">
            <LockKeyhole size={21} />
          </span>
          <h1>Bine ai revenit</h1>
          <p className="muted">
            Consola agenției: clienți, licențe, facturare și alerte tehnice.
          </p>
        </div>
        {error && <Alert>{error}</Alert>}
        {unconfigured ? (
          <Alert>{unconfigured}</Alert>
        ) : (
          <form onSubmit={submit} className="stack">
            <Field label="Email">
              <input
                name="email"
                type="email"
                autoComplete="username"
                maxLength={254}
                required
              />
            </Field>
            <Field label="Parolă">
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                maxLength={256}
                required
              />
            </Field>
            <button className="button primary" disabled={busy}>
              {busy ? 'Se verifică…' : 'Intră în hub'}
            </button>
          </form>
        )}
        {googleReady && !unconfigured && (
          <div className="stack" data-testid="hub-social">
            <p className="muted">sau intră cu un cont Google aprobat</p>
            <a className="button secondary" href="/api/oauth/start/google">
              Continuă cu Google
            </a>
          </div>
        )}
      </div>
    </main>
  );
}
