BEGIN;
CREATE TABLE IF NOT EXISTS listeners (
 id text PRIMARY KEY, study_language text NOT NULL, cohort text NOT NULL,
 nickname text NOT NULL, first_language text NOT NULL,
 device text NOT NULL CHECK(device IN ('headphones','speaker')),
 voice_professional boolean NOT NULL, created_at double precision NOT NULL,
 challenge_hash text UNIQUE NOT NULL, passed_check boolean NOT NULL DEFAULT FALSE,
 quality_status text NOT NULL DEFAULT 'pending'
 CHECK(quality_status IN ('pending','excluded','review','cleared')),
 reason text, completed_at double precision, early_attempts integer NOT NULL DEFAULT 0,
 step text UNIQUE NOT NULL, choices text NOT NULL, current_clip text REFERENCES clips(id),
 delivered_at double precision, duration double precision
);
CREATE TABLE IF NOT EXISTS votes (
 listener_id text REFERENCES listeners(id), clip_id text REFERENCES clips(id),
 heard_emotion text NOT NULL CHECK(heard_emotion IN ('happy','sad','angry','fear','neutral','unsure')),
 flag_robotic boolean NOT NULL, flag_wrong_word boolean NOT NULL,
 created_at double precision NOT NULL, PRIMARY KEY(listener_id,clip_id)
);
CREATE INDEX IF NOT EXISTS votes_by_clip ON votes(clip_id);
CREATE TABLE IF NOT EXISTS ballot_limits (
 bucket text PRIMARY KEY, expires double precision NOT NULL, hits integer NOT NULL
);
CREATE INDEX IF NOT EXISTS ballot_expiry ON ballot_limits(expires);
ALTER TABLE listeners ENABLE ROW LEVEL SECURITY;
ALTER TABLE votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ballot_limits ENABLE ROW LEVEL SECURITY;
COMMIT;
