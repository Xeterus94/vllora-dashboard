import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchChromium } from './browser-launch.mjs';
import { hubEmail, hubPassword, runtime } from './test-runtime.mjs';

// The agency hub is its own page (/hub/), with its own login. This test walks
// the operator's real flow: log in, read the KPIs, add a client, open billing
// and alerts, and reach for the SSO button.
test(
  'Chromium: hub agenție — login, KPI, clienți, facturare, alerte',
  { timeout: 90000 },
  async (t) => {
    const env = await runtime();
    t.after(() => env.close());
    const browser = await launchChromium();
    t.after(() => browser.close());
    const origin = `http://localhost:${env.port}`;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const activeRow = () =>
      page.getByRole('row').filter({ hasText: 'Frizeria Test SRL' });

    await page.goto(`${origin}/hub/`);
    await page.getByRole('heading', { name: 'Bine ai revenit' }).waitFor();
    // Wrong credentials must not authenticate and must not say which field failed.
    await page.getByLabel('Email').fill(hubEmail);
    await page.getByLabel('Parolă').fill('parola-gresita');
    await page.getByRole('button', { name: 'Intră în hub' }).click();
    await page.getByRole('alert').filter({ hasText: 'Email sau parolă greșite.' }).waitFor();
    assert.equal(page.url().includes('/hub/'), true);

    await page.getByLabel('Parolă').fill(hubPassword);
    await page.getByRole('button', { name: 'Intră în hub' }).click();
    // The KPI cards are the landing surface of the dashboard.
    await page.getByText('Net MRR (abonamente WaaS)', { exact: true }).first().waitFor();

    // The four KPI cards the operator asked for.
    for (const label of [
      'Net MRR (abonamente WaaS)',
      'Tenanți activi',
      'Facturi recurente restante',
      'Sănătate API & alerte',
    ])
      await page.getByText(label, { exact: true }).first().waitFor();

    // Navigation: the four areas are always one click apart, and Overview holds
    // the revenue chart plus the recent alerts.
    await page.getByRole('button', { name: 'Tenanți & Site-uri' }).click();
    await page.getByRole('button', { name: 'Overview' }).click();
    await page.getByText('WaaS Recurring Revenue Trend').waitFor();
    await page.getByRole('heading', { name: 'Alerte recente' }).waitFor();

    // Add a client through the real form.
    await page.getByRole('button', { name: 'Tenanți & Site-uri' }).click();
    await page.getByRole('button', { name: 'Provisionează Site WaaS' }).first().click();
    await page.getByLabel('Nume firmă').fill('Frizeria Test SRL');
    await page.getByLabel('Domeniu').fill('frizeria-test.ro');
    await page.getByLabel('Blueprint WaaS').selectOption('booking');
    await page.getByLabel('Email contact').fill('contact@frizeria-test.ro');
    await page.getByLabel('Tarif lunar (RON)').fill('300');
    await page.getByLabel('Ziua facturării').fill('10');
    await page.getByRole('button', { name: 'Creează clientul & licența' }).click();

    // The licence is shown once, with a copy button.
    const license = page.getByTestId('hub-license');
    await license.waitFor();
    const licenceText = (await license.innerText()).trim();
    assert.match(licenceText, /^vllora_live_[0-9a-f]{32}$/);
    await page.getByRole('button', { name: 'Copiază' }).first().click();

    // The table shows the client, its type and the kill-switch.
    const row = page.getByRole('row').filter({ hasText: 'Frizeria Test SRL' });
    await row.waitFor();
    // The pill uppercases the blueprint name, so the label is matched in the
    // case it is rendered in.
    assert.match(await row.innerText(), /PROGRAMĂRI/);
    assert.match(await row.innerText(), /300,00/);

    // Suspending is a kill-switch: the switch turns off, and the SSO button turns
    // off with it.
    await row.getByRole('switch').click();
    await page.getByRole('status').filter({ hasText: 'a fost suspendat' }).waitFor();
    const suspended = page.getByRole('row').filter({ hasText: 'Frizeria Test SRL' });
    assert.match(await suspended.innerText(), /SUSPENDAT/);
    assert.equal(
      await suspended
        .getByRole('button', { name: 'Administrează Site (Super Admin SSO)' })
        .isDisabled(),
      true,
    );
    // The CMS editor must not be offered while the client has no site yet.
    assert.equal(
      await suspended
        .getByRole('button', { name: 'Deschide Editorul Vizual (CMS)' })
        .isDisabled(),
      true,
    );
    await suspended.getByRole('switch').click();
    await page.getByRole('status').filter({ hasText: 'a fost reactivat' }).waitFor();

    // Once the site exists in the portal, the CMS button is a plain link to the
    // master dashboard's editor for exactly this tenant.
    await activeRow().getByRole('button', { name: 'Creează site în portal' }).click();
    await page.getByRole('status').filter({ hasText: 'Site creat în portal' }).waitFor();
    assert.match(
      (await activeRow()
        .getByRole('link', { name: 'Deschide Editorul Vizual (CMS)' })
        .getAttribute('href')) ?? '',
      /^\/admin\/\?editSite=site_[0-9a-f]{24}&view=cms$/,
    );

    // The SSO button opens a real /admin link in a new tab. A real popup would
    // need DNS for a client domain (and CI may have no network at all), so
    // window.open is captured instead: what the hub owns is the exact URL it
    // hands to the browser.
    await page.evaluate(() => {
      const opened = [];
      Object.defineProperty(window, 'open', {
        configurable: true,
        value: (url) => {
          opened.push(String(url));
          return { focus() {} };
        },
      });
      window.__opened = opened;
    });
    const active = activeRow();
    await active
      .getByRole('button', { name: 'Administrează Site (Super Admin SSO)' })
      .click();
    await page
      .getByRole('status')
      .filter({ hasText: 'Link SSO generat pentru frizeria-test.ro' })
      .waitFor();
    const opened = await page.evaluate(() => window.__opened ?? []);
    assert.equal(opened.length, 1, 'exactly one SSO tab must be opened');
    const ssoUrl = new URL(opened[0]);
    assert.equal(ssoUrl.protocol, 'https:');
    assert.equal(ssoUrl.hostname, 'frizeria-test.ro');
    assert.equal(ssoUrl.pathname, '/admin');
    // The token is a signed pair: payload.signature.
    assert.match(ssoUrl.searchParams.get('vllora_token') ?? '', /^[\w-]+\.[\w-]+$/);

    // Billing and alerts are reachable and explain their empty state.
    await page.getByRole('button', { name: 'WaaS Billing & SAGA' }).click();
    await page.getByTestId('invoice-run').waitFor();
    await page.getByText('Nu există facturi emise.').waitFor();
    await page.getByRole('button', { name: 'Uptime & API Alerts' }).click();
    await page.getByText(/Nicio alertă/).waitFor();

    // The dashboard is usable on a phone, like the rest of the product. Under
    // `lg` the 224px sidebar slides away, so the menu is opened first — the
    // navigation is never hidden behind a gesture.
    for (const [width, height] of [
      [320, 640],
      [768, 1024],
    ]) {
      await page.setViewportSize({ width, height });
      const menu = page.getByRole('button', { name: 'Deschide meniul' });
      if (await menu.isVisible()) await menu.click();
      await page.getByRole('button', { name: 'Tenanți & Site-uri' }).click();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      assert.ok(overflow <= 1, `hub overflow at ${width}: ${overflow}`);
    }

    // Logging out returns to the login screen and the hub API refuses again.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId('hub-logout').click();
    await page.getByRole('heading', { name: 'Bine ai revenit' }).waitFor();
    // The login screen remembers a reason from the URL once, in an effect that
    // clears the address bar; `waitFor` above can be satisfied by the first
    // render, whose cleanup would then destroy the context mid-evaluate. Settle
    // the screen (login form interactive) before touching the page again.
    await page.getByRole('button', { name: 'Intră în hub' }).waitFor();
    const after = await page.evaluate(async () => {
      const response = await fetch('/api/hub/auth/me');
      return response.status;
    });
    assert.equal(after, 401);
  },
);

