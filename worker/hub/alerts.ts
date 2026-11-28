import { Hono } from 'hono';
import { all, audit, json, required, stmt, type Bindings } from '../core';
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
