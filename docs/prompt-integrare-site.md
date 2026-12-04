# Prompt pentru AI: construiește integrarea site-ului cu Vllora Dashboard

Copiază tot blocul de mai jos și dă-l agentului care lucrează pe site-ul
clientului. Completează doar cele patru valori din `CONFIGURAȚIE`.

---

```
Ești un inginer full-stack. Sarcina ta este să conectezi ACEST site la API-ul
platformei Vllora Dashboard și să construiești interfața de administrare a
site-ului peste acel API. Lucrează în pașii de mai jos, în ordine, și oprește-te
să întrebi doar acolo unde scrie explicit „ÎNTREABĂ”.

CONFIGURAȚIE (înlocuiește valorile)
- DOMENIU_SITE      = frizeriata.ro            # hostname-ul exact al site-ului
- STACK             = Next.js 15 (App Router)  # sau: Astro / Nuxt / Vite+React / PHP / etc.
- UNDE_STA_SITE_UL  = Cloudflare Pages         # sau: Workers, VPS, Vercel, Netlify
- ADMIN_LA          = /cont                    # pagina ta de administrare (nu /admin)

CONTEXT (fapte, nu presupuneri)
1. Platforma NU mai oferă nicio interfață de administrare pe domeniul site-ului.
   `/admin` pe acest domeniu răspunde 404. Nu încerca să o folosești, să o
   recreezi sau să faci redirect la ea.
2. Platforma oferă DOAR un API JSON, same-origin, pe domeniul site-ului:
   /api/auth/*, /api/portal/*, /api/content, /track.js, /media/*.
3. Autentificarea este un cookie HttpOnly `vllora_sid` emis de API. NU există
   token în localStorage, NU există Bearer pentru client, NU există cheie
   publică în frontend. Toate cererile se fac cu `credentials: 'same-origin'`.
4. Cookie-ul este limitat la hostname (nu la un prefix de cale) și la site-ul
   respectiv. Nu încerca să-l citești din JavaScript — nu e accesibil, și nici
   nu trebuie.
5. Orice scriere din browser (POST/PUT/PATCH/DELETE) trebuie să aibă `Origin`
   egal cu domeniul site-ului, altfel API-ul răspunde 403. Nu apela API-ul din
   alt domeniu și nu-l face proxy prin alt domeniu.
6. API-ul verifică permisiunile pe server: cont poate fi „Administrator”,
   „Editor” sau „Doar citire”. Ascunde butoanele nepermise, dar tratează 403 ca
   pe o eroare reală, nu ca pe un bug.

PAȘII

── PASUL 0. ÎNTREABĂ (o singură dată, înainte de cod)
- Ce tip de site este (magazin online / programări / prezentare / blog) și ce
  secțiuni are acum? De el depinde ce câmpuri din conținut sunt relevante.
- Are deja o pagină de administrare proprie (parolă în cod, produse hardcodate)?
  Dacă da, o vom înlocui, nu dubla.
- Cui îi este adresată administrarea: clientul final (proprietarul afacerii) sau
  doar echipei? Determină cât de mult din API expui în UI.

── PASUL 1. Stratul de API (obligatoriu, o singură dată)
Creează `lib/vllora.ts` (sau echivalentul în stack-ul ales) cu:
- `vllora.get(path)`, `vllora.post(path, body)`, `vllora.put`, `vllora.patch`,
  `vllora.del`, toate cu `credentials: 'same-origin'`, `cache: 'no-store'`,
  `Accept: application/json` și `Content-Type: application/json` la scrieri.
- Un tip de eroare `VlloraError { status, message }` care citește `{ error }`
  din răspuns și expune mesajul în română primit de la server, fără să-l
  înlocuiască cu texte inventate.
- Un handler global: la 401 → du utilizatorul la ecranul de login; la 403 →
  afișează mesajul serverului; la 409 → tratează conflictul (vezi Pasul 3).
- Funcții tipate pentru fiecare endpoint folosit (nu `any`).
- NICIODATĂ nu loga parole, cookie-uri sau corpuri care conțin date de client.

── PASUL 2. Autentificare și cont
Construiește ecranul de la ADMIN_LA:
- `POST /api/auth/login` cu `{ username, password }` → răspuns
  `{ user, site, must_change_password }`.
- Dacă `must_change_password === true`, afișează imediat formularul de parolă
  nouă: `POST /api/auth/change-password` cu
  `{ current_password, new_password }`. Parola nouă: minimum 10 caractere, cu
  majusculă, minusculă, cifră și simbol. Afișează cerințele înainte de submit.
- `POST /api/auth/logout` → revino la login și golește orice stare locală.
- „Ai uitat parola?”: `POST /api/auth/forgot-password` cu `{ identifier }`
  (email sau utilizator). Serverul răspunde mereu cu un mesaj generic — afișează
  exact acel mesaj, nu promite că emailul a plecat.
- Ecranul de resetare (linkul din email conține un token): trimite
  `POST /api/auth/reset-password` cu `{ token, new_password }`, apoi cere login.
- Verifică sesiunea la încărcare cu `GET /api/auth/me`; 401 = nu e logat.
- Limitează butonul de login cât timp cererea e în curs (API-ul are rate limit
  5 încercări / 15 min per cont; 429 arată același mesaj ca 401 — nu-l
  dezvălui diferit și nu face retry automat).

── PASUL 3. Editorul de conținut (inima integrării)
Date: `GET /api/portal/content` → `{ content, revision }`.
- Păstrează `revision` în stare, împreună cu conținutul.
- Publică: `PUT /api/portal/content` cu `{ revision, content }`.
- Dacă răspunsul e 409: NU reîncerca automat și NU suprascrie. Cere
  utilizatorului: „Conținutul a fost modificat în altă parte. Reîncarcă sau
  păstrează modificările mele?”. Reîncărcarea reface `GET`-ul și dă un
  `revision` nou.
- Salvare manuală (buton „Publică modificările”) + indicator clar de
  „modificări nepublicate”. Nu salva la fiecare tastă.
- Afișează doar câmpurile relevante tipului de site, cu etichete în română.

Structura EXACTĂ a lui `content` (nu inventa câmpuri; trimite înapoi ce ai
primit, modificând doar ce s-a editat):

Text simplu (string, poate fi gol):
  siteName, companyName, companyCui, companyRegistry, companyAddress,
  primaryColor, secondaryColor, accentColor, siteScheme ('light'|'dark'),
  logoUrl, heroImageUrl, heroTitle, heroSubtitle, announcement,
  phone, whatsapp, email, address, mapsUrl, facebook, instagram,
  aboutTitle, aboutText, bookingLabel, bookingUrl

Fișiere (obiect sau null): { id, name, url, content_type }
  heroMedia, logoMedia

Liste de fișiere: gallery[], documents[]
Servicii: services[] = { name, description, price, duration }
Program:  hours[]    = { day, time }
Produse:  products[] = {
  name, description, price (text, ex. "69"), comparePrice, discount (0–90,
  întreg), bestseller (bool), category, subcategory, stock (număr sau null),
  unit, badge, season, features (string[]), active (bool), imageUrl,
  image ({ id, name, url, content_type } | null)
}
Recenzii: reviews[] = { name, rating (1–5), location, text, date }
Pagini (opțional): pages[] = { ... } — dacă primești `pages`, trimite-le
  neatinse în afară de câmpurile pe care le editezi.

Reguli:
- Nu compune URL-uri de imagine. Folosește `url` din `heroMedia`,
  `logoMedia`, `gallery[]`, `products[].image`, așa cum vin.
- Nu calcula prețul redus și nu-l trimite ca preț: păstrează `price` (prețul
  întreg) și `discount` (procent întreg). Serverul derivă prețul redus.
- `stock: null` înseamnă „stoc nemanagement”; nu-l trimite ca 0.

── PASUL 4. Biblioteca media
- Listă: `GET /api/portal/media` → `{ items[], used, quota, delivery }`.
  Afișează spațiul folosit (ex. „3,2 MB din 200 MB” — cota reală e 200 MB).
- Upload: `POST /api/portal/media` cu `multipart/form-data`, câmp `file`.
  Maximum 8 MB per fișier. Serverul cere WebP: convertește TU imaginea în
  WebP înainte de upload (`canvas`), altfel răspunde 415. Primești înapoi
  `{ item: { id, name, url, width, height, content_type } }`.
  Validează dimensiunea și tipul ÎNAINTE de upload, cu mesaje în română.
- Ștergere: `DELETE /api/portal/media/:id`.
- După upload, selectează imaginea pentru câmpul dorit (`logoMedia`,
  `heroMedia`, `products[].image`) și publică prin Pasul 3.

── PASUL 4b. Branding și integrări (dacă panoul trebuie să arate ca site-ul)

Branding (cere sesiune; nu e public):
- `GET /api/portal/branding` → `{ name, logo_url, favicon_url, colors{primary,
  secondary,accent}, scheme, site_type, fallback{logo,colors}, platform_mark }`
- `logo_url` e deja lanțul complet: logo → favicon → inițiale pe culoarea
  site-ului → sigla Vllora. Nu mai adăuga tu alt fallback.
- `fallback.logo` spune ce s-a folosit (`site` / `favicon` / `initials`).
  `platform_mark` e sigla Vllora: folosește-o doar dacă vrei să arăți că
  panoul e găzduit de Vllora, niciodată în locul siglei site-ului.
- Aplică `colors` ca variabile CSS (`--brand-primary` etc.) și `scheme` ca
  `color-scheme`, ca panoul să nu fie alb pe un site întunecat.

Integrări (permisiunea `integrations`; altfel 403):
- `GET /api/portal/integrations` → `{ providers:['saga','awb','oblio','custom'],
  statuses:[...], integrations:[{ provider, label, status, capabilities[],
  config{}, secret:{configured,hint}, last_error, updated_at }] }`
- `PUT /api/portal/integrations/:provider` cu `{ label, capabilities[],
  config{}, secret?, status? }`. `secret` se scrie o dată și **nu se mai
  citește**: răspunsul conține doar `secret.configured` și `secret.hint`
  (ultimele 4 caractere). Nu pune secretul în `config`: serverul refuză
  cheile care par credențiale (`api_key`, `token`, `password`, …).
- `DELETE /api/portal/integrations/:provider`.
- `POST /api/portal/integrations/:provider/test` răspunde **501** cât timp
  furnizorul nu are modul de verificare. Afișează motivul, nu inventa un
  rezultat de test.
- Nu afișa niciodată `secret_cipher`; nici măcar în „mod dezvoltator”.

── PASUL 5. Statistici (opțional, dacă tipul site-ului o cere)
- Trafic: `GET /api/portal/stats?days=7|30|90|365`
  → `{ days: [{ day, visitors, pageviews, sessions, bounces }], topPages:
  [{ path, views }], totals, previous, liveVisitors, source }`.
- Business: `GET /api/portal/metrics?days=…`
  → `{ settings, values: [{ id, state: 'received'|'ready'|'needs_integration',
  value, monthly, last_event, source }], trafficMonthly, days }`.
- Doar valorile `7`, `30`, `90`, `365` sunt acceptate (alt `days` → 400).
- `state === 'needs_integration'` înseamnă că evenimentul nu e încă trimis de
  site: arată-l ca atare, nu ca zero.
- Grafice simple, fără librării grele dacă stack-ul nu are deja una.

── PASUL 6. Partea publică a site-ului (dacă nu e deja conectată)
- Conținutul public: `GET /api/content?site=DOMENIU_SITE` →
  `{ businessName, domain, content }` (doar pentru site activ; 404 = inactiv).
  Folosește-l la build sau la cerere pentru a reda textele, serviciile,
  programul, produsele, recenziile. Nu afișa HTML din valori: textul se
  escapează (serverul nu garantează HTML sigur).
- Trafic: adaugă în `<head>`
  `<script defer src="/track.js" data-vllora-site="TOKEN_PUBLIC_SITE"></script>`
  (tokenul îl primești din platformă, NU îl inventa). Pentru evenimente
  proprii: `window.Vllora.track('nume_eveniment')`, doar litere mici și
  underscore, max. 40 caractere. Se pot folosi atribuirea
  `data-vllora-event="nume"` pe elemente.
- Evenimente de server (comandă plătită etc.): `POST /api/collect-event` cu
  `{ site: TOKEN, event: 'order_paid', event_id, amount_cents, currency }`,
  `event_id` stabil la retry. Aceste apeluri se fac DOAR din backend-ul
  site-ului; niciodată din browser cu cheia de server.
- Licență (opțional): la pornirea backend-ului, `POST
  https://DASHBOARD_ORIGIN/api/public/verify-license` cu
  `Authorization: Bearer vllora_live_…`. Dacă răspunsul conține
  `status: 'suspended'`, oprește funcționalitățile plătite. Cheia stă doar în
  variabile de mediu pe server.

