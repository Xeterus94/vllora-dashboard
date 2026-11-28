-- Vllora Studio · Master Agency Hub.
-- A separate registry from `sites`: the hub owns the commercial relationship
-- (company, licence, fee, invoices, alerts), while the domain stays the tenant
-- host used by the client portal. `site_id` links the two once provisioned.

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL,
  cui TEXT,
  reg_com TEXT,
  address TEXT,
  contact_name TEXT,
  contact_email TEXT,
  store_domain TEXT NOT NULL UNIQUE,
  project_type TEXT NOT NULL DEFAULT 'booking' CHECK (project_type IN ('ecommerce','booking')),
  license_key TEXT NOT NULL UNIQUE,
  monthly_fee REAL NOT NULL DEFAULT 0,
  billing_day INTEGER NOT NULL DEFAULT 1 CHECK (billing_day BETWEEN 1 AND 28),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  -- The tenant this client owns; NULL until the domain is provisioned in the portal.
  site_id TEXT REFERENCES sites(id) ON DELETE SET NULL,
  -- `license_key` holds an AES-GCM envelope (see worker/hub/crypto.ts), not the
  -- raw key: the operator can still copy it, a database dump cannot. The digest
  -- is what the public endpoint looks up, so lookups never decrypt anything.
  license_hash TEXT NOT NULL UNIQUE,
  license_hint TEXT NOT NULL DEFAULT '',
  last_ping INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX clients_site ON clients(site_id);
CREATE INDEX clients_status ON clients(status);

CREATE TABLE agency_invoices (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL,
  amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','paid')),
  pdf_r2_key TEXT,
  -- Oblio identifiers, so the document can be reopened or collected later.
  oblio_series TEXT,
  oblio_number TEXT,
  oblio_url TEXT,
  issued_at INTEGER NOT NULL,
  paid_at INTEGER,
  UNIQUE (client_id, invoice_number)
);
CREATE INDEX agency_invoices_status ON agency_invoices(status, issued_at);

CREATE TABLE store_alerts (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  alert_type TEXT NOT NULL,
  message TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
-- One open alert per kind per client: a site that reports the same error on
-- every ping must not flood the list. The partial index is the deduplication.
CREATE UNIQUE INDEX store_alerts_open ON store_alerts(client_id, alert_type)
  WHERE resolved=0;
