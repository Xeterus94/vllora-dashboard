# Vllora Studio — Backoffice și portal client

Un singur Worker, `vllora-dashboard`, publică din acest repository panoul master și aplicația React pentru portaluri. Sesiunea de staff este comună celor două interfețe de pe domeniul master; sesiunile clienților sunt separate, pe hostname-ul lor.

| Interfață | Adresă | Rol |
| --- | --- | --- |
| **Panoul master complet** | [vllora-dashboard.ionstefan0904.workers.dev](https://vllora-dashboard.ionstefan0904.workers.dev/) | Designul original, cu portofoliu, MRR, abonamente, CMS, setările studioului și modul demo. |
| **Portal client** | `https://domeniul-clientului.ro/admin` | Interfața React simplificată. Clientul își schimbă parola temporară la prima autentificare și vede numai propriul site. |
| **Administrare portaluri client** | [vllora-dashboard…workers.dev/portal-admin/](https://vllora-dashboard.ionstefan0904.workers.dev/portal-admin/) | Operațiuni de staff pentru portaluri: înregistrarea site-ului, accesul clientului, branding, media, metrici și jurnal. |

Panoul master nu redirecționează spre vechiul proiect Pages și nu apelează Worker-ul `dashboard-master`. Site-urile din portofoliu și portalurile folosesc aceleași înregistrări din D1 (`vllora_backoffice`).

- **Worker + D1:** sesiuni în cookie `HttpOnly`, limitare persistentă, resetare cu link prin Resend și autorizare pe hostname și site. Portalul nu folosește ID-ul trimis de browser pentru a alege site-ul.
- **Parole:** PBKDF2-SHA256 cu 210.000 de iterații, calculat într-un Durable Object privat și fără stare. Hash-urile deja salvate în D1 rămân compatibile.
- **R2 + KV:** biblioteca fiecărui site, logo/favicon și branding detectat automat (opțional cache în KV); imaginile din UI sunt optimizate înainte de transfer. Metadatele și fișierele sunt separate.
- **Analytics Engine + D1:** trafic prin `track.js`, istoric pe zile și fallback la rollup. Metricile de business folosesc un dataset separat și un registru D1 pentru deduplicare și valori financiare exacte.
- **Surse:** `master/` pentru panoul complet și `src/` pentru interfața React; `worker/` pentru API și migrații.

## Dezvoltare locală

Necesită **Node.js 22.12+**. Nu sunt necesare conturi Cloudflare sau Resend pentru testele locale.

```sh
npm ci
cp .dev.vars.example .dev.vars
# Generează și înlocuiește BOOTSTRAP_TOKEN și TRACK_SALT cu valori aleatorii locale.
npm run db:local
npm run build
npm run dev                       # http://localhost:8787
```

`npm run dev` servește panoul complet la `http://localhost:8787/` și administrarea portalurilor la `/portal-admin/`. Rulează `npm run build` din nou după modificarea interfețelor (`npm run build:master` e suficient dacă ai schimbat numai `master/`). `npm run dev:ui` oferă și un proxy Vite pe portul 3000, dar folosește aceleași builduri pentru rutele Worker-ului. Pentru portalul local, configurează `127.0.0.1 siteclient.com` în fișierul hosts, creează site-ul `siteclient.com` în master, apoi intră la `http://siteclient.com:8787/admin`.

Inițializează masterul o singură dată prin `POST /api/bootstrap` (vezi mai jos, folosind URL-ul local și tokenul din `.dev.vars`). Nu există parole demo în runtime.

```sh
npm run typecheck             # TypeScript UI + Worker
npm test                      # D1/R2 local, Resend/Cloudflare API simulate, autorizare și rollup cron
npm run test:ui               # Chromium: desktop/mobil, fluxuri de acces, reset și WebP
```

Testele pornesc un Workerd izolat cu baze efemere; nu porni aplicația separat. Pe Linux testul UI folosește un Chromium inclus prin npm (are nevoie de librăriile de sistem Chromium/NSS); în CI se instalează dependențele cu `npx playwright install-deps chromium`. Poți folosi `CHROMIUM_EXECUTABLE` pentru alt executabil sau `npx playwright install chromium` pe macOS/Windows.

## Build și publicare din GitHub

- În Cloudflare → **Workers & Pages → vllora-dashboard → Settings → Builds**, conectează acest repository, ramura de producție `main`, directorul rădăcină `/`. Comanda de build: `npm run build`. Comanda de deploy: `npx wrangler deploy`. Aplică migrațiile înainte de primul deploy al acestei versiuni, conform pasului 3. Dacă alegi să rulezi migrațiile în pipeline, tokenul de build trebuie să aibă acces D1 Edit, iar comanda de deploy devine `npm run db:init && npx wrangler deploy`.
- `npm run build` pregătește React în `dist-portal/` și adaugă masterul în `dist-portal/master/`. CSS, Chart.js și fonturile sunt livrate local de Worker. Nu configura niciun proiect Pages pentru panoul master și nu publica manual fișierele generate.
- `APP_ORIGIN` și `MASTER_API_BASE` rămân pe originea reală a Worker-ului. Poți configura un domeniu propriu pentru Worker în loc de `workers.dev`; adresa veche `pages.dev` nu este noua adresă master.

### Trecerea de la panoul încărcat manual

1. Dacă există date în instalarea veche, exportă/realizează backup înainte să schimbi ceva. Migrarea `0007_portfolio.sql` extinde **doar** D1-ul `vllora_backoffice`: păstrează site-urile, utilizatorii și datele existente aici. Nu copiază date, parole, imagini sau istoricul din vechiul Worker.
2. Completează abonamentele și conținutul pe **site-urile existente** din noul portofoliu, potrivind după domeniu. Adaugă doar domeniile lipsă. Valorile facturării sunt în USD, stocate în cenți; pentru site-urile fără abonament completat, nu se presupune un tarif. MRR istoric se estimează din tarifele curente și datele de creare/suspendare disponibile; nu este un registru de facturi. Setările din „Studio settings” rămân locale în browser, ca în interfața originală.
3. Dacă un site public citește din vechiul CMS, actualizează proiectul acelui site să citească `GET https://vllora-dashboard.ionstefan0904.workers.dev/api/content?site=domeniu-client.ro`. Răspunsul pentru un site activ este `{ businessName, domain, content }`; câmpurile din tabul CMS sunt publice, dar datele de facturare și acces nu sunt. Integrarea clientului trebuie să redea textele ca text, nu ca HTML. Verifică și URL-urile imaginilor, precum și tracking-ul. Fără surse de monitorizare/cereri de conținut, acele secțiuni nu afișează valori simulate în modul autentificat.
4. Verifică loginul master, portalurile și site-urile publice înainte de retragerea resurselor vechi. Folosește „Suspendat” pentru a opri accesul temporar. Ștergerea confirmată din portofoliu elimină site-ul și datele asociate din noul backoffice, inclusiv accesul la portal și media. Nu șterge vechile resurse cât timp mai sunt consumatori sau date neverificate.

## Publicare pe Cloudflare

1. Autentifică Wrangler (`npx wrangler login`) sau configurează un token de deploy în mediul CI. Creează resursele în contul care va găzdui Worker-ul:

   ```sh
   npx wrangler d1 create vllora_backoffice
   npx wrangler r2 bucket create vllora-media
   npx wrangler kv namespace create SESSIONS      # hub-ul agenției (sesiuni)
   npx wrangler kv namespace create BRAND_CACHE   # opțional
   ```

2. În `wrangler.jsonc` completează `database_id`. Pentru hub, deblochează linia `kv_namespaces` cu `id`-ul primit de la `kv namespace create SESSIONS`: Wrangler refuză la deploy un `id` placeholder (`KV namespace 'REPLACE_WITH_KV_NAMESPACE_ID' is not valid`), deci cât timp namespace-ul nu există binding-ul rămâne comentat, iar `/hub` răspunde că nu este configurat — restul portalului funcționează normal. Dacă folosești KV, adaugă `"kv_namespaces": [{"binding":"BRAND_CACHE","id":"ID_UL_TĂU"}]`. Setează `APP_ORIGIN` și `MASTER_API_BASE` la originea HTTPS reală a platformei și configurează domeniul personalizat în Cloudflare (sau adaugă `routes: [{ pattern: "portal.domeniu.ro", custom_domain: true }]` în configurație). Lasă `assets.run_worker_first: true`: fără el, hostname-ul poate să nu fie verificat înainte de servirea shell-ului.
3. Aplică `npm run db:init` **înainte de deploy**, după backup pentru o bază existentă. Migrațiile numerotate din `worker/migrations/` se aplică în ordine (cele mai recente sunt `0008_user_permissions.sql` (drepturile pe cont), `0009_site_type.sql` (tipul site-ului), `0010_agency_hub.sql` (clienți, facturi și alerte pentru agenție) și `0011_presentation_projects.sql` (tipul de proiect `prezentare`)); `worker/schema.sql` este echivalentul pentru o **bază goală**. Pentru o instalare externă care are deja tabele dar nu are istoricul Wrangler, compară schema și aplică doar migrările lipsă (nu rula schema completă peste datele existente).
4. Configurează secretele cu `npx wrangler secret put NUME` (niciun secret nu se pune în Git):

   | Secret | Utilizare |
   | --- | --- |
   | `BOOTSTRAP_TOKEN` | Temporar, aleatoriu, minim 16 caractere, numai pentru crearea masterului |
   | `TRACK_SALT` | Sare aleatorie pentru hashul zilnic al vizitatorului; recomandat `openssl rand -hex 32` |
   | `CF_ACCOUNT_ID` + `CF_AE_API_TOKEN` | Analytics Engine SQL; token cu **Account → Analytics → Read** pentru contul respectiv |
   | `CF_API_TOKEN` | Opțional: automatizare rute și citirea certificatului SSL — **Zone:Read** (+ **Workers Routes:Edit** doar dacă vrei crearea automată a rutei) strict pe zonele administrate |
   | `RESEND_API_KEY` + `EMAIL_FROM` | Recuperare parolă; domeniu expeditor verificat în Resend cu înregistrările DNS cerute |
   | `ADMIN_EMAIL` + `ADMIN_PASSWORD` | Operatorul hub-ului (`/hub`), nu un cont din D1. `ADMIN_EMAIL` este și prima adresă aprobată pentru login cu Google |
   | `VLLORA_MASTER_SECRET` | Minim 32 de caractere; semnează linkurile SSO de 60 de secunde și criptează licențele din D1 (AES-GCM) |
   | `VLLORA_OBLIO_EMAIL` + `VLLORA_OBLIO_SECRET` + `VLLORA_OBLIO_CIF` | Contul Oblio al agenției pentru facturile de mentenanță; opțional `VLLORA_OBLIO_SERIES` (implicit `FCT`) |
   | `VLLORA_RESEND_KEY` + `VLLORA_SENDER_EMAIL` | Trimiterea facturilor către clienți (cheie Resend separată de cea a portalului, dacă vrei alt expeditor) |
   | `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` | Login cu Google în hub; fără ele butonul nu apare și `/api/oauth/start/google` răspunde `503`. Redirect URI: `https://{platformă}/api/oauth/callback` |
   | `VLLORA_ALLOWED_EMAILS` | Opțional: alte adrese aprobate pentru login-ul cu Google, separate prin virgulă; `ADMIN_EMAIL` e mereu aprobată |

5. Rulează `npm run deploy`. Wrangler creează automat binding-ul `PASSWORD_KDF` la deploy prin migrația Durable Objects din `wrangler.jsonc`; nu este nevoie să creezi o resursă manual sau să modifici schema D1 pentru acest binding. Creează apoi contul pentru administrarea portalurilor, dacă nu există deja, și elimină `BOOTSTRAP_TOKEN`:

   ```sh
   curl -X POST https://vllora-dashboard.ionstefan0904.workers.dev/api/bootstrap \
     -H "x-bootstrap-token: $BOOTSTRAP_TOKEN" -H 'Content-Type: application/json' \
     -d '{"username":"adminvllora","name":"Ion Stefan","password":"ÎNLOCUIEȘTE_CU_PAROLA_TA_4!"}'
   npx wrangler secret delete BOOTSTRAP_TOKEN
   ```

   Setează și verifică adresa master din **Email recuperare**; clientului îi configurezi adresa din **Acces client**. Trimite un link de test în fiecare caz. În producție furnizorul este întotdeauna Resend, chiar dacă este setat un URL mock de dezvoltare. Fără o adresă salvată, recuperarea automată nu este disponibilă pentru acel cont.
6. Pentru client: domeniul trebuie să fie într-o zonă Cloudflare cu DNS proxied. Worker-ul încearcă să configureze `domeniu-client.ro/admin*`; în editor → **Acces client** poți reîncerca. Dacă zona nu e accesibilă tokenului, adaugă ruta manual, cu scriptul `vllora-dashboard`. Verifică să nu existe un alt admin la acel prefix. Hostname-ul suplimentar (`portal_host`) necesită DNS, certificat și rutare separată; hostname-urile sunt potrivite exact. Domeniul principal rămâne identitatea site-ului; pentru alt domeniu folosește un alias de portal sau creează un site nou.

### `/admin` pe site-uri de client găzduite în Pages

Ghid pas cu pas, cu prompt gata de copiat pentru agentul care lucrează pe site-ul clientului: [docs/prompt-admin.md](docs/prompt-admin.md).

Pentru un hostname partajat `*.pages.dev` (de exemplu `frizeriata.pages.dev`) nu poți crea o rută de zonă Workers `/admin*` pe acel hostname. Ai două opțiuni:

- Folosește un domeniu propriu cu DNS proxied și configurează ruta `/admin*` pentru `vllora-dashboard`, conform pașilor de mai sus.
- Dacă proiectul Pages al clientului este în același cont cu `vllora-dashboard`, înregistrează hostname-ul exact în **Administrare portaluri client → Adaugă site**, apoi adaugă un **Service Binding** numit `VLLORA_PORTAL`, cu destinația `vllora-dashboard`, în setările **Production** ale proiectului Pages al clientului. Copiază fișierele din `integrations/pages-client/` în rădăcina **outputului de build al acelui client** și redeployează proiectul client. `_routes.json` trimite doar `/admin` și `/admin/*` către adaptor; `_worker.js` păstrează URL-ul original, iar portalul verifică hostname-ul și sesiunea. Dacă proiectul are deja `_worker.js`, Functions sau `_routes.json`, integrează ramura `/admin` în configurația existentă; nu suprascrie rutele aplicației clientului.

Adaptorul este opțional și **nu se instalează pe proiectul Pages al masterului**. După configurare, testează atât pagina publică a clientului, cât și `/admin`. Activarea în contul de producție se face separat, în proiectul fiecărui client.

### Administrare site în panoul master

Editorul de client (master) și pagina de detaliu din **Administrare portaluri client** au aceeași secțiune „Administrare site / Site administration”:

- **Modul de mentenanță** folosește suspendarea existentă (`PATCH /api/admin/sites/:id` cu `status`). Site-ul public, `/admin` și `GET /api/content` nu mai răspund până la reactivare; nu există încă o pagină „back soon” personalizată.
- **Publică modificările în așteptare** nu are o coadă: conținutul se publică direct din editor, iar acțiunea deschide editorul. Nu se afișează un număr inventat de modificări.
- **Certificat SSL** este doar citit: `GET /api/admin/sites/:id/certificate` întoarce `state` (`active`/`expiring`/`expired`/`none`/`unmanaged`/`unconfigured`/`error`), `expires_on`, `days_left` și `pack_status` pentru domeniul portalului. Cere `CF_API_TOKEN` cu **Zone:Read**; fără el răspunde `unconfigured`. Cloudflare reînnoiește automat certificatele administrate, deci dashboardul nu forțează o reînnoire.
- **Cereri de conținut** rămâne marcat „Neconectat”: nu există încă un inbox de cereri în D1/Worker, deci nu se afișează valori simulate.

### Media și branding

- `MEDIA_PUBLIC_BASE` gol: fișierele sunt publice prin Worker, cu ETag și CSP `sandbox`. Dacă ai nevoie de livrare directă, configurează **R2 → Public access → Custom domain** pe un **domeniu dedicat imaginilor** și setează `MEDIA_PUBLIC_BASE=https://cdn.domeniu.ro`. URL-urile vechi ale Worker-ului rămân funcționale. Nu încărca documente private; cache-urile deja populate nu expiră instantaneu la ștergere.
- `/admin/` afișează **numele site-ului · Admin Dashboard**, logoul și paleta site-ului inclusiv înainte de autentificare și în ecranele de parolă. Shellul este specific hostname-ului și nu include notițe, date de cont sau tokenuri. Dacă nu există logo, afișează inițialele numelui site-ului.
- Sigla platformei este `public/assets/vllora-logo.svg`, folosită în panoul master și în administrarea portalurilor, și rămâne iconița implicită a tabului. În `/admin/`, **iconița din tab este logoul site-ului** — inclusiv înainte de autentificare, când vine din shell — apoi faviconul configurat separat, iar dacă niciunul nu există, un pătrat cu inițialele site-ului în culoarea lui primară (SVG inline, fără cerere suplimentară). Sigla platformei apare doar dacă site-ul nu are nici nume, nici culori. Logoul clientului (sau inițialele lui) rămâne distinct în antet, iar iconița este reaplicată la fiecare navigare în aplicație, nu doar la încărcarea paginii.
- La creare și **Configurare → Branding → Rescan**, Worker-ul caută mai întâi `/.well-known/vllora-brand.json`. Fără manifest, încearcă numele din metadatele HTML, logo din JSON-LD, o imagine marcată cu `data-brand-logo` / `class="site-logo"` sau o iconiță acceptată, și culori din HTML sau din variabile declarate în până la două foi CSS de pe hostname-ul site-ului. Logoul detectat este copiat în R2. Setările manuale se păstrează la rescan dacă nu alegi **Forțează rescan**.
- Pentru un branding exact atunci când site-ul nu îl declară detectabil, setează în master numele, culorile, tema și logoul din biblioteca media, sau adaugă pe site manifestul de mai jos (cu valorile reale și un URL către un logo existent), apoi folosește **Forțează rescan**. Nu este necesară o migrare D1 sau înlocuirea adaptorului Pages pentru afișarea brandingului.

  ```json
  {
    "name": "Numele site-ului",
    "logo": "/assets/logo.webp",
    "colors": { "primary": "#6b1c2e", "secondary": "#895c29", "accent": "#f6e6bc" },
    "scheme": "light"
  }
  ```
- Limite: 8 MiB/fișier, 200 MiB/site. SVG-urile cu funcționalități active nu sunt acceptate nici prin API; combinațiile de elemente/atribute suportate sunt în `worker/media.ts`. La încărcarea de pe dispozitiv, imaginile sunt redimensionate după destinație și comprimate în WebP static. Când browserul nu poate exporta WebP nativ, se încarcă un encoder WebAssembly local; dacă se poate decoda, dar nu se poate converti, nu se încarcă originalul. API-ul multipart respinge formatele de imagine diferite de WebP; documentele PDF rămân PDF. Importul server-side de la URL, brandingul detectat automat și fișierele existente păstrează formatul original.
- Pentru site-uri cu `logo_data` vechi, după migrațiile D1 apelează `POST /api/admin/maintenance/migrate-logos` cu sesiunea master. Este idempotent; rândurile neacceptate apar în `skipped` și nu sunt șterse.

### Tracking și metrici de business

Copiază din editor tagul clientului:

```html
<script async src="https://portal.domeniu.ro/track.js" data-vllora-site="TOKEN_PUBLIC_SITE"></script>
<a href="/meniu" data-vllora-event="menu_view">Vezi meniul</a>
<main data-vllora-view="product_view">...</main>
```

Scriptul nu setează cookie-uri de analytics și nu transmite cookie-uri la colector. Folosește `sessionStorage` pentru a aproxima sesiunile pe filă. Vizitatorii sunt deduplicați pe zi, nu pe întreaga perioadă; adresa IP nu este stocată în clar. Revizuiește cerințele de confidențialitate și consimțământ aplicabile site-ului înainte de activare. Analytics Engine poate eșantiona datele. Fără acces SQL, statisticile de trafic afișează ce există deja în rollup, nu rezultate live.

`shared/metrics.ts` definește profilurile, evenimentele și sursa browser/server. Profilul este doar un șablon; selectarea nu instalează integrări și nu recuperează retroactiv evenimente. Folosește `window.Vllora?.track('add_to_cart')` după reușita acțiunii; linkurile telefon/email/WhatsApp se detectează automat. Evenimentele browser sunt orientative, nu dovezi de tranzacții.

Pentru comenzi sau programări confirmate, generează cheia server o singură dată și păstreaz-o numai în backend. Raportează după confirmarea evenimentului de către integrarea ta, nu la încărcarea paginii de mulțumire:

```sh
curl -X POST https://portal.domeniu.ro/api/collect-event \
  -H "Authorization: Bearer $VLLORA_SERVER_KEY" -H 'Content-Type: application/json' \
  -d '{"site":"TOKEN_PUBLIC_SITE","event":"order_paid","event_id":"order-paid-001","amount_cents":12550,"currency":"RON"}'
```

`event_id` trebuie să rămână stabil la retry (8–100 caractere, fără date personale). `amount_cents` este un întreg în unități minore; moneda per site se blochează după prima comandă raportată. `order_paid` actualizează numărul și valoarea; nu trimite eveniment `revenue`. Identificatorii și sumele duplicate nu rescriu primul eveniment. Nu trimite date de contact în payload, URL-uri sau ID-uri de eveniment. Nu există conectori automați pentru procesatoare/CRM, nici contabilizare de taxe, retururi sau atribuirea vânzărilor. Planifică rollup/arhivare pentru registre D1 de volum mare.

### Rute API principale

| Worker administrare portaluri | Domeniu client (`/admin` prefix) |
| --- | --- |
| `/api/auth/{login,me,logout,change-password,forgot-password,reset-password,sessions/revoke-all}` | `/admin/api/auth/...`, cu aceleași operații |
| `PATCH /api/auth/recovery-email` | — |
| `/api/admin/{overview,sites,audit}`, `/api/admin/sites/:id/{users,stats,metrics,metrics-key,media,refresh-branding,sync-route}` | `/admin/api/portal/{me,stats,metrics,media}`, `GET/PUT /admin/api/portal/content`, `PATCH /admin/api/portal/site` |
| `/api/hub/{auth/login,auth/logout,auth/me,overview,clients,tenants,invoices,alerts,activity,generate-sso}`, `DELETE /api/hub/clients/:id`, `/api/hub/clients/:id/activity` | — (`/hub/` doar pe hostname-ul platformei) |
| `/api/oauth/{providers,start/google,callback}` (public: login cu Google) | — |
| `POST /api/public/verify-license` (public, `Authorization: Bearer vllora_live_…`) | — |
| `/api/admin/users/:id` (PATCH/DELETE), `/api/admin/users/:id/reset-password` (POST) | — |
| `/track.js`, `POST /api/{collect,collect-event}`, `GET /media/<key>` | `GET /admin/media/<key>` |

Rapoartele acceptă `days=7`, `30`, `90` sau `365`, inclusiv ziua UTC curentă. Actualizarea automată și cronul la **02:15 UTC** nu înlocuiesc verificarea cu trafic real după deploy.

### Vllora Studio · Master Agency Hub (`/hub`)

O consolă separată pentru agenție, pe hostname-ul platformei: clienți, licențe, facturare Oblio și alerte tehnice. Nu depinde de conturile din portalul client (tabelele `users`/`sites`) și are propria sesiune, ca un client suspendat să nu poată închide accesul operatorului.

- **Autentificare** cu `ADMIN_EMAIL` + `ADMIN_PASSWORD` (secrete de Worker, nu conturi în D1), sau cu Google prin OAuth (vezi mai jos). Sesiunea stă în KV (`SESSIONS`), cookie `HttpOnly`, `SameSite=Strict`; comparațiile sunt în timp constant, iar rate-limit-ul e pe IP și pe email. Fără sesiune, tot `/api/hub/*` răspunde `401`.
- **Aspect** — consola este singura suprafață întunecată a produsului („WaaS OS”), deci are propriul stylesheet, `src/waas/hub.css`: paletă pe trepte de gri (`#1a1a1a` fundal, `#222222` card, `#2a2a2a`/`#333333`/`#3a3a3a` borduri), accent chihlimbar `#e8822a` și stări `#4ade80`/`#fbbf24`/`#f87171`. Adâncimea vine numai din borduri, fără umbre. Textul de interfață se scrie în română; titlurile de secțiune păstrează numele din consolă (Overview, Tenanți & Site-uri, WaaS Billing & SAGA). Tipografia este **Inter Variable**, livrată local din `@fontsource-variable/inter` (CSP-ul worker-ului permite doar `font-src 'self'`); „General Sans” (Fontshare) nu se poate redistribui dintr-un registru npm, așa că se poate înlocui oricând prin cele două valori `font-family` din `src/waas/hub.css` și fișierele woff2 puse în `public/fonts/`.
- **Structură** — cinci secțiuni într-o bară laterală de 224px, fără reîncărcări: **Overview** (KPI-uri Net MRR / tenanți activi / facturi restante / sănătate API cu sparkline, grafic MRR facturat în Oblio vs. încasat pe 6 luni, distribuția pe blueprint-uri cu riscul de churn, lista tenanților recenți și alertele), **Tenanți & Site-uri** (tabelul mare), **Uptime & API Alerts**, **WaaS Billing & SAGA** și **Platform Settings** (starea legăturilor + jurnalul operatorului). Datele stau într-un singur cache [TanStack Query](https://tanstack.com/query) (`src/lib/hub-query.ts`): orice scriere invalidează toate resursele, ca un KPI să nu contrazică tabelul. Componentele sunt în `src/waas/`, iar Tailwind este generat doar pentru ele (`@source './'` în `src/waas/hub.css`), deci CSS-ul portalului rămâne neschimbat.
- **Tabelul de tenanți** (`/api/hub/tenants`) — o coloană per decizie: firmă + CUI, domeniu + blueprint (Magazin online / Programări / Prezentare), statusul subscripției (Activ / Pending / Restant / Suspendat) lângă comutatorul kill-switch, heartbeat-ul din ultimul ping + starea certificatului TLS (din Cloudflare, când există token; altfel „n/a”, niciodată „insecure” pentru un domeniu mutat în alt DNS), planul lunar cu restanța și ziua de facturare, cheia de licență (Arată/Ascunde/Copiază/Rotește) și acțiunile rapide: **SSO**, **CMS**, **Site** (provisionare) și meniul cu trei puncte (kill-switch, emitere factură Oblio, editare, istoric & plăți, ștergere). Fiecare rând se deschide într-un drawer cu fișa clientului: totaluri facturate/încasate, restanța cea mai veche, următoarea factură, facturile, alertele deschise și istoricul operațiunilor.
- **Banii se calculează o singură dată** — `hubTenantBilling()` din `shared/hub.ts` derutează totaluri, restanțe (o factură neplătită este restantă când luna emiterii s-a încheiat) și următoarea zi de facturare dintr-un singur loc, deci KPI-ul, rândul și fișa clientului nu pot raporta sume diferite.
- **Jurnalul operatorului** (`/api/hub/activity`) — fiecare mutație din hub scrie în `audit_log` (creare, editare, suspendare, rotație de licență, factură, alertă), iar consola îl citește ca listă de operațiuni, cu autor și oră. Nu există un al doilea jurnal de întreținut.
- **Ștergerea unui client** — `DELETE /api/hub/clients/:id` refuză (409) dacă clientul are facturi emise: istoricul contabil rămâne, iar oprirea site-ului se face cu kill-switch-ul. Site-ul din portal nu este șters de hub; se șterge din dashboard, unde se curăță și media și ruta.
- **Clienți & site-uri** — tabel cu firmă, domeniu, tip proiect (`ecommerce`/`booking`/`prezentare`), stare conexiune (ultimul ping), licență (**Arată**/**Ascunde**, **Rotește**, **Copiază**), comutator **Activ/Suspendat** (Kill-Switch) și acțiuni: **Administrează Site (Super Admin SSO)**, **Deschide Editorul Vizual (CMS)** — deschide editorul vizual al tenantului din portal (`/admin/?editSite=…&view=cms`), disponibil după ce site-ul există — **Editează** și **Creează site în portal** pentru domeniile care nu au încă tenant. Tipul `prezentare` creează un site cu blueprint-ul de prezentare, nu de programări.
- **Licențe** — `vllora_live_<32 hex>`, afișate o dată la creare și apoi doar la cerere (**Arată licența**), pentru că în D1 stau criptate AES-GCM (cheia vine din `VLLORA_MASTER_SECRET`), iar căutarea se face pe un SHA-256. Un dump de bază de date nu oferă licențe funcționale. **Rotește licența** invalidează imediat cheia veche.
- **Kill-Switch** — suspendarea scrie simultan în `clients.status` și în `sites.status`. Site-ul public află imediat din `POST /api/public/verify-license` (răspuns `{ status: 'suspended' }`, cod 403) și `/admin` se închide prin regula existentă.
- **SSO** — `POST /api/hub/generate-sso` semnează cu HMAC-SHA256 (Web Crypto) un payload `{ domain, role: 'super_admin', exp }` valabil **60 de secunde** și întoarce `https://{store_domain}/admin?vllora_token=…`. Linkul se răscumpără pe domeniul clientului, într-o singură cerere, înainte de a servi shell-ul, și apoi redirecționează la `/admin/` fără token: linkul nu rămâne în istoric, iar un token de pe alt domeniu sau expirat răspunde `401`.
- **Facturare & SAGA** — **Emite Factură Acum** creează în Oblio factura de mentenanță pentru fiecare client activ cu tarif, cu `idempotencyKey` pe lună (re-apăsarea nu dublează nimic), salvează PDF-ul în R2 (`agency/{client}/invoices/…`) și trimite emailul prin Resend. Factura se poate descărca din hub doar cu sesiune; **Marchează încasat** înregistrează și încasarea în Oblio, ca exportul SAGA să rămână consistent (dacă Oblio refuză, factura rămâne neîncasată).
- **Alerte tehnice** — site-urile trimit erorile la verificarea licenței; aceeași eroare nu se dublează (index unic pe `client_id, alert_type` cât timp alerta e deschisă), iar **Marchează Rezolvat** o închide.

#### Capturi

Cele șapte ecrane ale consolei, generate din `npm run build` cu răspunsurile `/api/hub/*` simulate (`docs/waas/`):

| Overview | Tenanți & Site-uri |
| --- | --- |
| ![Overview, consola WaaS](docs/waas/01-overview.png) | ![Tabelul de tenanți](docs/waas/02-tenants.png) |

| Fișa clientului | WaaS Billing & SAGA |
| --- | --- |
| ![Drawer cu fișa clientului](docs/waas/03-drawer.png) | ![Facturare și SAGA](docs/waas/04-billing.png) |

| Uptime & API Alerts | Platform Settings | Login |
| --- | --- | --- |
| ![Alerte](docs/waas/05-alerts.png) | ![Setări](docs/waas/06-settings.png) | ![Login](docs/waas/07-login.png) |

#### Login cu Google

A doua ușă în același hub, pentru operatorii aprobați: aceeași sesiune KV, același cookie, aceeași listă de adrese. Rutele sunt `/api/oauth/start/google` și `/api/oauth/callback` (`GET`, cum răspunde Google). Dacă variabilele lipsesc, butonul nu apare, iar pornirea fluxului răspunde `503` cu mesaj explicit — restul hub-ului merge normal.

- **CSRF**: un `state` de 32 de caractere hex, ținut în KV 10 minute (`hub:oauth:state:*`) împreună cu `nonce`-ul și `redirect_uri`. Se citește și se șterge în aceeași cerere, deci un callback reluat primește `invalid_state`.
- **Verificarea identității** se face local: `id_token`-ul este verificat RS256 cu cheile publice JWKS ale Google (cache în KV o oră), cu `iss`, `aud`, `exp` și `nonce`-ul din KV. Fără `email_verified` nu se autentifică nimeni.
- **Acces**: doar `ADMIN_EMAIL` și adresele din `VLLORA_ALLOWED_EMAILS` (separate prin virgulă). Orice alt cont primește `email_not_allowed` și este trimis înapoi la `/hub/?oauth_error=…`, unde ecranul de login traduce codul în mesaj; tokenul nu rămâne niciodată în bara de adrese.
- **Redirect URI** de înregistrat în Google Cloud Console: `https://{platformă}/api/oauth/callback`. Se deduce din originea cererii; dacă un proxy nu păstrează originea publică, se fixează cu `OAUTH_REDIRECT_URI`.

Variabile pentru login cu Google: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` și opțional `VLLORA_ALLOWED_EMAILS`, `OAUTH_REDIRECT_URI`. Nu există login cu Apple: un singur buton social.

Variabile necesare (detalii în tabelul de secrete de la **Publicare pe Cloudflare**): `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `VLLORA_MASTER_SECRET` (minim 32 de caractere), `VLLORA_OBLIO_EMAIL`, `VLLORA_OBLIO_SECRET`, `VLLORA_OBLIO_CIF`, opțional `VLLORA_OBLIO_SERIES` (implicit `FCT`) și `VLLORA_RESEND_KEY` + `VLLORA_SENDER_EMAIL`; pentru login social doar `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` și, opțional, `VLLORA_ALLOWED_EMAILS`. Binding-ul KV `SESSIONS` trebuie creat înainte de deploy (`wrangler kv namespace create SESSIONS`). Migrarea tabelelor: `0010_agency_hub.sql` și `0011_presentation_projects.sql` (adaugă tipul `prezentare`; reconstruiește tabelele hub-ului, păstrând datele, pentru că SQLite nu poate lărgi un `CHECK` pe loc).

Pe site-ul clientului, verificarea licenței se face la pornire (Worker sau Pages Function):

```js
const response = await fetch('https://portal.vllora.ro/api/public/verify-license', {
  method: 'POST',
  headers: { Authorization: `Bearer ${env.VLLORA_LICENSE_KEY}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ errors: [{ type: 'payment_gateway', message: 'timeout' }] }),
});
const { status } = await response.json(); // 'active' | 'suspended' | 'unknown'
```

### Editorul de conținut (master și client)

În `/admin/` → **Editează site-ul**, clientul poate edita prima pagină, secțiunea „Despre”, lista de servicii și prețuri, programul, contactul și galeria. Butoanele cu agrafă aleg imagini sau PDF-uri de pe dispozitiv, iar fișierele din bibliotecă pot fi refolosite. Previzualizarea din portal reprezintă conținutul, nu designul exact al site-ului public. Schimbările de text și referințele de media intră în conținutul public la **Publică modificările**; fișierele încărcate în bibliotecă sunt publice prin link chiar înainte de publicare. Un PDF este servit ca descărcare, nu redat în portal.

În panoul master, alege clientul → **Conținut site (CMS)** → **Deschide editorul vizual**, sau din `/portal-admin/` → client → **Editează site-ul** sau, din `/admin/`, butonul **Editează site-ul**.

Editorul se deschide pe **previzualizarea mare** a site-ului real: cadrul ocupă toată lățimea, cu comutator **Desktop/Telefon** și bara de sus care arată dacă există **Modificări nepublicate**. Butonul **Editează în pagină** transformă previzualizarea în editor: treci cu mouse-ul peste un text și apare conturul, apeși pe el, îl corectezi direct în cadru și textul intră în câmpul corespunzător (inclusiv textele paginilor colectate din site). Pentru formulare complete — liste de servicii, program, produse, contact, pagini — butonul **Editor pe secțiuni** revine la editorul cu câmpuri, unde fiecare modificare ajunge în cadru în timp ce tastați, nu doar la prima încărcare. Pe ecrane late poți ține ambele alături (**Previzualizare alături**, doar peste 1100px, ca să nu înghesuie câmpurile), iar **Previzualizare pe tot ecranul** deschide cadrul pe tot ecranul. Aceeași previzualizare afișează și rezultatul **Importă de pe site**, înainte de publicare. Ambele panouri folosesc aceeași înregistrare CMS și verifică versiunea la publicare; modificarea facturării nu rescrie conținutul. Nu este necesară o migrare nouă. `GET /api/content?site=domeniu-client.ro` furnizează și `heroMedia`, `gallery`, `documents`, `services` și `hours`; `images` rămâne disponibil pentru site-urile care folosesc câmpul de galerie vechi. Un site static trebuie să citească aceste date ca să reflecte schimbările: vezi [adaptorul pentru pagina publică](integrations/static-cms/README.md). Site-ul nu este modificat automat, iar editorul nu rescrie codul HTML/CSS sau logica de programare.

Din editorul client sau master, **Importă de pe site** preia o propunere din HTML-ul public ori din `/.well-known/vllora-content.json`, numai pentru câmpurile/listele goale. Nu publică automat, nu descarcă imaginile în R2 și nu încearcă să ruleze JavaScript-ul site-ului; programul și serviciile pot fi descrise în manifest. **Nume și culori** controlează identitatea publică a site-ului; brandingul portalului de autentificare rămâne separat. Vezi [marcajele și formatul manifestului](integrations/static-cms/README.md).

### Tipul site-ului decide portalul

La **Adaugă site** alegi **Tipul site-ului**, iar alegerea modelează tot portalul: un barbershop nu are produse, un magazin online nu are program de rezervări. Tipurile disponibile sunt **Prezentare** (implicit), **Programări**, **Magazin online**, **Restaurant**, **Hotel**, **Imobiliare**, **Publicistică** și **Portofoliu**. Tipul se salvează pe site (`sites.site_type`, migrarea `0009_site_type.sql`) și se poate schimba oricând din **Configurare**; la schimbare se mută și profilul de KPI-uri, dacă nu trimiți explicit alte metrici.

Secțiunile editorului vin dintr-un blueprint (`shared/site-type.ts`), deci diferă între tipuri:

| Tip | Secțiuni în editor |
| --- | --- |
| Prezentare | Prima pagină, Nume și culori, Servicii și prețuri, Recenzii, Galerie și fișiere, Contact, Toate paginile (master) |
| Programări (barbershop) | + **Program și rezervări** |
| Magazin online | **Produse (magazin)** în locul serviciilor, fără program |
| Restaurant | Program, meniu și rezervări |
| Hotel / Imobiliare / Publicistică / Portofoliu | Servicii (camere, anunțuri, articole, proiecte) cu etichete proprii |

Regula de siguranță: blueprintul ascunde doar ce e gol. Dacă un site are deja servicii sau program, secțiunea reapare chiar dacă tipul nu o prevede, ca să nu se piardă date. **Toate paginile** rămâne exclusiv în master; clientul poate edita textul paginilor existente, dar nu poate inventa pagini sau câmpuri noi.

La import, tipul se **detectează automat** din conținutul public: două sau mai multe produse → magazin online, două sau mai multe servicii → programări, două sau mai multe intervale de program → restaurant, altfel prezentare. Detectarea propune tipul în editor; nu îl impune peste o alegere explicită.

### Importul automat în casetele tipului de site

**Importă de pe site** nu mai pune totul într-o listă generică: fiecare valoare ajunge în caseta (secțiunea) ei. Titlul și subtitlul intră în **Prima pagină**, serviciile în **Servicii și prețuri**, programul în **Program și rezervări**, produsele în **Produse (magazin)**, recenziile în **Recenzii**, imaginile și PDF-urile în **Galerie și fișiere**, datele de contact în **Contact**, iar textele celorlalte pagini în **Toate paginile**. După import, editorul deschide exact secțiunea în care s-a scris și arată câte valori au fost preluate din manifest și câte au fost detectate în HTML; nimic nu se publică automat.

### Importul textelor din toate paginile

**Importă de pe site** are două trepte. La deschiderea editorului, masterul cere inventarul de pagini; dacă site-ul publică manifestul CMS v2, primești toate paginile cu câmpurile lor. Dacă manifestul lipsește, importul propune **prima pagină** citind textele vizibile din HTML-ul public: titluri `h2`–`h4`, paragrafe, elemente de listă, citate și butoane. Fiecare text devine un câmp cu id stabil (`titlu-1`, `text-2`, `buton-1`), deci a doua importare actualizează aceleași câmpuri în loc să le dubleze, iar câmpurile editate nu sunt suprascrise.

Titlul principal (`h1`) și valorile marcate deja cu `data-vllora-field` / `data-cms` merg în câmpurile principale ale site-ului, ca înainte; textele adunate în pagini nu le dublează. Pe site, câmpurile de pagină se aplică pe elementele marcate cu `data-vllora-text="id"` — vezi [ghidul adaptorului](integrations/static-cms/README.md). Pentru toate paginile, inclusiv cele generate din JavaScript, este nevoie de manifestul v2; scanarea HTML nu execută codul site-ului.

### Produse (magazine online)

Editorul are o secțiune **Produse (magazin)** cu lista produselor (poză, nume, preț, preț vechi tăiat, stoc, etichetă, stare) și un formular complet pentru fiecare: **Nume**, **Categorie** (listă fixă: Semințe & Plante, Unelte Grădină, Irigații, Curte & Decor, Casă & Întreținere), **Subcategorie**, **Preț întreg (lei)**, **Stoc**, **Unitate / ambalaj**, **Imagine**, **Etichetă (badge)**, **Sezon**, **Descriere**, **Caracteristici** (separate cu `|`), **Discount (%)** 0–90, **Bestseller** și **Vizibil pe site**. Lista se filtrează după categorie și după nume, iar fiecare rând are butoane pentru **Editează**, **Ascunde / Publică** și **Șterge**. Produsele ascunse rămân salvate, dar adaptorul public le scoate din magazin.

**Încarcă poză** ia o poză de pe calculator: numai **JPG, PNG sau WebP, maximum 5 MB**. Browserul o redimensionează la 1600 px pe latura lungă și o convertește în WebP înainte de urcare (sub ~1 MB în mod normal), apoi poza se salvează în biblioteca site-ului și se trece singură în câmpul **Imagine** — apare imediat și în listă, și în formular, și în previzualizarea alăturată. Poza se poate schimba (alegi alta) sau șterge (butonul **Șterge poza**), iar alternativa este alegerea unei poze deja urcate din **bibliotecă**.

Proprietarul magazinului salvează **un singur preț** și un procent; site-ul calculează prețul redus. De exemplu, `69 lei` cu `10%` apare ca **62.10 lei**, cu `69 lei` tăiat, iar discountul nu rescrie prețul de bază — dacă îl scoateți, revine `69 lei`. Rotunjirea se face la cent, iar zecimalele urmează formatul prețului introdus (`69,00` → `62,10`). Calculul e identic în editor (`shared/site-content.ts`), în previzualizarea din portal și în adaptorul public (`integrations/static-cms/vllora-content.js`), deci cele trei nu pot afișa sume diferite.

Pentru un magazin existent, **Importă de pe site** preia produsele din manifest (`content.products`) sau din marcajul **Product / ItemList JSON-LD** al paginii și le adaugă în editor; rândurile editate nu sunt suprascrise (potrivire pe nume), iar cele existente se completează doar dacă lista e goală. Importul aduce numele, descrierea, prețul și URL-ul pozei — nu descarcă imaginile în R2; pentru stocare, alege poza din bibliotecă.

Pe site, lista se randează din `<template>`, cu câmpurile `name`, `description`, `price`, `comparePrice`, `discountLabel`, `discount`, `bestseller` (bifa scrie eticheta din `data-vllora-label`) și `image` (obiect de media sau URL):

```html
<div data-vllora-list="products" data-vllora-template="product">
  <!-- cardurile existente rămân ca rezervă -->
</div>
<template id="product">
  <article class="card">
    <img data-vllora-item="image" alt="" />
    <span data-vllora-item="bestseller" data-vllora-label="Bestseller"></span>
    <span data-vllora-item="discountLabel"></span>
    <h3 data-vllora-item="name"></h3>
    <p data-vllora-item="description"></p>
    <b data-vllora-item="price"></b>
    <s data-vllora-item="comparePrice"></s>
  </article>
</template>
```

Un câmp lipsă sau gol își elimină elementul, iar `s` și badge-urile dispar complet la produsele fără discount, ca să nu rămână un preț tăiat gol. Produsele cu **Vizibil pe site** debifat nu ajung în listă.

### Recenzii

Secțiunea **Recenzii** afișează recenziile locale (nume, notă din 5 stele, localitate, text, dată) și permite **ștergerea** lor; recenziile Google se încarcă automat pe site și nu se editează din portal. Ștergerea se publică împreună cu restul conținutului. Pe site, lista se randează din `<template>` cu `name`, `rating`, `stars` (`★★★★☆`), `location`, `text` și `date`:

```html
<div data-vllora-list="reviews" data-vllora-template="review"></div>
<template id="review">
  <blockquote>
    <b data-vllora-item="name"></b>
    <small data-vllora-item="location"></small>
    <span data-vllora-item="stars" aria-hidden="true"></span>
    <p data-vllora-item="text"></p>
  </blockquote>
</template>
```

Importul preia recenziile din manifest (`content.reviews`) sau din marcajul **Review JSON-LD** al paginii (autor, notă, text, dată) și le adaugă fără să le dubleze.

### Drepturi pe contul de client

Fiecare cont de client primește explicit ce poate face în portal: **conținut** (editare și publicare), **bibliotecă media** (încărcare și ștergere), **statistici și rapoarte**, **notițe către echipă** și **accesul contului** (recuperarea parolei, deconectarea de pe toate dispozitivele). În panoul master → **Acces client** alegi un preset — **Administrator** (toate), **Editor** (conținut, media, statistici) sau **Doar citire** (doar statistici) — care completează bifele, apoi poți schimba orice bifă în parte; eticheta **Personalizat** apare când combinația nu corespunde unui preset. Aceleași bife sunt disponibile și la editarea unui cont existent, iar sub fiecare cont apare un rezumat al drepturilor.

Serverul verifică drepturile la fiecare cerere (`/api/portal/*`), deci ascunderea din interfață este doar o comoditate: portalul afișează taburile permise, nu încarcă statisticile fără drept de statistici, iar editorul ascunde încărcarea de imagini când lipsește dreptul media. O listă lipsă sau invalidă este tratată ca **toate drepturile**, ca să nu blocheze conturile create înainte de această versiune; fiecare schimbare se înregistrează în jurnal ca `client_permissions_changed`. Datele stau în coloana `users.permissions` (migrarea `0008_user_permissions.sql`).

Datele firmei (denumire legală, CUI / CIF, nr. Registrul Comerțului și sediu social) se pot completa la crearea clientului și în fișa lui din master. Același set de date se editează și se previzualizează în **Editează site-ul → Nume și culori**. Sunt disponibile public în CMS pentru site-urile active, iar afișarea depinde de integrarea subsolului. Nu se salvează date private în aceste câmpuri.