// The deploy can run before the SESSIONS namespace exists (see wrangler.jsonc).
// In that state the hub must say what is missing instead of offering a login
// form that cannot succeed.
test(
  'Chromium: hub neconfigurat — spune ce lipsește, fără formular de login',
  { timeout: 90000 },
  async (t) => {
    const env = await runtime({ kvNamespaces: { SESSIONS: null } });
    t.after(() => env.close());
    const browser = await launchChromium();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`http://localhost:${env.port}/hub/`);
    const note = page.getByRole('alert');
    await note.waitFor();
    assert.match(await note.innerText(), /nu este configurat/);
    assert.equal(await page.getByRole('button', { name: 'Intră în hub' }).count(), 0);
  },
);

// The Google button only exists once the server has the variables: it is a link
// to the real start route, and without configuration it is simply absent rather
// than a button that fails.
test(
  'Chromium: hub login — butonul Google apare doar când este configurat',
  { timeout: 90000 },
  async (t) => {
    const env = await runtime({
      bindings: {
        GOOGLE_CLIENT_ID: 'google-client-id',
        GOOGLE_CLIENT_SECRET: 'google-secret',
      },
    });
    t.after(() => env.close());
    const browser = await launchChromium();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`http://localhost:${env.port}/hub/`);
    const social = page.getByTestId('hub-social');
    await social.waitFor();
    const google = social.getByRole('link', { name: 'Continuă cu Google' });
    assert.equal(await google.getAttribute('href'), '/api/oauth/start/google');
    // The password door is untouched.
    assert.equal(await page.getByRole('button', { name: 'Intră în hub' }).count(), 1);
  },
);

test(
  'Chromium: hub login — motivul refuzului Google vine din codul URL-ului',
  { timeout: 90000 },
  async (t) => {
    const env = await runtime();
    t.after(() => env.close());
    const browser = await launchChromium();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`http://localhost:${env.port}/hub/?oauth_error=email_not_allowed`);
    const alert = page.getByRole('alert');
    await alert.waitFor();
    assert.match(await alert.innerText(), /nu are acces la acest hub/);
    assert.equal(await page.getByTestId('hub-social').count(), 0);
  },
);
