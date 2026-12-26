BEGIN;
-- Studio owns these controls. The listener needs read access only.
-- Changing availability must never change the manifest or session identity.
CREATE TABLE IF NOT EXISTS study_publications (
    language text PRIMARY KEY REFERENCES study_releases(language),
    round_digest text NOT NULL CHECK (length(round_digest) = 64),
    paused boolean NOT NULL DEFAULT FALSE,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_at text NOT NULL
);
ALTER TABLE study_publications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON study_publications FROM PUBLIC;
COMMIT;
