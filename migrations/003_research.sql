BEGIN;
CREATE TABLE IF NOT EXISTS review_invites (
 digest text PRIMARY KEY, language text NOT NULL, expires double precision NOT NULL,
 revoked boolean NOT NULL DEFAULT FALSE, created_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS review_items (
 invite text REFERENCES review_invites(digest), kind text NOT NULL CHECK(kind IN ('draft','clip')),
 target text NOT NULL, revision integer NOT NULL, decision text CHECK(decision IN ('approved','revise')),
 note text, decided_at double precision, PRIMARY KEY(invite,kind,target)
);
CREATE INDEX IF NOT EXISTS decisions_by_target ON review_items(kind,target,revision);
CREATE TABLE IF NOT EXISTS study_sources (
 id text PRIMARY KEY, original text NOT NULL, language text NOT NULL, reference_text text NOT NULL,
 confirmed boolean DEFAULT FALSE NOT NULL, revision integer DEFAULT 1 NOT NULL, created_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS study_drafts (
 id text PRIMARY KEY, group_id text NOT NULL REFERENCES study_sources(id), language text NOT NULL,
 wording text NOT NULL, back_translation text NOT NULL, revision integer DEFAULT 1 NOT NULL,
 english_reviewed boolean DEFAULT FALSE NOT NULL, native_reviewed boolean DEFAULT FALSE NOT NULL,
 unique(group_id,language)
);
CREATE TABLE IF NOT EXISTS study_versions (
 draft_id text REFERENCES study_drafts(id), revision integer NOT NULL, wording text NOT NULL,
 reference_text text NOT NULL, back_translation text NOT NULL, PRIMARY KEY(draft_id,revision)
);
CREATE TABLE IF NOT EXISTS text_cues (
 language text, sentence text, prediction text NOT NULL, probabilities text NOT NULL,
 PRIMARY KEY(language,sentence)
);
CREATE TABLE IF NOT EXISTS scenes (
 id text PRIMARY KEY, title text NOT NULL, language text NOT NULL, created_at text NOT NULL,
 audio_id text, selected text
);
CREATE TABLE IF NOT EXISTS experiment_details (
 experiment_id text PRIMARY KEY REFERENCES experiments(id), draft_id text REFERENCES study_drafts(id),
 revision integer, pair_group text, scene_id text REFERENCES scenes(id), line_order integer,
 speaker text, sentence_count integer NOT NULL, settings text NOT NULL, override_clip text REFERENCES clips(id),
 UNIQUE(scene_id,line_order)
);
CREATE TABLE IF NOT EXISTS product_requests (
 id text PRIMARY KEY, product text NOT NULL, target text NOT NULL, request_id text,
 created_at text NOT NULL, latency_ms integer NOT NULL, succeeded boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS study_releases (
 language text PRIMARY KEY, manifest text NOT NULL, updated_at text NOT NULL
);
ALTER TABLE review_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE text_cues ENABLE ROW LEVEL SECURITY;
ALTER TABLE scenes ENABLE ROW LEVEL SECURITY;
ALTER TABLE experiment_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_releases ENABLE ROW LEVEL SECURITY;
COMMIT;