── PASUL 7. Rutarea (o face persoana care are acces la Cloudflare)
Verifică și raportează care variantă se aplică, dar nu inventa credențiale:
A) Domeniu propriu în Cloudflare, DNS proxied → trei Workers Routes către
   worker-ul `vllora-dashboard`: `DOMENIU_SITE/api/*`, `DOMENIU_SITE/track.js`,
   `DOMENIU_SITE/media/*`.
B) Site pe `*.pages.dev` → copiază `_worker.js` și `_routes.json` din
   `integrations/pages-client/` ale proiectului vllora-dashboard în rădăcina
   outputului de build și adaugă Service Binding `VLLORA_PORTAL` →
   `vllora-dashboard`, apoi redeploy.
Nu bloca `/api/*` cu Cloudflare Access.

── PASUL 8. Curățenie și verificare
Șterge orice mecanism vechi de administrare din site (parolă hardcodată,
endpoint-uri proprii de scriere, panouri `#/admin`) după ce noul flux
funcționează: altfel rămâne o a doua cale de administrare, nesupravegheată.

Rulează și raportează rezultatul acestor verificări:
| Test | Rezultat așteptat |
| GET /api/portal/me fără cookie | 401 |
| login cu parola temporară | 200 + Set-Cookie |
| GET /api/portal/me cu cookie | 200, numele site-ului corect |
| GET /api/portal/content | 200 + revision |
| PUT cu revision curent | 200 |
| PUT cu revision vechi | 409, fără pierdere de date |
| GET /api/portal/media fără permisiune | 403 |
| upload de 9 MB | respins înainte de request, cu mesaj clar |
| `GET /api/portal/branding` fără sesiune | 401 |
| branding pe două site-uri | nume și culori diferite |
| `PUT` fără permisiunea `integrations` | 403 |
| secret scris în `config` | 400, cu mesaj despre câmpul `secret` |
| listă de integrări | nu conține secretul, doar `hint` |
| GET / (site public) | neschimbat |
| GET /admin/ | 404 (normal) |

