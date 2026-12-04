# Contract API pentru dashboard-ul local `/admin`

Ce cheamă panoul unui site (Frizeria T.A., FITOPLANT ROMBAN, oricare altul) către
Vllora. Totul e derivat din **hostname-ul înregistrat** al site-ului: nu există
domenii hardcodate în cod.

Varianta A (decizia din `docs/analiza-admin-local.md`): `/admin` este al site-ului.
Vllora nu servește nimic la `/admin` pe un domeniu de client; servește API-ul.

---

## 1. Identificarea site-ului

| Ce | Cum |
|---|---|
| Hostul canonic | coloana `sites.portal_host` dacă există, altfel `sites.domain` |
| Aliasuri | `site_hosts` (exact, fără wildcard) |
| Tokenul de tracking | `sites.tracking_token` (public, doar pentru `/track.js`) |

Nu trimite `site_id` din browser ca să alegi site-ul: Worker-ul îl deduce din
hostname (`site_hosts`) și refuză orice cerere de pe un host necunoscut (`404`).
Un `site_id` primit din client nu este folosit niciodată pentru autorizare.

## 2. Intrarea în admin

**a) Link de agenție (master → site).** `POST /api/hub/clients/:id/admin-link`
(sesiune de hub) întoarce:

```json
{ "url": "https://frizeriata.ro/admin?vllora_token=…", "domain": "frizeriata.ro",
  "site_id": "site_…", "expires_in": 60, "expires_at": 1763… }
```

Tokenul este HMAC-SHA256, valabil 60 de secunde, legat de host **și** de `site_id`.
Site-ul îl răscumpără pe `GET /api/sso?vllora_token=…`: setează cookie-ul
`vllora_sid` și răspunde `302` către `/admin` **fără** token în URL. Tokenul se
poate prelua și din cookie-ul `vllora_sso` (o singură folosire).

Erori: `401` token expirat/alterat/alt site, `403` site suspendat, `404` host
necunoscut, `503` fără `VLLORA_MASTER_SECRET`.

**b) Login propriu.** `POST /api/auth/login { username, password }` →
`{ user, site, must_change_password, access: 'client' }`. Sesiunea e un cookie
`HttpOnly`, `Path=/`, `SameSite=Lax`, legat de hostname și de `client_id`.

O sesiune de agenție are `access: 'agency'` și nu e niciodată invitată să schimbe
parola clientului.

## 3. Branding

`GET /api/portal/branding` (sesiune obligatorie):

```json
{ "name": "Frizeria T.A.",
  "logo_url": "data:image/svg+xml,…",
  "favicon_url": null,
  "colors": { "primary": "#1b4d3e", "secondary": "#c9a227", "accent": "#f2efe6" },
  "scheme": "light",
  "site_type": "appointments",
  "fallback": { "logo": "initials", "colors": "default" },
  "platform_mark": "/portal-admin/assets/vllora-logo.svg" }
```

`logo_url` vine cu tot lanțul: logo → favicon → inițiale pe culoarea site-ului →
sigla Vllora. `fallback.logo` spune ce s-a folosit. `platform_mark` este sigla
**platformei**, separată intenționat de identitatea site-ului.

## 4. Conținut CMS

| Rută | Permisiune | Note |
|---|---|---|
| `GET /api/portal/content` | `content` | `{ content, revision }` |
| `PUT /api/portal/content` | `content` | cere `revision`; **409** la conflict |
| `POST /api/portal/content/import` | `content` | propunere din HTML-ul public, nu publică |

`PUT` cu `revision` vechi → `409 {"error": …}`, **fără** suprascriere și fără
retry automat: reîncarcă, arată diferența, cere confirmarea.

API-ul public (`GET /api/content?site=domeniu`) rămâne separat: doar conținutul
publicat al unor site-uri `active`, fără notițe, tokenuri de tracking, integrări
sau revizii.

## 5. Permisiuni

`sessions` → `users.permissions` (JSON). Presete: `admin` (toate, inclusiv
`integrations`), `editor` (`content`, `media`, `stats`), `viewer` (`stats`).
Verificarea e pe server, la fiecare rută; ascunderea din interfață nu autorizează.

## 6. Integrări

| Rută | Cine | Rezultat |
|---|---|---|
| `GET /api/portal/integrations` | `integrations` | listă fără secrete |
| `PUT /api/portal/integrations/:provider` | `integrations` | creează/actualizează |
| `DELETE /api/portal/integrations/:provider` | `integrations` | șterge |
| `POST …/:provider/secret` | doar sesiune de agenție | decriptează, auditat |
| `POST …/:provider/test` | `integrations` | `501` până există modul real |

Furnizori: `saga`, `awb`, `oblio`, `custom`. `capabilities` sunt verbe punctate
(`invoices.issue`, `awb.create`). `config` e public și refuză cheile care par
credențiale. Secretul se scrie o dată: AES-GCM, cheie derivată din
`VLLORA_MASTER_SECRET` cu scopul `integration:` (nu se poate refolosi cheia
licențelor). Răspunsul conține doar `secret.configured` și `secret.hint`.

Audit: `integration_created`, `integration_updated`, `integration_secret_changed`,
`integration_secret_revealed`, `integration_removed`, `integration_test_started`,
fiecare cu actor (operatorul, pentru sesiunile de agenție) și `subject` = furnizor.

## 7. Tabel de erori

| Cod | Când | Ce face panoul |
|---|---|---|
| 401 | fără sesiune, sesiune de alt host, token SSO expirat | cere login / link nou |
| 403 | permisiune lipsă, origine străină, secret cerut din cont de client | ascunde acțiunea, explică |
| 404 | host necunoscut, resursă inexistentă | pagină „site necunoscut” |
| 409 | revizie veche, integrare fără secret, site suspendat | reîncarcă, nu suprascrie |
| 413 | fișier sau configurație prea mare | validează înainte de upload |
| 415 | upload care nu e multipart sau nu e WebP | convertește în browser |
| 429 | prea multe încercări (login, resetare) | așteaptă, nu reîncerca în buclă |
| 501 | verificare de integrare neimplementată | arată motivul, nu simula |
| 503 | `VLLORA_MASTER_SECRET` lipsă | anunță operatorul |

## 8. Compatibilitate

- Portalul Vllora (`/portal-admin/`, `/hub/`) nu e afectat: aceleași rute, aceleași
  cookie-uri.
- Site-urile deja conectate (care cheamă doar `/api/content`, `/track.js`,
  `/media/*`) nu simt nicio schimbare.
- `/admin` pe un domeniu de client rămâne al site-ului; o cerere către Worker-ul
  Vllora pe `/admin` acolo răspunde `404`, ca înainte.
