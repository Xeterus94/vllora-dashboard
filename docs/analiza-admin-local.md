# Portaluri `/admin` locale (Frizeria T.A., FITOPLANT ROMBAN) — analiză înainte de implementare

Scop: Vllora rămâne panoul master, iar fiecare site are propriul `/admin`, alimentat
din Vllora prin API. Documentul spune ce se reutilizează, ce lipsește, ce e stricat
azi și în ce ordine se construiește. Nimic nu a fost modificat încă.

---

## 1. Ce există și se reutilizează (fără duplicate)

| Cerință | Ce face deja codul | Fișier |
|---|---|---|
| SSO master → site | token HMAC-SHA256, 60 s, legat de un domeniu, `jti` single-use, audit `hub_sso_login` | `worker/hub/sso.ts` |
| Autentificare portal | sesiune în `sessions` legată de `host` **și** `client_id`; cookie `HttpOnly`, `Path=/`, `SameSite=Lax` | `worker/auth.ts:93-113` |
| Branding per site | `siteView()` → nume, 3 culori, `scheme`, `logo_url`, `favicon_url`; deja servit autentificat de `GET /api/portal/me` | `worker/core.ts:175`, `worker/index.ts:162` |
| Fallback logo | logo → favicon → inițiale pe culoarea site-ului → sigla platformei | `shared/portal-brand.ts:62` |
| Roluri + permisiuni | presete `admin/editor/viewer`, verificare pe server în `allow()` pentru fiecare rută | `shared/permissions.ts`, `worker/index.ts:157` |
| CMS cu revizie | `GET/PUT /api/portal/content`, `revision` = hash, conflict → **409**, fără suprascriere | `worker/site-content.ts:409-494` |
| API public separat | `GET /api/content?site=` citește doar `portfolio_details` pentru site `active`, doar câmpuri publice, fără notițe | `worker/portfolio.ts:156` |
| Izolare pe host | middleware-ul refuză orice cerere care nu e a site-ului găsit în `site_hosts` | `worker/index.ts:61-86` |
| Legătura hub ↔ portal | `clients.site_id` + `site_hosts`; `provisionClient()` creează site-ul, contul și le leagă | `worker/hub/interop.ts` |
| Criptare secrete | AES-GCM cu cheie derivată din `VLLORA_MASTER_SECRET` | `worker/hub/crypto.ts` |

Concluzie: **nu e nevoie de niciun mecanism nou de autentificare.** Tot ce trebuie
pentru cerințele 1–4 și 6 sunt rute și câmpuri noi peste ce există.

---

## 2. Defecte găsite în codul actual (de reparat înainte de a construi peste)

**D1 — SSO-ul master eșuează pe orice site nou creat din hub.**
`provisionClient()` creează contul cu `must_change_password=1`
(`worker/hub/interop.ts`). `redeemSso()` alege exact acel cont
(`ORDER BY created_at LIMIT 1`) și creează sesiunea, dar `requireRole()` respinge
orice sesiune cu `must_change_password` (`worker/auth.ts:114-123`). Rezultatul:
operatorul deschide „SSO”, iar site-ul îi răspunde **403 „Schimbă parola”**.
Frizeria T.A. și FITOPLANT, dacă au fost provizionate din hub, sunt în această stare.
Reparație: sesiunea de agenție e marcată distinct (vezi D2) și nu trece prin regula
de schimbare a parolei, care există pentru conturile de client.

**D2 — sesiunea de agenție e indistinguibilă de cea a clientului.**
`redeemSso` emite o sesiune `client_admin` normală. Nu se poate distinge „a intrat
șeful agenției” de „a intrat proprietarul”, deci nici auditul nu poate fi precis
(azi se scrie `hub_sso_login` pe id-ul contului de site, nu pe operator).
Reparație propusă: coloană `sessions.kind` (`'client'` | `'agency'`), implicit
`'client'`. Migrare `0012`. Compatibil: sesiunile existente rămân `client`.

**D3 — linkul SSO ignoră `portal_host`.**
`generate-sso` construiește `https://{store_domain}/admin`, dar interfața master
folosește `portal_host || domain` (`MasterDashboard.tsx:674`). Pentru un site cu
`portal_host` diferit, linkul deschide hostul greșit. Reparație: o singură funcție
`portalOriginFor(site)` folosită în ambele locuri.

**D4 — tokenul SSO nu conține `site_id`.**
Se validează doar `payload.domain === tenant.domain`. Dacă același hostname ajunge
alias al altui site (`site_hosts`), tokenul ar fi acceptat. Reparație: adaugă
`site_id` în payload și compară ambele. Câmp aditiv, tokenurile vechi expiră în 60 s.

---

## 3. Conflict de arhitectură — decizie necesară înainte de orice cod

