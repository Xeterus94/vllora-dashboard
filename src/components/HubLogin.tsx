import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, LoaderCircle, Sparkles } from 'lucide-react';
import { hubApi, HubError } from '../lib/hub-api';
import { Button, Dot, fieldClass } from '../waas/ui';

// A failed Google round trip comes back as a short code, never as a sentence in
// the URL, so the reason cannot be spoofed by crafting a link.
const oauthErrors: Record<string, { title: string; detail: string }> = {
  cancelled: {
    title: 'Autorizarea a fost anulată',
    detail: 'Ai închis fereastra Google înainte de a aproba accesul. Poți reîncerca oricând.',
  },
  invalid_state: {
    title: 'Sesiunea de autorizare a expirat',
    detail: 'Linkul de login este valabil 10 minute și o singură dată. Încearcă din nou.',
  },
  provider_failed: {
    title: 'Google nu a confirmat autentificarea',
    detail: 'Nu am putut verifica răspunsul Google. Reîncearcă, iar dacă persistă folosește emailul și parola.',
  },
  email_missing: {
    title: 'Contul Google nu are o adresă verificată',
    detail: 'Hub-ul are nevoie de o adresă de email confirmată de Google pentru a-ți recunoaște accesul.',
  },
  email_not_allowed: {
    title: 'Contul Google nu are acces la acest hub',
    detail:
      'Doar adresele aprobate (ADMIN_EMAIL și VLLORA_ALLOWED_EMAILS) pot intra. Folosește contul agenției sau cere să fie adăugat.',
  },
};

const GoogleMark = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0">
    <path
      fill="#4285F4"
      d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.4a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.6-5.2 3.6-9.1z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3c-1 .7-2.4 1.2-4 1.2a7 7 0 0 1-6.6-4.8H1.4v3.1A12 12 0 0 0 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.4 14.5a7.2 7.2 0 0 1 0-4.6V6.8H1.4a12 12 0 0 0 0 10.8l4-3.1z"
    />
    <path
      fill="#EA4335"
      d="M12 4.8c1.8 0 3.4.6 4.6 1.8l3.5-3.5A12 12 0 0 0 1.4 6.8l4 3.1A7 7 0 0 1 12 4.8z"
    />
  </svg>
);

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
    [error, setError] = useState(''),
    // The reason Google sent us back is a code in the URL; it is translated once,
    // into a blocking banner, and then removed from the address bar.
    [oauth] = useState(() =>
      oauthErrors[new URLSearchParams(window.location.search).get('oauth_error') ?? ''],
    ),
    [googleReady, setGoogleReady] = useState(false);

  useEffect(() => {
    // Keep the code out of the address bar (and out of a shared screenshot), but
    // do not add a query string of our own: /hub/ is the clean entry point.
    if (new URLSearchParams(window.location.search).has('oauth_error'))
      history.replaceState(null, '', location.pathname);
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
    <main className="waas-scroll grid min-h-screen place-items-center bg-canvas px-4 py-10">
      <div className="w-full max-w-[420px] space-y-5">
        <header className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-lg bg-accent text-[#1a1a1a]">
            <Sparkles size={18} />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-tight text-white">Vllora Studio</p>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#666666]">
              WaaS OS · Master Control Plane
            </p>
          </div>
        </header>

        <section className="waas-card space-y-5 p-6">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold tracking-tight text-white">Bine ai revenit</h1>
            <p className="text-[13px] text-[#8b8b8b]">
              Consola agenției: tenanți WaaS, licențe, facturare Oblio și alerte tehnice.
            </p>
          </div>

          {unconfigured && (
            <p
              role="alert"
              className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[13px] text-warn"
            >
              {unconfigured}
            </p>
          )}

          {oauth && (
            <div
              role="alert"
              className="flex gap-2.5 rounded-lg border border-bad/30 bg-bad/10 p-3 text-bad"
            >
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <div className="space-y-1 text-[12px]">
                <p className="font-semibold">{oauth.title}</p>
                <p className="text-bad/85">{oauth.detail}</p>
              </div>
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-bad/30 bg-bad/10 px-3 py-2 text-[13px] font-medium text-bad"
            >
              {error}
            </p>
          )}

          {!unconfigured && (
            <>
              {googleReady && (
                <div className="space-y-4" data-testid="hub-social">
                  <a
                    href="/api/oauth/start/google"
                    className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-line-soft bg-raised px-4 py-2.5 text-[13px] font-semibold text-white no-underline transition-colors duration-200 hover:border-[#4a4a4a] hover:bg-[#2f2f2f]"
                  >
                    <GoogleMark /> Continuă cu Google
                  </a>
                  <div className="flex items-center gap-3 text-[10px] font-bold uppercase tracking-[0.1em] text-[#666666]">
                    <span className="h-px flex-1 bg-[#2a2a2a]" /> sau cu parolă
                    <span className="h-px flex-1 bg-[#2a2a2a]" />
                  </div>
                </div>
              )}

              <form onSubmit={submit} className="space-y-3.5">
                <label className="block space-y-1.5">
                  <span className="waas-label block">Email</span>
                  <input
                    name="email"
                    type="email"
                    autoComplete="username"
                    maxLength={254}
                    required
                    placeholder="office@agentie.ro"
                    className={fieldClass}
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="waas-label block">Parolă</span>
                  <input
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    maxLength={256}
                    required
                    className={fieldClass}
                  />
                </label>
                <Button tone="primary" type="submit" disabled={busy} className="w-full py-2.5">
                  {busy && <LoaderCircle size={14} className="animate-spin" />}
                  {busy ? 'Se verifică…' : 'Intră în hub'}
                </Button>
              </form>
            </>
          )}
        </section>

        <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-[#666666]">
          <Dot tone="ok" /> Acces limitat la adresele aprobate ale agenției · Cloudflare
          Workers · D1 · R2
        </p>
      </div>
    </main>
  );
}
