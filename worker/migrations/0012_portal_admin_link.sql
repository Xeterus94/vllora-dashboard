-- Portalul local al unui site (/admin) poate fi deschis în două feluri: cu contul
-- site-ului sau cu un link SSO emis de agenție. Sesiunile trebuie să rămână
-- distincte, ca auditul să spună cine a acționat, iar conturile de agenție să nu
-- treacă prin regula „schimbă parola" care există pentru clienți.
--
-- Sesiunile existente rămân 'client', deci comportamentul nu se schimbă pentru
-- nimeni după migrare. Coloana `actor` păstrează identitatea operatorului pentru
-- o sesiune de agenție (altfel s-ar pierde cine a intrat).
ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'client';
ALTER TABLE sessions ADD COLUMN actor TEXT;

-- Cine a fost autentificat la momentul acțiunii. `actor_id` există deja, dar
-- pentru sesiunile de agenție contul este al site-ului, nu al operatorului.
ALTER TABLE audit_log ADD COLUMN actor_label TEXT;

CREATE INDEX sessions_kind ON sessions(kind);

-- Integrări per site (curier, contabilitate, altele). Structura nu presupune
-- nimic despre API-ul furnizorului: `capabilities` și `config` sunt JSON liber,
-- completate de integrarea concretă. Secretele stau criptate (AES-GCM), nu în
-- `config`, și nu se întorc niciodată prin API.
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

-- Who changed an integration and who started an operation. `audit_log` keeps the
-- action; this table keeps the provider, so a findings report can answer
-- „when was SAGA last touched on this site".
ALTER TABLE audit_log ADD COLUMN subject TEXT;
