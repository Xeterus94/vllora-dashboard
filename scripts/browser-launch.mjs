import { chromium } from 'playwright';
import bundledChromium from '@sparticuz/chromium';

// Both browser suites unpack the same bundled Chromium into /tmp before
// launching it. Node's test runner starts one process per test file, so with
// the default concurrency the two suites extract and exec the binary at the
// same moment — one of them then fails with `spawn ETXTBSY` ("text file busy").
// `npm run test:ui` runs the files serially (`--test-concurrency=1`), and the
// short retry below keeps a single flaky exec from failing the whole run.
const BUSY = /ETXTBSY|Text file busy/i;

export async function launchChromium({ args = [], attempts = 5 } = {}) {
  const executablePath =
    process.env.CHROMIUM_EXECUTABLE ||
    (process.platform === 'linux' ? await bundledChromium.executablePath() : undefined);
  const options = {
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-proxy-server', ...args],
  };
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await chromium.launch(options);
    } catch (error) {
      if (attempt >= attempts || !BUSY.test(String(error?.message))) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
}
