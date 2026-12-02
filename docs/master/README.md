# Master console (`/`) — tema WaaS

Rădăcina `/` servește consola master (vanilla JS + Tailwind 3). Din 2026-11-20
folosește **aceeași temă dark ca `/hub/`**, ca cele două suprafețe să se citească
ca un singur produs.

## Tokeni (singura sursă de adevăr)

| Token | Valoare | Întrebuințare |
| --- | --- | --- |
| `canvas` | `#1a1a1a` | fundalul paginii |
| `panel` | `#222222` | carduri, panouri |
| `raised` | `#262626` | butoane secundare, hover |
| `line` / `line-strong` / `line-soft` | `#2a2a2a` / `#333333` / `#3a3a3a` | ierarhie de borduri (fără umbre) |
| `accent` / `accent-bright` | `#e8822a` / `#f0913c` | acțiune primară, serii de date |
| `body` / `faint` | `#9ca3af` / `#666666` | text secundar / etichete |
| `ok` / `warn` / `bad` | `#4ade80` / `#fbbf24` / `#f87171` | stare |

Aceleași valori ca `src/waas/hub.css`; în master sunt expuse ȋn două locuri
(`master/tailwind.config.cjs` pentru utilități, variabile `--waas-*` în
`master/master.css` pentru componente). Etichete: uppercase 10px, tracking .1em.
Carduri: 12px, umbră `none`.

## Decizii

- **Temă unică**: nu mai există light mode, deci nici comutator de temă. Un
  `localStorage['vllora-theme'] = 'light'` rămas de la build-urile vechi este
  suprascris la `initTheme()`.
- **Grafice**: doar `#e8822a` cu opacități (bare, linii, sparkline-uri); `ok` /
  `warn` / `bad` rămân pentru stări (uptime, status). Donuturile nu mai au inel
  alb — separatoarele sunt `#222222`, ca fundalul.
- **Fără umbre**: adâncimea vine din `border-*`; `shadow-*` a fost eliminat.
- Backend-ul WaaS, contractul `/api/*` și selectorii testelor sunt neatinse.

## Capturi

`master-login.png`, `master-app.png`, `master-clients.png`, `master-mobile.png`
(generate din `dist-portal/master`, Chromium 1280×1000 și 390×844).
