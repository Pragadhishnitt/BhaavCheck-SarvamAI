BEGIN;
-- The runtime can read prompts but never the owner answer sheet.
CREATE TABLE IF NOT EXISTS listening_banks (
 id text PRIMARY KEY, language text NOT NULL, created_at double precision NOT NULL,
 prompts text NOT NULL, owner_keys text NOT NULL
);
CREATE INDEX IF NOT EXISTS listening_banks_by_language ON listening_banks(language,created_at);
CREATE TABLE IF NOT EXISTS listening_links (
 id text PRIMARY KEY, digest text NOT NULL UNIQUE,
 bank text NOT NULL REFERENCES listening_banks(id), created_at double precision NOT NULL,
 expires double precision NOT NULL, revoked boolean NOT NULL DEFAULT FALSE,
 CHECK(expires>created_at)
);
CREATE INDEX IF NOT EXISTS listening_links_by_bank ON listening_links(bank,created_at);
CREATE TABLE IF NOT EXISTS listening_answers (
 invitation text NOT NULL REFERENCES listening_links(id), position integer NOT NULL CHECK(position BETWEEN 0 AND 7),
 delivered_at double precision, answer text, clear boolean, note text, decided_at double precision,
 PRIMARY KEY(invitation,position),
 CHECK ((decided_at IS NULL AND answer IS NULL AND clear IS NULL AND note IS NULL)
 OR (decided_at IS NOT NULL AND delivered_at IS NOT NULL AND decided_at>=delivered_at
 AND clear IS NOT NULL AND note IS NOT NULL AND length(note)<=300 AND
 ((clear AND answer IS NOT NULL AND length(answer) BETWEEN 1 AND 9)
 OR (NOT clear AND length(trim(note))>0))))
);
ALTER TABLE listening_banks ENABLE ROW LEVEL SECURITY;
ALTER TABLE listening_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE listening_answers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON listening_banks,listening_links,listening_answers FROM PUBLIC;
COMMIT;