Diagnostic:
- 404 „Portalul nu există pe acest domeniu.” → hostname-ul nu se potrivește
  exact cu cel înregistrat în platformă.
- 404 „Portalul nu există pe această cale.” → cererea a ajuns la Worker pe o
  cale care nu e /api/*, /track.js sau /media/*.
- 503 „Portalul client nu este configurat.” → lipsește binding-ul sau ruta.
- 403 „Schimbă parola pentru a continua.” → prima autentificare.
- 429 → rate limit; nu face retry automat.

CE NU FACI
- Nu recreezi `/admin`, nu faci redirect la el, nu-l menționezi în UI.
- Nu stochezi sesiunea în localStorage/sessionStorage și nu inventezi tokenuri.
- Nu pui chei de server (`vllora_live_…`, cheia de colectare) în cod de client.
- Nu apela API-ul din alt origin și nu-l ocoli prin proxy.
- Nu modifica structura `content` primită: trimite înapoi aceleași chei.
- Nu inventa câmpuri, endpoint-uri, coduri de eroare sau texte de eroare.
- Nu adăuga dependențe noi dacă stack-ul are deja soluție pentru fetch,
  formulare și grafice.

LIVRABILE
1. `lib/vllora.ts` + tipuri TypeScript pentru toate răspunsurile folosite.
2. Pagina ADMIN_LA: login, schimbare parolă obligatorie, logout, „am uitat
   parola”.
3. Editorul de conținut cu salvare explicită, indicator de modificări
   nepublicate și tratarea 409.
4. Biblioteca media cu cotă, validare și ștergere.
5. (Opțional, dacă s-a cerut) pagina de statistici și citirea conținutului
   public.
6. Un fișier `VLLORA-INTEGRATION.md` în repo cu: ce ai conectat, ce variabile
   de mediu ai adăugat, ce rute trebuie create în Cloudflare și tabelul de
   verificări cu rezultatul real obținut.

Începe cu Pasul 0 (întrebările), apoi continuă până la Pasul 8 fără să mă
întrebi din nou, cu excepția cazului în care un pas cere explicit o decizie.
```

---

## Note pentru tine (nu fac parte din prompt)

- **Nu** trimite agentului parole reale sau chei. Parola temporară a clientului
  se generează în `/portal-admin/` → **Acces client** → **Generează acces**;
  cheia `vllora_live_…` doar dacă vrei și partea de licență.
- `TOKEN_PUBLIC_SITE` (48 caractere hex) e tokenul de tracking al site-ului, din
  **Acces client** / **Licență** — nu e secret, dar nu-l pune în cod sursă
  dacă repo-ul e public; folosește o variabilă de mediu la build.
- Dacă site-ul e pe un subdomeniu partajat (`*.pages.dev`), varianta B din
  Pasul 7 e singura care funcționează.
- Contractul complet, cu toate câmpurile și codurile de răspuns, este în
  [`docs/prompt-admin.md`](prompt-admin.md) — dă-l agentului ca referință dacă
  vrea să verifice ceva.
