import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';

export const masterPassword = 'MasterPass!2026';
export const clientPassword = 'ClientPass!2026';
export const bootstrapToken = 'local-fixture-bootstrap-2026';
export const hubEmail = 'office@vllora.test';
export const hubPassword = 'HubPass!2026-owner';
// Must be at least 32 characters: it signs SSO links and encrypts licences.
export const hubSecret = 'local-fixture-master-secret-0123456789abcdef';
export const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/zCwAAAAASUVORK5CYII=',
  'base64',
);
export const webp = Buffer.from(
  'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAUAiJaQAA3AA/v050AA=',
  'base64',
);
export async function runtime({ bindings = {}, outbound, kvNamespaces } = {}) {
  const received = [];
  let rejectEmail = false;
  const mail = async (request) => {
    if (new URL(request.url).hostname !== 'mock-email.example.com')
      return new Response(null, { status: 502 });
    received.push(await request.json());
    return new Response('{}', {
      status: rejectEmail ? 500 : 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const { outputFiles } = await build({
    entryPoints: ['worker/index.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    // Local workerd doesn't enforce this production Web Crypto limit.
    banner: {
      js: `
      const nativeDeriveBits = crypto.subtle.deriveBits.bind(crypto.subtle);
      Object.defineProperty(crypto.subtle, 'deriveBits', {
        value(algorithm, key, length) {
          if (algorithm?.name === 'PBKDF2' && algorithm.iterations > 100_000)
            throw new DOMException('PBKDF2 iteration limit exceeded', 'NotSupportedError');
          return nativeDeriveBits(algorithm, key, length);
        },
      });
    `,
    },
  });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: outputFiles[0].text,
      compatibilityDate: '2026-01-01',
      host: '127.0.0.1',
      port: 0,
      d1Databases: { DB: 'test-backoffice' },
      durableObjects: {
        PASSWORD_KDF: { className: 'PasswordKdf', useSQLite: true },
      },
      r2Buckets: { MEDIA: 'test-media' },
      // A test can drop a namespace (pass null) to reproduce a deployment that
      // ran before the operator provisioned it.
      kvNamespaces: Object.entries({
        BRAND_CACHE: 'test-branding',
        // The agency hub keeps its sessions in KV, so it needs its own namespace.
        SESSIONS: 'test-hub-sessions',
        ...kvNamespaces,
      }).reduce((all, [name, value]) => (value ? { ...all, [name]: value } : all), {}),
      bindings: {
        ENVIRONMENT: 'development',
        APP_ORIGIN: 'http://localhost',
        BOOTSTRAP_TOKEN: bootstrapToken,
        TRACK_SALT: 'local-test-visitor-salt',
        RESEND_API_KEY: 'mock',
        EMAIL_FROM: 'Test <noreply@example.com>',
        DEV_EMAIL_API_URL: 'https://mock-email.example.com/emails',
        // Vllora Studio · Master Agency Hub fixtures.
        ADMIN_EMAIL: hubEmail,
        ADMIN_PASSWORD: hubPassword,
        VLLORA_MASTER_SECRET: hubSecret,
        ...bindings,
      },
      // A custom handler receives the email recorder as its second argument, so
      // a test can answer its own hosts without losing the mail fixture. With
      // no custom handler the recorder answers every request itself.
      outboundService: (request) =>
        (
          outbound
            ? outbound(request, mail)
            : mail(request)
        ).then((answer) => answer ?? new Response(null, { status: 502 })),
      serviceBindings: {
        ASSETS: async (request) => {
          const pathname = new URL(request.url).pathname;
          const root = resolve('dist-portal'),
            path = resolve(root, '.' + pathname);
          if (!path.startsWith(root + '/'))
            return new Response(null, { status: 404 });
          try {
            if (!(await stat(path)).isFile())
              return new Response(null, { status: 404 });
            const type = path.endsWith('.css')
              ? 'text/css'
              : path.endsWith('.js')
                ? 'application/javascript'
                : path.endsWith('.woff2')
                  ? 'font/woff2'
                  : path.endsWith('.wasm')
                    ? 'application/wasm'
                    : path.endsWith('.svg')
                      ? 'image/svg+xml'
                      : 'text/html';
            return new Response(
              request.method === 'HEAD' ? null : await readFile(path),
              { headers: { 'Content-Type': type } },
            );
          } catch {
            return new Response(null, { status: 404 });
          }
        },
      },
    }),
  );
  try {
    const port = (await mf.ready).port,
      db = await mf.getD1Database('DB');
    const schema = await readFile('worker/schema.sql', 'utf8');
    await db.batch(
      schema
        .trim()
        .split(/;\n(?=(?:CREATE|ALTER|INSERT|UPDATE))/)
        .map((sql) => db.prepare(sql)),
    );
    return {
      mf,
      db,
      port,
      received,
      rejectEmail: (value) => {
        rejectEmail = value;
      },
      close: () => mf.dispose(),
    };
  } catch (e) {
    await mf.dispose();
    throw e;
  }
}
export async function call(
  mf,
  base,
  path,
  { method = 'GET', cookie, headers = {}, body } = {},
) {
  const url = new URL(path, base),
    form = body instanceof FormData;
  const multipart = form ? new Response(body) : null;
  const response = await mf.dispatchFetch(url.href, {
    method,
    redirect: 'manual',
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined
        ? {}
        : {
            'Content-Type':
              multipart?.headers.get('content-type') ?? 'application/json',
          }),
      ...headers,
    },
    // A string body is sent as it is: form_post callbacks (Apple) are urlencoded
    // and must not be JSON-stringified on the way out.
    body:
      body === undefined
        ? undefined
        : multipart
          ? Buffer.from(await multipart.arrayBuffer())
          : typeof body === 'string'
            ? body
            : JSON.stringify(body),
  });
  const contents = await response.text(),
    json = response.headers.get('content-type')?.includes('application/json')
      ? JSON.parse(contents)
      : null;
  return {
    status: response.status,
    headers: response.headers,
    contents,
    json,
    cookie: response.headers.get('set-cookie')?.split(';')[0],
  };
}
