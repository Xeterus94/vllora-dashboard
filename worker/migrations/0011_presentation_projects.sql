-- A third kind of project: a presentation site (services and contact, no cart
-- and no calendar). SQLite cannot widen a CHECK constraint in place, so the
-- three hub tables are rebuilt in an order that keeps the foreign keys happy:
-- the children are rebuilt first, so the old `clients` can be dropped without
-- its ON DELETE CASCADE firing, and every row is copied before its table goes.

CREATE TABLE clients_new (
  id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL,
  cui TEXT,
  reg_com TEXT,
  address TEXT,
  contact_name TEXT,
  contact_email TEXT,
  store_domain TEXT NOT NULL UNIQUE,
  project_type TEXT NOT NULL DEFAULT 'booking' CHECK (project_type IN ('ecommerce','booking','prezentare')),
  license_key TEXT NOT NULL UNIQUE,
  monthly_fee REAL NOT NULL DEFAULT 0,
  billing_day INTEGER NOT NULL DEFAULT 1 CHECK (billing_day BETWEEN 1 AND 28),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  site_id TEXT REFERENCES sites(id) ON DELETE SET NULL,
  license_hash TEXT NOT NULL UNIQUE,
  license_hint TEXT NOT NULL DEFAULT '',
  last_ping INTEGER,
  created_at INTEGER NOT NULL
);
INSERT INTO clients_new(id,company_name,cui,reg_com,address,contact_name,contact_email,store_domain,project_type,license_key,monthly_fee,billing_day,status,site_id,license_hash,license_hint,last_ping,created_at)
  SELECT id,company_name,cui,reg_com,address,contact_name,contact_email,store_domain,project_type,license_key,monthly_fee,billing_day,status,site_id,license_hash,license_hint,last_ping,created_at FROM clients;

CREATE TABLE agency_invoices_new (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients_new(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL,
  amount REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','paid')),
  pdf_r2_key TEXT,
  oblio_series TEXT,
  oblio_number TEXT,
  oblio_url TEXT,
  issued_at INTEGER NOT NULL,
  paid_at INTEGER,
  UNIQUE (client_id, invoice_number)
);
INSERT INTO agency_invoices_new SELECT * FROM agency_invoices;
DROP TABLE agency_invoices;

CREATE TABLE store_alerts_new (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients_new(id) ON DELETE CASCADE,
  alert_type TEXT NOT NULL,
  message TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
INSERT INTO store_alerts_new SELECT * FROM store_alerts;
DROP TABLE store_alerts;

-- Nothing references `clients` any more, so this drop cannot cascade.
DROP TABLE clients;
-- Renaming the parent first rewrites the children's REFERENCES to `clients`.
ALTER TABLE clients_new RENAME TO clients;
ALTER TABLE agency_invoices_new RENAME TO agency_invoices;
ALTER TABLE store_alerts_new RENAME TO store_alerts;

CREATE INDEX clients_site ON clients(site_id);
CREATE INDEX clients_status ON clients(status);
CREATE INDEX agency_invoices_status ON agency_invoices(status, issued_at);
-- One open alert per kind per client: a site that reports the same error on
-- every ping must not flood the list. The partial index is the deduplication.
CREATE UNIQUE INDEX store_alerts_open ON store_alerts(client_id, alert_type)
  WHERE resolved=0;
