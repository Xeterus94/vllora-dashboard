-- Integrările per site și subiectul acțiunii din audit. Stau într-o migrare
-- separată de 0012 ca fiecare pas să poată fi aplicat (și verificat) singur.
CREATE TABLE site_integrations (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'inactive'
    CHECK(status IN ('inactive','configured','active','error')),
  capabilities TEXT NOT NULL DEFAULT '[]',
  config TEXT NOT NULL DEFAULT '{}',
  secret_cipher TEXT,
  secret_hint TEXT NOT NULL DEFAULT '',
  last_error TEXT,
  updated_at INTEGER NOT NULL,
  UNIQUE (site_id, provider)
);
CREATE INDEX site_integrations_site ON site_integrations(site_id);

ALTER TABLE audit_log ADD COLUMN subject TEXT;
