import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, LoaderCircle, LockKeyhole } from 'lucide-react';
import { hubApi, HubError } from '../lib/hub-api';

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
  <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 shrink-0">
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
    <main className="grid min-h-screen place-items-center bg-[#f8f6fa] px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <header className="flex items-center gap-3">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#6b1c2e] text-[#f6e6bc] shadow-lg shadow-[#4f1220]/25">
            <LockKeyhole size={22} />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#6b1c2e]/70">
              Vllora Studio
            </p>
            <p className="text-lg font-semibold text-slate-900">Master Agency Hub</p>
          </div>
        </header>

        <section className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-900/5 sm:p-8">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Bine ai revenit
            </h1>
            <p className="text-sm text-slate-500">
              Consola agenției: clienți, licențe, facturare și alerte tehnice.
            </p>
          </div>

          {unconfigured && (
            <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
              {unconfigured}
            </p>
          )}

          {oauth && (
            <div
              role="alert"
              className="flex gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-900"
            >
              <AlertCircle size={18} className="mt-0.5 shrink-0" />
              <div className="space-y-1 text-sm">
                <p className="font-semibold">{oauth.title}</p>
                <p className="text-rose-800/90">{oauth.detail}</p>
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-900">
              {error}
            </p>
          )}

          {!unconfigured && (
            <>
              {googleReady && (
                <div className="space-y-4" data-testid="hub-social">
                  <a
                    href="/api/oauth/start/google"
                    className="flex w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 no-underline transition hover:bg-slate-50"
                  >
                    <GoogleMark /> Continuă cu Google
                  </a>
                  <div className="flex items-center gap-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <span className="h-px flex-1 bg-slate-200" /> sau cu parolă
                    <span className="h-px flex-1 bg-slate-200" />
                  </div>
                </div>
              )}

              <form onSubmit={submit} className="space-y-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Email
                  </span>
                  <input
                    name="email"
                    type="email"
                    autoComplete="username"
                    maxLength={254}
                    required
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#6b1c2e] focus:ring-2 focus:ring-[#6b1c2e]/15"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Parolă
                  </span>
                  <input
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    maxLength={256}
                    required
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#6b1c2e] focus:ring-2 focus:ring-[#6b1c2e]/15"
                  />
                </label>
                <button
                  disabled={busy}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#6b1c2e] px-4 py-3 text-sm font-semibold text-[#f6e6bc] transition hover:bg-[#57172a] disabled:opacity-60"
                >
                  {busy && <LoaderCircle size={16} className="animate-spin" />}
                  {busy ? 'Se verifică…' : 'Intră în hub'}
                </button>
              </form>
            </>
          )}
        </section>

        <p className="text-center text-xs text-slate-500">
          Accesul este limitat la adresele aprobate ale agenției.
        </p>
      </div>
    </main>
  );
}