Interfața `/admin` de pe domeniile clienților a fost **ștearsă intenționat** în pasul 1
(comis în PR #32): pe un host de client, `/admin` și `/assets/*` răspund `404`, iar
`TENANT_WORKER_PATHS` lasă doar `/api/*`, `/media/*`, `/track.js`. Acum ceri ca `/admin`
să existe din nou pe hostul site-ului, dar ca pagină **proprie a site-ului**, nu a Vllora.

Cele două nu pot coexista fără o regulă clară. Variantele:

**A. `/admin` = panoul local al site-ului (ce ceri acum).**
Vllora nu mai servește nimic la `/admin`; ruta e liberă pentru Frizeria T.A. și
FITOPLANT. Consola staff rămâne pe `/portal-admin/` (unde e deja) și pe domeniul
platformei. SSO-ul de la cerința 1 redirecționează către `https://{host}/admin?vllora_token=…`,
iar `GET /api/sso` rămâne pe tenant, ca azi. **Recomandarea mea.**

**B. `/admin` rămâne mort, iar „Deschide admin-ul site-ului” duce la `/portal-admin/`.**
Nu contrazice nimic din ce s-a livrat, dar nu livrează ce ai cerut (panoul ar fi tot
al Vllora, pe hostul Vllora, nu al site-ului).

Dacă alegi A, mai rămâne o singură întrebare de compoziție: cine servește `/admin` pe
`frizeriata.ro` — **site-ul** (Pages/Worker-ul lui, care cheamă API-ul Vllora) sau un
shell servit de Worker-ul Vllora pe hostul clientului? Prima variantă respectă
separarea din pasul 1 și cerința 6 (contract API); a doua contrazice pasul 1.
PropUN A + shell în site-ul clientului.

---

## 4. Ce lipsește, pe cerințe

### Cerința 1 — „Deschide admin-ul site-ului”
- Buton în `TenantTable.tsx` și în `MasterDashboard.tsx` (azi există „SSO”, care
  deschide `/admin` orb, fără să spună unde duce).
- Ruta master care întoarce linkul: `POST /api/hub/clients/:id/admin-link` →
  `{ url, host, expires_in }`, construită din `portal_host || domain`, cu `site_id` în
  token (D3, D4). Fără tokenuri permanente, fără parole în URL.
- Redeem pe site: `GET /api/sso` (există) + redirect curat către `/admin` **fără**
  `vllora_token` în bara de adrese (azi tokenul rămâne în URL după redeem, deci apare
  în istoric și în `Referer`). Se rezolvă cu `302` după setarea cookie-ului.

### Cerința 2 — branding către portalul site-ului
- Există `GET /api/portal/me`. Lipsește un răspuns dedicat, stabil, pentru dashboard-ul
  local: `GET /api/portal/branding` → `{ name, logo_url, favicon_url, colors{primary,secondary,accent}, scheme, fallbacks{logo:'initials', colors:true} }`,
  derivat din `siteView` + `portalIcon`. Aceleași date, fără duplicarea logicii.
- Separarea de brandingul platformei există deja (sigla Vllora e ultima opțiune).

### Cerința 3 — roluri
- Există presetele și verificarea pe server. Lipsește:
  - `kind='agency'` pe sesiune (D2) ca rol master să fie explicit, nu implicit;
  - permisiunea `integrations` în `shared/permissions.ts` (azi cele 5 nu acoperă
    integrările), cu presete actualizate: `admin` o primește, `editor`/`viewer` nu;
  - regula: `kind='agency'` poate tot ce poate `admin` pe site-ul respectiv și
    **nimic** pe alt site (deja garantat de `client_id` în `scope()`).
- Rămâne principiul actual: interfața ascunde, serverul refuză. Fiecare rută nouă
  primește `allow(...)` sau `requireRole(...)`, nu doar un flag în UI.

### Cerința 4 — CMS
- Există și e corect: `GET/PUT /api/portal/content`, `revision`, 409.
- Lipsește doar `ETag`/`If-Match` opțional (confort pentru dashboard-uri locale) și
  documentarea explicită că 409 nu se reîncearcă automat. **Fără schimbări de
  comportament.**

### Cerința 5 — integrări per site (lipsește complet)
Structură nouă, minimală și fără presupuneri despre furnizori:

```sql
-- 0012_site_integrations.sql
CREATE TABLE site_integrations (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,            -- 'saga', 'awb', 'oblio', ...
  label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'inactive'
    CHECK(status IN ('inactive','configured','active','error')),
  capabilities TEXT NOT NULL DEFAULT '[]',  -- JSON: ['invoices','awb.create']
  config TEXT NOT NULL DEFAULT '{}',        -- JSON public, fără secrete
  secret_cipher TEXT,                       -- AES-GCM, aceeași cheie ca licențele
  secret_hint TEXT NOT NULL DEFAULT '',     -- ultimele 4 caractere
  last_error TEXT,
  updated_at INTEGER NOT NULL,
  UNIQUE(site_id, provider)
);
```
- Secrete: `encryptLicense`/`decryptLicense` se generalizează în `encryptSecret`/
  `decryptSecret` cu salt separat (`integration:` față de `license:`), ca o cheie să
  nu se poată refolosi între scopuri. Fără tabel sau serviciu nou de secrete.
- API: `GET /api/portal/integrations` (fără secrete, doar `configured: true/false` +
  `hint`), `PUT /api/portal/integrations/:provider` (permisiunea `integrations`),
  `POST .../test` doar dacă furnizorul are un check implementat — altfel `501`
  explicit, fără simulări.
- Audit: `integration_configured`, `integration_secret_changed`,
  `integration_action_started`, fiecare cu `actor` și `site_id`.

### Cerința 6 — contract pentru dashboard-ul local
- `docs/prompt-integrare-site.md` există. Se adaugă secțiunea „dashboard local”:
  `GET /api/sso` → sesiune, `GET /api/portal/branding`, `GET/PUT /api/portal/content`,
  `GET /api/portal/integrations`, plus tabelul de erori (401/403/409/429).
- Fără domenii hardcodate: totul derivat din `site_hosts`/`portal_host`.

### Cerința 7 — teste
În `scripts/integration.test.mjs` (are deja fixture pe două hosturi) și
`scripts/hub.test.mjs`:
1. SSO pentru site-ul A nu deschide nimic pe site-ul B (token + host + `site_id`).
2. SSO pe site provizionat din hub **nu** mai dă 403 (regresia D1).
3. `vllora_token` dispare din URL după redeem.
4. Branding: două site-uri, două seturi de culori/logo; fallback la inițiale când
   lipsește logo; sigla platformei doar când nu există nici nume.
5. CMS: citire, salvare, `PUT` cu `revision` vechi → 409 și conținutul rămas intact.
6. Roluri: `viewer` primește 403 la `PUT content`; `editor` fără `integrations`
   primește 403 la integrări; agenția poate pe site-ul ei, nu pe altul.
7. Secrete: `GET /api/portal/integrations` nu conține niciodată cipher-ul, cheia sau
   `secret_hint` mai lung de 4 caractere; nici `/api/content`.
8. API public: nu întoarce `notes`, `tracking_token`, integrări sau drafturi.

---

## 5. Plan de implementare (pași mici, un commit fiecare)

**Stare: pașii 1–7 livrați pe branch** (`arena/f64d5a5d-vllora-dashboard`).
Contractul final: `docs/contract-dashboard-local.md`. Rămân doar operațiunile
manuale din §6.


| Pas | Conținut | Risc |
|---|---|---|
| 0 | Decizia A/B din §3 + confirmarea stocării secretelor din §4.5 | — |
| 1 | `0012` migrare: `sessions.kind`, `site_integrations`; `kind` citit în `authenticate()` | mic, aditiv |
| 2 | Reparații D1–D4 + `admin-link` + redirect fără token în URL | mediu (atinge SSO-ul testat) |
| 3 | `GET /api/portal/branding` + `portalOriginFor()` comun | mic |
| 4 | Permisiunea `integrations` + presete + teste de rol | mic |
| 5 | CRUD integrări + criptare secrete + audit + mascare | mediu |
| 6 | Butoane în consola master („Deschide admin-ul site-ului”) + teste UI | mic |
| 7 | Documentație contract + `docs/prompt-integrare-site.md` | mic |

Fiecare pas: `npm run typecheck`, `npm test`, `npm run test:ui` înainte de commit.

---

## 6. Ce rămâne de făcut manual (nu se poate din cod)

1. **Cloudflare, per site:** rutele `domeniu/api/*`, `/track.js`, `/media/*` către
   Worker-ul Vllora (există `sync-route`, dar cere `CF_API_TOKEN` cu Zone:Edit).
   `/admin` **nu** se rutează către Vllora dacă alegem varianta A — rămâne al site-ului.
2. **DNS:** dacă `portal_host` diferă de domeniul principal, are nevoie de propriul
   certificat și de intrare în `site_hosts` (exact, fără wildcard).
3. **Secrete Wrangler:** `VLLORA_MASTER_SECRET` (min. 32 caractere) trebuie să fie
   aceeași valoare pe platformă și pe fiecare Worker care validează SSO; altfel
   semnătura nu se verifică. `CF_API_TOKEN`, `RESEND_API_KEY`.
4. **Conturile Frizeria T.A. și FITOPLANT:** dacă nu au `clients.site_id`, rulează
   întâi „Creează site în portal” (provision) sau `link`, altfel linkul SSO duce la 404.
5. **Migrarea `0012`** pe producție: `npm run db:init` (idempotent, aditiv).

---

## 7. Riscuri acceptate, explicit

- **Secrete în D1:** ciphertext AES-GCM cu cheie derivată din `VLLORA_MASTER_SECRET`.
  Cine are secretul **și** un dump al bazei poate citi secretele integrărilor. Alternativa
  (KV/Secrets Store per tenant) ar fi un mecanism nou, cu propriile chei de gestionat.
  Propun D1 + criptare, cu rotația cheii documentată ca operațiune manuală.
- **Dependența de un singur secret** pentru licențe, SSO și integrări: dacă se pierde,
  se reemite licența și se reintroduc secretele integrărilor. Documentat, nu ascuns.
- **Portalul local nu e al nostru:** odată ce `/admin` e al site-ului, un site prost
  integrat poate arăta datele greșit. Contractul și testele reduc riscul, nu îl elimină.
