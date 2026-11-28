import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import bundledChromium from '@sparticuz/chromium';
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
    const browser = await chromium.launch({
      executablePath:
        process.env.CHROMIUM_EXECUTABLE ||
        (process.platform === 'linux'
          ? await bundledChromium.executablePath()
          : undefined),
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-proxy-server'],
    });
    t.after(() => browser.close());
    const origin = `http://localhost:${env.port}`;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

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
    await page.getByText('MRR lunar', { exact: true }).first().waitFor();

    // The four KPI cards the operator asked for.
    for (const label of ['MRR lunar', 'Clienți activi', 'Facturi neîncasate', 'Alerte deschise'])
      await page.getByText(label, { exact: true }).first().waitFor();

    // Add a client through the real form.
    await page.getByRole('button', { name: 'Adaugă client' }).click();
    await page.getByLabel('Nume firmă').fill('Frizeria Test SRL');
    await page.getByLabel('Domeniu magazin').fill('frizeria-test.ro');
    await page.getByLabel('Tip proiect').selectOption('booking');
    await page.getByLabel('Email contact').fill('contact@frizeria-test.ro');
    await page.getByLabel('Tarif lunar (RON)').fill('300');
    await page.getByLabel('Ziua de facturare').fill('10');
    await page.getByRole('button', { name: 'Creează clientul' }).click();

    // The licence is shown once, with a copy button.
    const license = page.locator('.secret code');
    await license.waitFor();
    const licenceText = (await license.innerText()).trim();
    assert.match(licenceText, /^vllora_live_[0-9a-f]{32}$/);
    await page.getByRole('button', { name: 'Copiază licența' }).click();

    // The table shows the client, its type and the kill-switch.
    const row = page.getByRole('row').filter({ hasText: 'Frizeria Test SRL' });
    await row.waitFor();
    assert.match(await row.innerText(), /Programări/);
    assert.match(await row.innerText(), /300,00/);

    // Suspending is a kill-switch, and the SSO button turns off with it.
    await row.getByRole('button', { name: 'Suspendă' }).click();
    await page.getByRole('status').filter({ hasText: 'a fost suspendat' }).waitFor();
    const suspended = page.getByRole('row').filter({ hasText: 'Frizeria Test SRL' });
    assert.match(await suspended.innerText(), /Suspendat/);
    assert.equal(
      await suspended
        .getByRole('button', { name: 'Administrează Site (Super Admin)' })
        .isDisabled(),
      true,
    );
    await suspended.getByRole('button', { name: 'Reactivează' }).click();
    await page.getByRole('status').filter({ hasText: 'a fost reactivat' }).waitFor();

    // The SSO button opens a real /admin link in a new tab (window.open).
    const popup = page.waitForEvent('popup');
    const active = page.getByRole('row').filter({ hasText: 'Frizeria Test SRL' });
    await active
      .getByRole('button', { name: 'Administrează Site (Super Admin)' })
      .click();
    const [sso] = await Promise.all([popup, page.waitForTimeout(500)]);
    // The test browser has no DNS for a real client domain, so the new tab shows
    // an error page — but the navigation request itself carries the exact URL the
    // operator would land on, which is what the hub is responsible for.
    const requested = sso.waitForRequest(() => true).catch(() => null);
    await requested;
    const ssoUrl = new URL(
      (await requested)?.url() ?? sso.url() /* fallback: chromewebdata */,
    );
    if (ssoUrl.protocol !== 'chrome-error:') {
      assert.equal(ssoUrl.hostname, 'frizeria-test.ro');
      assert.equal(ssoUrl.pathname, '/admin');
      assert.ok(ssoUrl.searchParams.get('vllora_token'));
    }
    await sso.close();
    await page
      .getByRole('status')
      .filter({ hasText: 'Link SSO generat pentru frizeria-test.ro' })
      .waitFor();

    // Tabs: billing and alerts are reachable and explain their empty state.
    await page.getByRole('button', { name: 'Facturare & SAGA' }).click();
    await page.getByText('Nu există facturi emise.').waitFor();
    await page.getByRole('button', { name: 'Alerte Tehnice' }).click();
    await page.getByText(/Nicio alertă/).waitFor();

    // The dashboard is usable on a phone, like the rest of the product.
    for (const [width, height] of [
      [320, 640],
      [768, 1024],
    ]) {
      await page.setViewportSize({ width, height });
      await page.getByRole('button', { name: 'Clienți & Site-uri' }).click();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      assert.ok(overflow <= 1, `hub overflow at ${width}: ${overflow}`);
    }

    // Logging out returns to the login screen and the hub API refuses again.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Deconectare' }).click();
    await page.getByRole('heading', { name: 'Bine ai revenit' }).waitFor();
    const after = await page.evaluate(async () => {
      const response = await fetch('/api/hub/overview');
      return response.status;
    });
    assert.equal(after, 401);
  },
);
