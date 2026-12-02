import { useState, type FormEvent } from 'react';
import { LockKeyhole } from 'lucide-react';
import { hubApi, HubError } from '../lib/hub-api';
import { Alert, Field, VlloraLogo } from './PortalUI';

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
    [error, setError] = useState('');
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
      </div>
    </main>
  );
}
