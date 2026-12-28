-- Separate hosted Studio only. Run once in a transaction as the study owner.
-- This role never gets the owner's database password, table ownership or BYPASSRLS.
create role bc_studio_web nologin nosuperuser nocreatedb nocreaterole noinherit connection limit 8;
create schema bc_studio;
revoke all on schema bc_studio from public;
grant usage on schema bc_studio to bc_studio_web;

-- Updatable views keep the grants isolated from the voter tables and policies.
do $$
declare t text;
begin
 foreach t in array array['experiments','clips','clip_reviews','experiment_details',
   'product_requests','study_sources','study_drafts','study_versions','text_cues',
   'scenes','review_invites','review_items','listening_banks','listening_links',
   'listening_answers','study_releases','study_publications','votes','listeners']
 loop
   execute format('create view bc_studio.%I as select * from public.%I', t, t);
   execute format('grant select on bc_studio.%I to bc_studio_web',t);
 end loop;
end $$;
grant insert on bc_studio.experiments,bc_studio.product_requests,bc_studio.text_cues,
 bc_studio.review_items,bc_studio.listening_answers to bc_studio_web;
grant insert,update on bc_studio.clips,bc_studio.clip_reviews,bc_studio.experiment_details,
 bc_studio.study_sources,bc_studio.study_drafts,bc_studio.study_versions,bc_studio.scenes,
 bc_studio.review_invites,bc_studio.listening_banks,bc_studio.listening_links,bc_studio.study_releases to bc_studio_web;
grant update(paused,version,updated_at) on bc_studio.study_publications to bc_studio_web;
grant update(quality_status,reason) on bc_studio.listeners to bc_studio_web;

create table bc_studio.archived(fingerprint text primary key);
create table bc_studio.findings(id text primary key,created timestamptz default now(),content jsonb not null);
create table bc_studio.runs(
 token text primary key, expires timestamptz not null, question jsonb not null, budget int not null,
 state text not null, cancelled boolean not null default false, payload jsonb not null default '{}'
);
create unique index one_investigation on bc_studio.runs((1)) where state='running';
create table bc_studio.throttle(id text primary key, hits int not null, expires timestamptz not null);
create table bc_studio.sessions(id text primary key, expires timestamptz not null);
grant select,delete on bc_studio.archived to bc_studio_web;
grant select,insert on bc_studio.findings to bc_studio_web;
grant select,insert,update,delete on bc_studio.runs,bc_studio.throttle,bc_studio.sessions to bc_studio_web;
