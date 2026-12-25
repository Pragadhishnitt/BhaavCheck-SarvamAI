BEGIN;
CREATE TABLE IF NOT EXISTS experiments (
 id text primary key, created_at text not null, sentence text not null,
 language text not null, voice text not null, emotions text not null,
 takes integer not null check(takes between 1 and 5), is_mock boolean not null,
 source text not null
);
CREATE TABLE IF NOT EXISTS clips (
 id text primary key, experiment_id text not null references experiments(id),
 intended_emotion text not null, take_no integer not null check(take_no between 1 and 5),
 tagged_text text not null, char_count integer not null check(char_count between 1 and 500),
 model text not null, sdk_version text not null, status text not null
 check(status in ('queued','generating','failed','ready')), active boolean not null,
 duration real, latency_ms integer, request_id text, warnings text, error text,
 audio_path text, transcript text, stt_error text, missing_words_flag boolean,
 history text not null default '[]',
 unique(experiment_id,intended_emotion,take_no)
);
CREATE TABLE IF NOT EXISTS clip_reviews (
 clip_id text primary key references clips(id), flags text not null,
 notes text not null, reviewed boolean not null, updated_at text not null
);
CREATE INDEX IF NOT EXISTS clips_status ON clips(status,active);
ALTER TABLE experiments ENABLE ROW LEVEL SECURITY;
ALTER TABLE clips ENABLE ROW LEVEL SECURITY;
ALTER TABLE clip_reviews ENABLE ROW LEVEL SECURITY;
COMMIT;
