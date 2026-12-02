import { Hono } from 'hono';
import { all, audit, fail, json, required, stmt, type Bindings } from '../core';
import type { HubAlert } from '../../shared/hub';
import { requireHub } from './auth';

type Row = {
  id: string;
  client_id: string;
  client_name: string;
  alert_type: string;
  message: string;
  resolved: number;
  created_at: number;
};

const select = `SELECT a.*,c.company_name AS client_name FROM store_alerts a
JOIN clients c ON c.id=a.client_id`;

const view = (row: Row): HubAlert => ({
  id: row.id,
  client_id: row.client_id,
  client_name: row.client_name,
  alert_type: row.alert_type,
  message: row.message,
  resolved: Boolean(row.resolved),
  created_at: row.created_at,
});

export const hubAlerts = new Hono<Bindings>();

hubAlerts.get('/alerts', async (c) => {
  await requireHub(c);
  const rows = await all<Row>(
    c.env,
    `${select} ORDER BY a.resolved ASC,a.created_at DESC LIMIT 200`,
  );
  return c.json({ alerts: rows.map(view) });
});

hubAlerts.post('/alerts/:id/resolve', async (c) => {
  const session = await requireHub(c);
  const body = await json(c, 4096).catch(() => ({}) as Record<string, unknown>),
    resolve = body.resolved === undefined ? true : Boolean(body.resolved);
  const id = c.req.param('id');
  const row = required(
    await stmt(c.env, `${select} WHERE a.id=?`, id).first<Row>(),
    'Alerta nu există.',
  );
  // Reopening keeps its original creation time, but it becomes the open alert
  // for its type again, which the partial unique index enforces.
  await c.env.DB.batch([
    stmt(
      c.env,
      'UPDATE store_alerts SET resolved=?,resolved_at=? WHERE id=?',
      resolve ? 1 : 0,
      resolve ? Date.now() : null,
      id,
    ),
    audit(
      c.env,
      resolve ? 'hub_alert_resolved' : 'hub_alert_reopened',
      session.email,
      null,
    ),
  ]);
  if (!resolve) return c.json({ alert: { ...view(row), resolved: false } });
  return c.json({
    alert: { ...view(row), resolved: true },
    // The operator may still want the row, so it is not deleted.
    client_name: row.client_name,
  });
});

hubAlerts.delete('/alerts/:id', async (c) => {
  const session = await requireHub(c);
  const id = c.req.param('id');
  required(
    await stmt(c.env, 'SELECT id FROM store_alerts WHERE id=?', id).first(),
    'Alerta nu există.',
  );
  await c.env.DB.batch([
    stmt(c.env, 'DELETE FROM store_alerts WHERE id=?', id),
    audit(c.env, 'hub_alert_deleted', session.email, null),
  ]);
  return c.body(null, 204);
});

// The operator's trail. It is written by every hub mutation (see `audit(...)`
// calls), so reading it is how the sidebar says "someone rotated a licence an
// hour ago" without keeping a second log.
const activityLabels: Record<string, string> = {
  hub_client_created: 'Client nou adăugat',
  hub_client_updated: 'Client actualizat',
  hub_client_deleted: 'Client șters',
  hub_client_suspended: 'Kill-switch: client suspendat',
  hub_client_resumed: 'Client reactivat',
  hub_license_rotated: 'Licență rotită',
  hub_license_revealed: 'Licență dezvăluită',
  hub_client_provisioned: 'Site creat în portal',
  hub_site_provisioned: 'Site creat în portal',
  hub_client_linked: 'Client legat de un site existent',
  hub_invoice_issued: 'Factură emisă în Oblio',
  hub_invoice_paid: 'Factură marcată încasată',
  hub_alert_resolved: 'Alertă rezolvată',
  hub_alert_reopened: 'Alertă redeschisă',
  hub_alert_deleted: 'Alertă ștearsă',
};

hubAlerts.get('/activity', async (c) => {
  await requireHub(c);
  const rows = await all<{
    id: number;
    action: string;
    actor_id: string | null;
    site_id: string | null;
    at: number;
  }>(
    c.env,
    "SELECT id,action,actor_id,site_id,at FROM audit_log WHERE action LIKE 'hub\\_%' ESCAPE '\\' ORDER BY at DESC,id DESC LIMIT 12",
  );
  return c.json({
    activity: rows.map((row) => ({
      id: row.id,
      action: row.action,
      label: activityLabels[row.action] ?? row.action.replace(/^hub_/, '').replace(/_/g, ' '),
      actor: row.actor_id,
      site_id: row.site_id,
      at: row.at,
    })),
  });
});

// The drawer's one read: the client's own trail plus its alerts, so a row can
// be opened without a second page that would have to re-query everything.
hubAlerts.get('/clients/:id/activity', async (c) => {
  await requireHub(c);
  const id = c.req.param('id');
  const client = await stmt(
    c.env,
    'SELECT id,site_id FROM clients WHERE id=?',
    id,
  ).first<{ id: string; site_id: string | null }>();
  if (!client) return fail(404, 'Clientul nu există.');
  const rows = await all<{
    id: number;
    action: string;
    actor_id: string | null;
    at: number;
  }>(
    c.env,
    client.site_id
      ? "SELECT id,action,actor_id,at FROM audit_log WHERE action LIKE 'hub\\_%' ESCAPE '\\' AND site_id=? ORDER BY at DESC,id DESC LIMIT 20"
      : "SELECT id,action,actor_id,at FROM audit_log WHERE action LIKE 'hub\\_%' ESCAPE '\\' AND actor_id IS NOT NULL AND site_id IS NULL ORDER BY at DESC,id DESC LIMIT 6",
    ...(client.site_id ? [client.site_id] : []),
  );
  return c.json({
    activity: rows.map((row) => ({
      id: row.id,
      action: row.action,
      label:
        activityLabels[row.action] ??
        row.action.replace(/^hub_/, '').replace(/_/g, ' '),
      actor: row.actor_id,
      site_id: client.site_id,
      at: row.at,
    })),
  });
});
