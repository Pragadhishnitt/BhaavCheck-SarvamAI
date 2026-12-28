-- Optional isolated read surface, installed separately from the voter migrations.
-- Use a trusted schema owner with read access to the study. Never give its credentials to a web app.
begin;
create role bc_progress_read nologin;
create role bc_research_read nologin;
create schema bc_reporting;
revoke all on schema bc_reporting from public;

create view bc_reporting.eligible as
select l.study_language lang,l.id session_id,l.completed_at,c.intended_emotion target,v.heard_emotion heard
from public.listeners l join public.votes v on v.listener_id=l.id
join public.clips c on c.id=v.clip_id join public.experiments e on e.id=c.experiment_id
left join public.experiment_details d on d.experiment_id=e.id
join public.study_publications p on p.language=l.study_language
where l.completed_at is not null and l.quality_status='cleared'
and l.study_language||'-IN'=e.language and not e.is_mock and e.source in ('studio','audition')
and coalesce(d.scene_id,'')='' and c.active and c.status='ready'
and ((l.study_language in ('ta','en','hi','te','ml','kn') and l.passed_check and l.cohort like 'public-study-%')
 or (l.study_language in ('bn','mr','gu','pa','od') and not l.passed_check and l.cohort like 'public-self-%'));

create function bc_reporting.progress() returns table(lang text,sessions bigint,votes bigint)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select p.language,count(distinct e.session_id),count(e.target) from public.study_publications p
 left join bc_reporting.eligible e on e.lang=p.language group by p.language order by p.language
$$;

create function bc_reporting.judge() returns table(lang text,target text,sessions bigint,votes bigint,
 recognized bigint,breakdown jsonb)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 with ranked as (
  select *,row_number() over(partition by lang order by completed_at,session_id) seq,
   count(*) over(partition by lang) n
  from (select distinct lang,session_id,completed_at from bc_reporting.eligible) s
 ), batch as (
  select e.* from bc_reporting.eligible e join ranked r using(lang,session_id)
  where r.seq<=r.n-r.n%5
 ), summary as (
  select lang,target,count(distinct session_id) sessions,count(*) votes,
   count(*) filter(where target=heard) ok,
   count(distinct session_id) filter(where target=heard) a,
   count(distinct session_id) filter(where target<>heard) b
  from batch group by lang,target having count(*)>=10 and count(distinct session_id)>=5
 ), cells as (
  select lang,target,heard,count(*) votes,count(distinct session_id) support
  from batch group by lang,target,heard
 ), matrix as (
  select lang,target,case when min(support)>=5 then jsonb_object_agg(heard,votes) end breakdown
  from cells group by lang,target
 )
 select s.lang,s.target,s.sessions,s.votes,
 case when s.a>=5 and s.b>=5 then s.ok end,m.breakdown
 from summary s join matrix m using(lang,target) order by s.lang,s.target
$$;
revoke all on all tables in schema bc_reporting from public,bc_progress_read,bc_research_read;
revoke all on all functions in schema bc_reporting from public,bc_progress_read,bc_research_read;
grant usage on schema bc_reporting to bc_progress_read,bc_research_read;
grant execute on function bc_reporting.progress() to bc_progress_read;
grant execute on function bc_reporting.judge() to bc_research_read;
commit;
