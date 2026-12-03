# Conectarea unui site la Vllora Dashboard (fără `/admin`)

Aplicația `/admin` nu mai există: un domeniu de client **nu** mai servește nicio
interfață de administrare. Site-ul își păstrează paginile proprii și vorbește
direct cu API-ul platformei. Documentul de față e contractul de integrare.

- **Nu** mai există shell, login HTML, cookie `Path=/admin` sau prefix `/admin`.
- **Da**, aceleași operații, pe aceleași căi fără prefix: `/api/auth/*`,
  `/api/portal/*`, `/media/*`, `/track.js`.

---

## 1. Ce trebuie să existe înainte (partea de platformă)

Făcut o singură dată, din `/portal-admin/` sau `/hub/`, pe domeniul platformei:

| Pas | Unde | Ce obții |
| --- | --- | --- |
| 1. Creează site-ul | `/portal-admin/` → **Adaugă site** | rând în `sites` + `site_hosts`, cu hostname-ul exact |
| 2. Domeniu exact | câmpul **Domeniu** | `frizeriata.ro`, fără `https://`, fără `/`, fără `www.` dacă nu-l servești |
| 3. Cont de client | site → **Acces client** → **Generează acces** | utilizator + parolă temporară (o singură dată) |
| 4. Drepturi | **Acces client** → preset sau bife | `content`, `media`, `stats`, `notes`, `access` |
| 5. Rutare | **Sincronizează ruta** sau manual (vezi §3) | `/api/*`, `/track.js`, `/media/*` ajung la Worker |
| 6. Licență (opțional) | `/hub/` → **Adaugă client** | `vllora_live_…`, folosită la `POST /api/public/verify-license` |

Fără pasul 1–2, orice cerere către Worker răspunde
`404 {"error":"Portalul nu există pe acest domeniu."}` — hostname-urile se
potrivesc **exact**.

---

## 2. Varianta A — site pe Cloudflare Pages (`*.pages.dev` sau host partajat)

Pe un hostname partajat nu poți crea o rută de zonă, deci cererile trec prin
proiectul Pages al clientului, cu un Service Binding către Worker.

### Prompt pentru agentul care lucrează pe site-ul clientului

```
Conectează acest site la API-ul Vllora Dashboard. Fă exact asta și nimic altceva:

1. Copiază în rădăcina outputului de build (lângă index.html) fișierele
   `_worker.js` și `_routes.json` din integrations/pages-client/ ale proiectului
   vllora-dashboard. Dacă proiectul are deja _worker.js, Functions sau
   _routes.json, integrează doar prefixele /api/*, /track.js și /media/* în
   configurația existentă — nu suprascrie rutele aplicației.
2. Cloudflare Pages → proiectul acestui site → Settings → Functions →
   Service bindings → Production: nume `VLLORA_PORTAL`, destinație
   `vllora-dashboard`.
3. Redeploy proiectul.
4. Verifică și raportează:
   - `https://DETALII/api/portal/me` fără sesiune → 401 (nu 404, nu HTML)
   - `https://DETALII/` arată neschimbat
   - `https://DETALII/api/content?site=DETALII` → JSON (dacă site-ul e activ)

