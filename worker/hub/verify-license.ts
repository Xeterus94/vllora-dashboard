import { equal, fail, hash, json, random, stmt, type Ctx } from '../core';
import { licensePattern, type LicenseState } from '../../shared/hub';

// Called by the client's own site (a Worker or Pages Function) on boot:
//   POST /api/public/verify-license
//   Authorization: Bearer vllora_live_<32 hex>
//   { "errors": [{ "type": "payment_gateway", "message": "..." }] }
// The answer is deliberately small: the site only needs to know whether it may
// run, and the agency needs the ping (last_ping) and the errors (store_alerts).
const MAX_ALERTS = 10;

type AlertInput = { type: string; message: string };

const normalizeAlerts = (value: unknown): AlertInput[] => {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, MAX_ALERTS)
    .flatMap((raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
      const { type, message } = raw as Record<string, unknown>;
      if (typeof type !== 'string' || typeof message !== 'string') return [];
      const cleanType = type.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '_');
      const cleanMessage = message.trim().slice(0, 500);
      return cleanType && cleanMessage
        ? [{ type: cleanType.slice(0, 40), message: cleanMessage }]
        : [];
    });
};

const respond = (status: LicenseState, extra: Record<string, unknown> = {}) => ({
  status,
  checked_at: Date.now(),
  ...extra,
});

export async function verifyLicense(c: Ctx) {
  // A license check is a machine-to-machine call: no cookie, no origin check.
  const header = c.req.header('Authorization') || '';
  const key = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!licensePattern.test(key))
    return fail(401, 'Licență lipsă sau invalidă.');

  const row = await stmt(
    c.env,
    `SELECT c.id,c.status,c.site_id,c.last_ping,s.status AS site_status
     FROM clients c LEFT JOIN sites s ON s.id=c.site_id
     WHERE c.license_hash=?`,
    await hash(key),
  ).first<{
    id: string;
    status: LicenseState;
    site_id: string | null;
    site_status: string | null;
    last_ping: number | null;
  }>();
  // An unknown key is a 200 with status "unknown": the site must degrade to its
  // own fallback instead of crashing on an exception from the agency.
  if (!row) return c.json(respond('unknown'));

  const suspended =
    row.status === 'suspended' || row.site_status === 'suspended';
  if (suspended) return c.json(respond('suspended'), 403);

  // Body is optional: a plain ping is enough to keep last_ping fresh.
  let body: Record<string, unknown> = {};
  try {
    body = await json(c, 16 * 1024);
  } catch {
    body = {};
  }
  const alerts = normalizeAlerts(body.errors ?? body.alerts);
  const now = Date.now();

  await stmt(
    c.env,
    'UPDATE clients SET last_ping=? WHERE id=?',
    now,
    row.id,
  ).run();

  // The partial unique index (client_id, alert_type) WHERE resolved=0 dedupes:
  // the same error on every ping updates the message instead of adding a row.
  for (const alert of alerts)
    await stmt(
      c.env,
      `INSERT INTO store_alerts(id,client_id,alert_type,message,resolved,created_at)
       VALUES(?,?,?,?,0,?)
       ON CONFLICT(client_id,alert_type) WHERE resolved=0
       DO UPDATE SET message=excluded.message,created_at=excluded.created_at`,
      `alt_${random(10)}`,
      row.id,
      alert.type,
      alert.message,
      now,
    ).run();

  return c.json(
    respond('active', {
      // A short cache lets the site avoid a check on every request without
      // delaying a kill-switch by more than two minutes.
      cache_seconds: 120,
      alerts_accepted: alerts.length,
    }),
  );
}

// Kept for the tests: the same comparison the auth route uses.
export const sameKey = equal;
