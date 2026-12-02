import { audit, hash, random, stmt, type Ctx } from '../core';

// Bridge between the hub's commercial registry and the portal's tenants. Both
// directions are explicit operations, never a side effect of an edit:
//   • provision — create the portal site + client account for a hub client;
//   • link      — attach a hub client to a site that already exists.
// Without this, the SSO link would point at a domain the portal does not know,
// and "Administrează site" would open a 404.

type SiteRow = { id: string; status: string; domain: string };

const findSite = (c: Ctx, domain: string) =>
  stmt(
    c.env,
    "SELECT id,status,domain FROM sites WHERE domain=? AND status!='deleting'",
    domain,
  ).first<SiteRow>();

export async function linkClient(c: Ctx, clientId: string) {
  const client = await stmt(
    c.env,
    'SELECT id,store_domain,project_type FROM clients WHERE id=?',
    clientId,
  ).first<{ id: string; store_domain: string; project_type: string }>();
  if (!client) return { status: 'missing' as const };
  const site = await findSite(c, client.store_domain);
  if (!site) return { status: 'no_site' as const };
  await stmt(c.env, 'UPDATE clients SET site_id=? WHERE id=?', site.id, clientId).run();
  return { status: 'linked' as const, site_id: site.id };
}

export async function provisionClient(
  c: Ctx,
  clientId: string,
  actor: string,
) {
  const client = await stmt(
    c.env,
    `SELECT id,company_name,store_domain,project_type,contact_email,contact_name,cui,reg_com,address
     FROM clients WHERE id=?`,
    clientId,
  ).first<{
    id: string;
    company_name: string;
    store_domain: string;
    project_type: string;
    contact_email: string | null;
    contact_name: string | null;
    cui: string | null;
    reg_com: string | null;
    address: string | null;
  }>();
  if (!client) return { status: 'missing' as const };
  const existing = await findSite(c, client.store_domain);
  if (existing) {
    await stmt(
      c.env,
      'UPDATE clients SET site_id=? WHERE id=?',
      existing.id,
      clientId,
    ).run();
    return { status: 'already' as const, site_id: existing.id };
  }
  const siteId = `site_${random(12)}`,
    // The hub project type decides the portal blueprint: a presentation client
    // must not be provisioned as a booking site.
    siteType =
      client.project_type === 'ecommerce'
        ? 'ecommerce'
        : client.project_type === 'prezentare'
          ? 'presentation'
          : 'appointments',
    now = Date.now();
  // The portal account is created without a usable password: the operator sets
  // one from the master dashboard, exactly like any other client account.
  const userId = `usr_${random(12)}`,
    username = client.store_domain
      .replace(/^www\./, '')
      .split('.')[0]
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 24) || `client${now}`;
  await c.env.DB.batch([
    stmt(
      c.env,
      `INSERT INTO sites(id,domain,portal_host,name,plan,status,tracking_token,created_at,suspended_at,brand_source,primary_color,secondary_color,accent_color,scheme,site_type)
       VALUES(?,?,?,?,?,'active',?,?,NULL,'default','#6b1c2e','#d6b46c','#f6e6bc','light',?)`,
      siteId,
      client.store_domain,
      null,
      client.company_name,
      'Standard',
      random(24),
      now,
      siteType,
    ),
    stmt(c.env, 'INSERT INTO site_hosts(host,site_id) VALUES(?,?)', client.store_domain, siteId),
    stmt(
      c.env,
      `INSERT INTO users(id,username,name,email,role,client_id,password_hash,must_change_password,created_at,permissions)
       VALUES(?,?,?,?,'client_admin',?,?,1,?,NULL)`,
      userId,
      username,
      client.company_name,
      client.contact_email,
      siteId,
      // An unusable hash: no password matches it, and the operator must issue a
      // temporary password from the master dashboard.
      `disabled:${await hash(random(24))}`,
      now,
    ),
    stmt(c.env, 'UPDATE clients SET site_id=? WHERE id=?', siteId, clientId),
    audit(c.env, 'hub_client_provisioned', actor, siteId),
  ]);
  return { status: 'created' as const, site_id: siteId, username };
}