Nu modifica HTML-ul, CSS-ul, rutele publice sau logica site-ului.
```

### Manual

1. Copiază `_worker.js` și `_routes.json` din
   [`integrations/pages-client/`](../integrations/pages-client/) în rădăcina
   outputului de build. `_routes.json` deleagă doar:

   ```json
   { "version": 1, "include": ["/api/*", "/track.js", "/media/*"], "exclude": [] }
   ```

2. **Workers & Pages** → proiectul clientului → **Settings** → **Functions** →
   **Service bindings** → **Add** → Production:
   `VLLORA_PORTAL` → `vllora-dashboard`.
3. **Deploy** din nou (binding-urile nu se aplică retroactiv).
4. Nu bloca `/api/*` cu Cloudflare Access, altfel cererile nu mai ajung.

Adaptorul păstrează URL-ul, metoda, headerele și cookie-urile; Worker-ul verifică
în continuare hostname-ul și sesiunea.

---

## 3. Varianta B — domeniu propriu cu DNS în Cloudflare (proxied)

`/api/*`, `/track.js` și `/media/*` se rezolvă direct pe Worker; site-ul nu se
modifică.

1. În zona domeniului, înregistrarea DNS trebuie să fie **Proxied** (nor
   portocaliu). Fără proxy, ruta nu se aplică.
2. Zona → **Workers Routes** → **Add route**, câte una pentru fiecare:
   - `DETALII/api/*`
   - `DETALII/track.js`
   - `DETALII/media/*`

   Worker: `vllora-dashboard`.
3. Butonul **Sincronizează ruta** din `/portal-admin/` face același lucru dacă
   tokenul are acces la zonă; altfel raportează `manual`.

---

## 4. Contractul API

Toate cererile sunt **same-origin** cu site-ul. Autentificarea e cookie
`vllora_sid` (`HttpOnly`, `SameSite=Lax`, `Path=/`, limitat la hostname prin
coloana `host`), deci `fetch` trebuie să folosească `credentials: 'same-origin'`.

### Autentificare — `/api/auth/*`

| Metodă | Cale | Corp | Răspuns |
| --- | --- | --- | --- |
| POST | `/api/auth/login` | `{ "username", "password" }` | `{ user, site, must_change_password }` + `Set-Cookie` |
| GET | `/api/auth/me` | — | aceeași formă, sau `401` |
| POST | `/api/auth/change-password` | `{ current_password, new_password }` | sesiune nouă; parola: min. 10 caractere, majusculă, minusculă, cifră, simbol |
| POST | `/api/auth/logout` | — | `{ ok: true }`, șterge cookie-ul |
| POST | `/api/auth/forgot-password` | `{ identifier }` | mesaj generic (nu dezvăluie dacă emailul există) |
| POST | `/api/auth/reset-password` | `{ token, new_password }` | linkul vine prin email |
| POST | `/api/auth/sessions/revoke-all` | — | închide toate sesiunile contului |

Reguli care contează la integrare:

- **CSRF**: orice `POST`/`PUT`/`PATCH`/`DELETE` din browser trebuie să aibă
  `Origin` egal cu domeniul site-ului. Din alt origin → `403`.
- **Rate limit**: 5 încercări / 15 min / cont, 100 / 15 min / IP → `429` cu
  același mesaj ca `401` („Utilizator sau parolă incorectă.”).
- **Prima autentificare**: `must_change_password: true` → cere parola nouă
  înainte de orice altă operație (API-ul răspunde `403` cu
  „Schimbă parola pentru a continua.”).
- Site suspendat sau cont neactiv → `401` la login, `401` la orice cerere.

### Datele site-ului — `/api/portal/*`

| Metodă | Cale | Permisiune | Ce face |
| --- | --- | --- | --- |
| GET | `/api/portal/me` | orice sesiune validă | `{ site }` (fără date interne) |
| GET | `/api/portal/stats?days=7\|30\|90\|365` | `stats` | trafic pe zile |
| GET | `/api/portal/metrics?days=…` | `stats` | raport de business |
| GET | `/api/portal/content` | `content` | conținutul editabil + `revision` |
| PUT | `/api/portal/content` | `content` | publică; **cere `revision`** primit de la GET |
| POST | `/api/portal/content/import` | `content` | propunere de import de pe site (nu publică) |
| PATCH | `/api/portal/site` | `notes` | notițe interne |
| GET | `/api/portal/media` | `media` | listă + `used`/`quota` |
| POST | `/api/portal/media` | `media` | `multipart/form-data`, câmp `file` |
| DELETE | `/api/portal/media/:id` | `media` | șterge imaginea |

Fără permisiune → `403 {"error":"Nu ai permisiunea necesară pentru această
acțiune."}`. UI-ul tău ar trebui să ascundă butoanele, dar API-ul e cel care
refuză.

Exemplu minimal (login + citirea conținutului):

```js
await fetch('/api/auth/login', {
  method: 'POST',
  credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'client.one', password }),
});

const { content, revision } = await (
  await fetch('/api/portal/content', { credentials: 'same-origin' })
).json();

// publicare optimistă: trimite exact revision-ul primit
await fetch('/api/portal/content', {
  method: 'PUT',
  credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ revision, content: { ...content, siteName: 'Nou' } }),
});
```

Un `PUT` cu `revision` vechi → `409` („Conținutul a fost schimbat în altă
parte.”). Recitește, refă diff-ul, retrimite.

### Conținut public (fără sesiune) — `/api/content?site=DETALII`

Disponibil doar pentru hostname-ul platformei și doar pentru site-uri active.
Întoarce `{ businessName, domain, content }`, cu `heroImageUrl`, `logoUrl`,
`images`, `gallery`, `documents`, `services`, `hours` etc. Asta citește site-ul
public; vezi [adaptorul static](../integrations/static-cms/README.md).

### Media publică

`GET /media/<key>` pe domeniul clientului. Încărcările întorc deja URL-ul complet
(`/media/sites/<site_id>/<fișier>`) — folosește-l ca atare, fără să compui tu
prefixe. Fișierele sunt servite ca `attachment` când e vorba de PDF.

### Trafic — `/track.js` (opțional)

```html
<script defer src="/track.js" data-vllora-site="TOKEN_PUBLIC_SITE"></script>
```

Tokenul e cel din `/portal-admin/` → site → **Licență**. Scriptul trimite singur
`/api/collect` și `/api/collect-event` și expune `window.Vllora.track('nume')`
pentru evenimente proprii (ex. `order_paid`).

### Licență (opțional, plan comercial)

`POST /api/public/verify-license` cu `Authorization: Bearer vllora_live_…`.
`{ status: 'suspended' }` înseamnă kill-switch: oprește funcționalitățile
plătite. Erorile raportate ajung în **Alerte Tehnice** din `/hub/`.

---

## 5. Ce înseamnă „conectat” — checklist

| Test | Rezultat așteptat |
| --- | --- |
| `GET https://DETALII/api/portal/me` fără cookie | `401` |
| `POST https://DETALII/api/auth/login` cu parola temporară | `200` + `Set-Cookie` |
| `GET https://DETALII/api/portal/me` cu cookie | `200`, `site.name` corect |
| `GET https://DETALII/api/portal/content` cu permis. `content` | `200` + `revision` |
| `PUT` cu `revision` curent | `200`, conținut nou |
| `PUT` cu `revision` vechi | `409` |
| `GET https://DETALII/api/portal/media` fără permis. `media` | `403` |
| `GET https://DETALII/` | site-ul public, neschimbat |
| `GET https://DETALII/admin/` | `404` (normal, a fost eliminat) |

Diagnostic rapid:

- `404 {"error":"Portalul nu există pe acest domeniu."}` → hostname-ul din
  dashboard nu se potrivește cu cel din browser, sau lipsește ruta adaptorului.
- `404 {"error":"Portalul nu există pe această cale."}` → cererea a ajuns la
  Worker pe un host de client, dar pe o cale care nu e `/api/*`, `/track.js`
  sau `/media/*`.
- `503 "Portalul client nu este configurat."` → lipsește binding-ul
  `VLLORA_PORTAL` sau nu ai redeployat după ce l-ai adăugat.
- `401` la login cu parolă corectă → contul nu a fost generat pentru **acel**
  site, sau site-ul e suspendat.
- `403 "Schimbă parola pentru a continua."` → prima autentificare; cere parola
  nouă.

---

## 6. După conectare

- **Editorul** vine din integrarea ta: citește `/api/portal/content` (primești
  `revision`), afișează câmpurile, publică prin `PUT` cu `revision`. Nu păstra
  `revision` între taburi — un `409` e normal, nu o eroare de rețea.
- **Imaginile** se urcă la `/api/portal/media` (max. 5 MB, JPG/PNG/WebP/SVG,
  convertite în WebP) și sunt publice imediat prin link, chiar înainte de
  publicare.
- **Importul** (`POST /api/portal/content/import`) propune câmpuri din HTML-ul
  public sau din `/.well-known/vllora-content.json`; nu publică nimic singur.
- **Suspendarea** (modul de mentenanță) oprește site-ul public și API-ul de
  client; nu mai există un `/admin` de închis.
- Șterge din codul site-ului orice panou vechi de administrare (`#/admin` cu
  parolă în cod, endpoint-uri proprii de scriere): după conectare ar fi o a doua
  cale de administrare, nesupravegheată.
- **SSO din `/hub/`**: butonul **Administrează Site** generează
  `https://DETALII/api/sso?vllora_token=…` (semnat, 60 de secunde) și lasă o
  sesiune de operator pe acel hostname. Are sens doar dacă integrarea ta expune o
  interfață pe domeniul clientului care folosește cookie-ul.
- **Facturare**: **Emite Factură Acum** din `/hub/` creează facturile lunii în
  Oblio, le salvează în R2 și trimite emailul clientului.
