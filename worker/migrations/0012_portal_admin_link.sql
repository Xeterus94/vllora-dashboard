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

-- (The integration table and audit_log.subject live in 0013_integrations.sql.)
