\set ON_ERROR_STOP on
-- Synthetic fixture only. Exercise the actual playoff trigger in addition to
-- the fixture's independent counter of completed status transitions.
alter table public.games alter column home_score drop not null, alter column away_score drop not null;
alter table public.seasons add column playoff_format text default 'best_of_3',
  add column champion_team_id uuid, add column status text;
create table public.divisions(id uuid primary key);
create table public.playoff_series(
  id uuid primary key, league_id uuid not null, season_id uuid not null,
  round_number int not null, series_number int not null,
  high_seed_id uuid, low_seed_id uuid, high_seed_wins int not null default 0,
  low_seed_wins int not null default 0, winner_id uuid,
  status text not null default 'pending' check (status in ('pending','in_progress','completed')),
  unique(season_id,round_number,series_number)
);
alter function public.auto_update_playoff_series_on_game_complete() rename to count_fixture_completions;
\ir ../migrations/20260306170000_add_division_scope_to_playoff_series.sql
\ir ../migrations/20261219090000_playoff_champion_completion.sql
create trigger admin_test_playoff_update after update of status on public.games
  for each row execute function public.auto_update_playoff_series_on_game_complete();

insert into public.games(id,league_id,season_id,home_team_id,away_team_id,status,home_score,away_score)
select '60000000-0000-4000-8000-000000000080',league_id,season_id,home_team_id,away_team_id,'in_progress',null,null
from public.games where id='60000000-0000-4000-8000-000000000001';

-- Compare persisted facts, including identity, provenance and audit rows.
create function pg_temp.admin_state(gid uuid) returns jsonb language sql as $$
  select jsonb_build_array(
    (select to_jsonb(g) from public.games g where id=gid),
    (select jsonb_agg(e order by id) from public.game_events e where game_id=gid),
    (select jsonb_agg(a order by id) from public.game_audit_log a where game_id=gid),
    (select jsonb_agg(s order by id) from public.game_submissions s where game_id=gid),
    (select jsonb_agg(s order by id) from public.player_stats s where game_id=gid),
    (select jsonb_agg(s order by id) from public.goalie_stats s where game_id=gid),
    (select jsonb_agg(s order by id) from public.game_stats s where game_id=gid),
    (select jsonb_agg(r order by request_id) from public.stat_correction_batch_receipts r where game_id=gid),
    (select jsonb_agg(s order by id) from public.playoff_series s),
    (select jsonb_agg(e) from public.playoff_effects e where game_id=gid),
    (select jsonb_agg(s order by season_id,team_id) from public.standings_calculated s))
$$;

create function pg_temp.reject_completion(expected text, confirmation boolean default true,
  actor uuid default '10000000-0000-4000-8000-000000000001', expected_code text default '23514')
returns void language plpgsql as $$
declare
  gid constant uuid := '60000000-0000-4000-8000-000000000080';
  prior jsonb := pg_temp.admin_state(gid);
begin
  set local role service_role;
  begin
    perform public.finalize_admin_game_stats_atomic(p_game_id=>gid, p_changed_by=>actor,
      p_goal_capture_complete=>confirmation);
    raise exception 'Unexpectedly completed game: expected %', expected;
  exception when others then
    if sqlstate <> expected_code or sqlerrm <> expected then raise; end if;
  end;
  reset role;
  if pg_temp.admin_state(gid) is distinct from prior then raise exception 'Writes after %',expected; end if;
end $$;

-- NULL is not an explicitly saved zero, even when the ledger is empty.
select pg_temp.reject_completion('Goal event ledger does not match saved score');
update public.games set home_score=0 where id='60000000-0000-4000-8000-000000000080';
select pg_temp.reject_completion('Goal event ledger does not match saved score');
update public.games set home_score=null,away_score=0 where id='60000000-0000-4000-8000-000000000080';
select pg_temp.reject_completion('Goal event ledger does not match saved score');

insert into public.playoff_series(id,league_id,season_id,round_number,series_number,high_seed_id,low_seed_id)
select '90000000-0000-4000-8000-000000000080',league_id,season_id,1,1,home_team_id,away_team_id
from public.games where id='60000000-0000-4000-8000-000000000080';
update public.games set home_score=0,away_score=0,playoff_series_id='90000000-0000-4000-8000-000000000080'
where id='60000000-0000-4000-8000-000000000080';
select pg_temp.reject_completion('A playoff game cannot end in a tie');
update public.games set playoff_series_id=null,game_type='playoff'
where id='60000000-0000-4000-8000-000000000080';
select pg_temp.reject_completion('A playoff game cannot end in a tie');
update public.games set home_score=5,away_score=2,playoff_series_id='90000000-0000-4000-8000-000000000080'
where id='60000000-0000-4000-8000-000000000080';

-- Fail even a transient change followed by restoring 5-2 in the same call.
create function pg_temp.guard_saved_score() returns trigger language plpgsql as $$
begin
  if (new.home_score,new.away_score) is distinct from (5,2) then
    raise exception 'Partial game score written: %-%',new.home_score,new.away_score;
  end if;
  return new;
end $$;
create trigger guard_saved_score after update on public.games for each row
  when (old.id='60000000-0000-4000-8000-000000000080') execute function pg_temp.guard_saved_score();

create function pg_temp.goal(side text, client_id text) returns jsonb language sql as $$
  select jsonb_build_object('client_event_id',client_id, 'event_type','goal', 'period',1,
    'team_type',side, 'team_id',case side when 'home' then '50000000-0000-4000-8000-000000000001'
                                       else '50000000-0000-4000-8000-000000000002' end,
    'player_id',case side when 'home' then '10000000-0000-4000-8000-000000000011'
                          else '10000000-0000-4000-8000-000000000013' end)
$$;
create function pg_temp.save_one(side text, client_id text) returns uuid language sql as $$
  select (public.correct_game_event_atomic(p_operation=>'add',p_event_id=>null,
    p_game_id=>'60000000-0000-4000-8000-000000000080',p_changed_by=>'10000000-0000-4000-8000-000000000001',
    p_event=>pg_temp.goal(side,client_id),p_reason=>'Admin goal') ->> 'event_id')::uuid
$$;

begin;
-- A stale editor must not mutate verification, cancelled, future or locked games.
do $$ declare
  gid uuid := '60000000-0000-4000-8000-000000000080';
  stale public.game_status;
  prior jsonb;
begin
  foreach stale in array array['scheduled','cancelled','postponed','pending_verification',null]::public.game_status[] loop
    update public.games set status=stale where id=gid;
    perform pg_temp.reject_completion('Only an in-progress game can use admin goal-ledger completion',expected_code=>'22023');
    prior := pg_temp.admin_state(gid);
    set local role service_role;
    begin
      perform pg_temp.save_one('away','stale');
      raise exception 'Single correction accepted stale status: %',stale;
    exception when invalid_parameter_value then
      if sqlerrm <> 'Game is not eligible for stat correction' then raise; end if;
    end;
    reset role;
    if prior is distinct from pg_temp.admin_state(gid) then raise exception 'Stale correction wrote facts'; end if;
  end loop;
end $$;
-- Undo synthetic status transitions, including legacy NULL trigger effects.
rollback;

do $$ declare
  gid uuid := '60000000-0000-4000-8000-000000000080';
  prior jsonb := pg_temp.admin_state(gid);
begin
  set local role service_role;
  begin
    perform public.correct_game_events_batch_atomic(gid,'10000000-0000-4000-8000-000000000001',
      '80000000-0000-4000-8000-000000000080',jsonb_build_array(jsonb_build_object('operation','add',
      'event',pg_temp.goal('away','early-away'))),'too early');
    raise exception 'Live batch unexpectedly succeeded';
  exception when invalid_parameter_value then
    if sqlerrm <> 'Game must be completed' then raise; end if;
  end;
  reset role;
  if pg_temp.admin_state(gid) is distinct from prior then raise exception 'Early batch wrote facts'; end if;
end $$;

-- A live penalty must survive a reload without contributing to the goal total.
begin;
set local role service_role;
select public.correct_game_event_atomic('add',null,'60000000-0000-4000-8000-000000000080',
  '10000000-0000-4000-8000-000000000001',pg_temp.goal('away','penalty-live') ||
  '{"event_type":"penalty","penalty_type":"minor","penalty_minutes":2}'::jsonb,'Admin penalty') ->> 'event_id' as penalty_id \gset
reset role;
do $$ begin
  if not exists(select from public.game_events e join public.games g on e.game_id=g.id
    where g.id='60000000-0000-4000-8000-000000000080' and g.status='in_progress'
      and g.home_score=5 and g.away_score=2 and e.client_event_id='penalty-live'
      and e.event_type='penalty' and e.penalty_minutes=2 and e.deleted_at is null) then
    raise exception 'Live penalty not persisted or score changed';
  end if;
end $$;
set local role service_role;
select public.correct_game_event_atomic('delete',:'penalty_id','60000000-0000-4000-8000-000000000080',
  '10000000-0000-4000-8000-000000000001',null,'Remove penalty');
reset role;
do $$ begin
  if exists(select from public.game_events where client_event_id='penalty-live' and deleted_at is null) then
    raise exception 'Live penalty remained active';
  end if;
end $$;
rollback;

-- Save away first; close the editor. Reopen against the committed row.
set role service_role;
select pg_temp.save_one('away','capture-away-1');
reset role;
do $$ declare gid uuid := '60000000-0000-4000-8000-000000000080'; begin
  if not exists(select from public.games where id=gid and status='in_progress'
                and skater_capture_status is distinct from 'complete' and home_score=5 and away_score=2)
     or (select count(*) from public.game_events where game_id=gid and deleted_at is null and team_type='away')<>1
     or exists(select from public.playoff_effects where game_id=gid) then
    raise exception 'Away-first draft not preserved on reopen';
  end if;
end $$;
select pg_temp.reject_completion('Goal event ledger does not match saved score');
set role service_role;
select pg_temp.save_one('away','extra-away') as extra_id \gset
select public.correct_game_event_atomic('delete',:'extra_id','60000000-0000-4000-8000-000000000080',
  '10000000-0000-4000-8000-000000000001',null,'Remove duplicate goal');
reset role;
do $$ begin
  if not exists(select from public.game_events where client_event_id='extra-away' and deleted_at is not null)
    or (select count(*) from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000080'
         and action='stat_correction_delete')<>1 then raise exception 'Missing soft deletion/audit'; end if;
end $$;
set role service_role;
select pg_temp.save_one('away','capture-away-2');
select pg_temp.save_one('home','capture-home-'||n) from generate_series(1,5) n;
reset role;
select pg_temp.reject_completion('Explicit complete goal capture confirmation is required',false,
  expected_code=>'22023');
select pg_temp.reject_completion('Explicit complete goal capture confirmation is required',null,
  expected_code=>'22023');
select pg_temp.reject_completion('League admin authorization required',true,
  '10000000-0000-4000-8000-000000000011','42501');
insert into public.game_submissions(game_id,league_id,status)
select id,league_id,'draft' from public.games where id='60000000-0000-4000-8000-000000000080';
select pg_temp.reject_completion('Admin goal-ledger completion requires no game submission');
do $$ declare
  gid uuid := '60000000-0000-4000-8000-000000000080';
  prior jsonb := pg_temp.admin_state(gid);
  eid uuid := (select id from public.game_events where client_event_id='capture-away-1');
begin
  set local role service_role;
  begin
    perform public.correct_game_event_atomic('delete',eid,gid,'10000000-0000-4000-8000-000000000001',null,'stale');
    raise exception 'Single correction mutated a submitted live game';
  exception when check_violation then
    if sqlerrm <> 'Live admin stat correction requires no game submission' then raise; end if;
  end;
  reset role;
  if prior is distinct from pg_temp.admin_state(gid) then raise exception 'Submission correction changed facts'; end if;
end $$;
delete from public.game_submissions where game_id='60000000-0000-4000-8000-000000000080';

begin;
update public.games set stats_locked_at=now() where id='60000000-0000-4000-8000-000000000080';
select pg_temp.reject_completion('Game stats are already locked',expected_code=>'22023');
set role service_role;
do $$ begin
  begin
    perform pg_temp.save_one('away','late-locked');
    raise exception 'Locked live game accepted a draft';
  exception when invalid_parameter_value then
    if sqlerrm <> 'Game stats are already locked' then raise; end if;
  end;
end $$;
reset role;
rollback;

-- The real trigger treats home as high seed and silently ignores a missing
-- or closed series. The finalizer must reject each instead of declaring success.
update public.playoff_series set high_seed_id=low_seed_id,low_seed_id=high_seed_id;
select pg_temp.reject_completion('Playoff series is not open for these teams');
update public.playoff_series set high_seed_id=low_seed_id,low_seed_id=high_seed_id,status='completed';
select pg_temp.reject_completion('Playoff series is not open for these teams');
update public.playoff_series set status='in_progress',id='90000000-0000-4000-8000-000000000081';
select pg_temp.reject_completion('Playoff series is not open for these teams');
update public.playoff_series set id='90000000-0000-4000-8000-000000000080';

-- Force real materialization: stale and absent rows must be repaired, not
-- just survive from the live single-event corrections.
update public.player_stats set goals=91 where game_id='60000000-0000-4000-8000-000000000080'
  and player_id='10000000-0000-4000-8000-000000000011';
delete from public.player_stats where game_id='60000000-0000-4000-8000-000000000080'
  and player_id='10000000-0000-4000-8000-000000000013';
set role service_role;
do $$ declare gid uuid := '60000000-0000-4000-8000-000000000080'; result jsonb; begin
  result := public.finalize_admin_game_stats_atomic(p_game_id=>gid,
    p_changed_by=>'10000000-0000-4000-8000-000000000001', p_goal_capture_complete=>true);
  if result is distinct from jsonb_build_object('game_id',gid,'home_score',5,'away_score',2,
      'already_completed',false,'status','completed') then raise exception 'Wrong completion receipt %',result; end if;
end $$;
reset role;
select pg_temp.reject_completion('Only an in-progress game can use admin goal-ledger completion',expected_code=>'22023');
do $$ declare gid uuid := '60000000-0000-4000-8000-000000000080'; begin
  if not exists(select from public.games where id=gid and status='completed' and home_score=5 and away_score=2
        and stats_locked_at is not null and skater_capture_status='complete')
     or (select count(*) from public.game_audit_log where game_id=gid and action='admin_goal_capture_complete'
         and changed_by='10000000-0000-4000-8000-000000000001')<>1
     or not exists(select from public.playoff_effects where game_id=gid and completions=1)
     or not exists(select from public.playoff_series where high_seed_wins=1 and low_seed_wins=0 and status='in_progress') then
    raise exception 'Completion, series or audit did not advance exactly once';
  end if;
  if not exists(select from public.player_stats where game_id=gid and goals=5
         and player_id='10000000-0000-4000-8000-000000000011' and scorekeeping_provenance='event_derived')
     or not exists(select from public.player_stats where game_id=gid and goals=2
         and player_id='10000000-0000-4000-8000-000000000013' and scorekeeping_provenance='event_derived')
     or (select sum(value) from public.game_stats where game_id=gid and stat_type='Goal' and locked)
         is distinct from 7 then raise exception 'Completion did not rebuild real player and legacy stats'; end if;
  if exists(select from public.game_submissions where game_id=gid)
     or exists(select from public.games where id=gid and (home_verified_at is not null or away_verified_at is not null
        or home_captain_verified or away_captain_verified or stats_submitted_at is not null)) then
    raise exception 'Admin completion fabricated captain verification or submission';
  end if;
end $$;

-- Effective permissions and role execution, not just GRANT statement text.
do $$ declare sig regprocedure; caller text; begin
  foreach sig in array array[
    'public.correct_game_event_atomic(text,uuid,uuid,uuid,jsonb,text)'::regprocedure,
    'public.finalize_admin_game_stats_atomic(uuid,uuid,boolean)'::regprocedure,
    'public.correct_game_events_batch_atomic(uuid,uuid,uuid,jsonb,text)'::regprocedure
  ] loop
    if has_function_privilege('anon',sig,'execute') or has_function_privilege('authenticated',sig,'execute')
       or not has_function_privilege('service_role',sig,'execute')
       or not exists(select from pg_proc where oid=sig and prosecdef and proconfig=array['search_path=pg_catalog']
         and proowner=(select proowner from pg_proc where oid='public.finalize_game_stats_atomic(uuid,boolean)'::regprocedure))
    then raise exception 'Unexpected writer privileges or search path: %',sig; end if;
  end loop;
  foreach caller in array array['anon','authenticated'] loop
    execute format('set local role %I',caller);
    begin
      perform public.finalize_admin_game_stats_atomic('60000000-0000-4000-8000-000000000080',
        '10000000-0000-4000-8000-000000000001',true);
      raise exception 'Unprivileged finalization executed';
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;

-- A late draft save must not silently become a completed score correction.
-- Traditional completed-game single corrections are covered by the main suite.
do $$ declare
  gid uuid := '60000000-0000-4000-8000-000000000080';
  prior jsonb := pg_temp.admin_state(gid);
  eid uuid := (select id from public.game_events where client_event_id='capture-away-1');
begin
  set local role service_role;
  begin
    perform pg_temp.save_one('away','late-away');
    raise exception 'Late draft goal accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'Admin goal capture has closed; use completed-game batch correction' then raise; end if;
  end;
  begin
    perform public.correct_game_event_atomic('delete',eid,gid,'10000000-0000-4000-8000-000000000001',null,'late');
    raise exception 'Late draft delete accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'Admin goal capture has closed; use completed-game batch correction' then raise; end if;
  end;
  reset role;
  if pg_temp.admin_state(gid) is distinct from prior then raise exception 'Late draft wrote facts'; end if;
end $$;

-- Same game after completion: replace every active goal, away first. Neither
-- the intermediate draw nor the away lead may reach the saved score/series.
do $$ declare
  gid constant uuid := '60000000-0000-4000-8000-000000000080';
  actor constant uuid := '10000000-0000-4000-8000-000000000001';
  request constant uuid := '80000000-0000-4000-8000-000000000080';
  ops jsonb; result jsonb; prior jsonb;
begin
  select jsonb_agg(jsonb_build_object('operation','delete','event_id',id) order by id)
  into ops from public.game_events where game_id=gid and deleted_at is null;
  for i in 1..7 loop
    ops := ops || jsonb_build_object('operation','add',
      'event',pg_temp.goal(case when i<=2 then 'away' else 'home' end,'replacement-'||i));
  end loop;
  set local role service_role;
  result := public.correct_game_events_batch_atomic(p_game_id=>gid,p_changed_by=>actor,
    p_request_id=>request,p_operations=>ops,p_reason=>'away first');
  reset role;
  if result is distinct from jsonb_build_object('game_id',gid,'home_score',5,'away_score',2,'operation_count',14)
    or (select count(*) from public.game_events where game_id=gid and deleted_at is null and client_event_id like 'replacement-%')<>7
    or (select count(*) from public.game_audit_log where game_id=gid and reason='away first')<>14
    or not exists(select from public.stat_correction_batch_receipts where game_id=gid and request_id=request and response=result)
    or not exists(select from public.playoff_effects where game_id=gid and completions=1)
    or not exists(select from public.playoff_series where high_seed_wins=1 and low_seed_wins=0) then
    raise exception 'Invalid away-first completed batch';
  end if;
  prior := pg_temp.admin_state(gid);
  set local role service_role;
  if public.correct_game_events_batch_atomic(gid,actor,request,ops,'away first') is distinct from result then
    raise exception 'Different batch replay';
  end if;
  reset role;
  if pg_temp.admin_state(gid) is distinct from prior then raise exception 'Batch replay wrote facts'; end if;
  select jsonb_agg(jsonb_build_object('operation','delete','event_id',id)) into ops
  from public.game_events where game_id=gid and deleted_at is null and team_type='home';
  set local role service_role;
  begin
    perform public.correct_game_events_batch_atomic(gid,actor,'80000000-0000-4000-8000-000000000081',ops,'flip');
    raise exception 'Winner changed';
  exception when check_violation then
    if sqlerrm <> 'Winner-changing correction of a completed playoff game requires bracket repair' then raise; end if;
  end;
  reset role;
  if pg_temp.admin_state(gid) is distinct from prior then raise exception 'Winner rejection wrote facts'; end if;
end $$;
\echo 'Admin 5-2 away-first saves, reload, real series trigger, finalization and batch retry passed'

-- A manually scheduled playoff has no series and may predate admin completion.
-- Both correction paths must preserve its winner, but not a regular game's.
begin;
do $$ declare
  gid constant uuid := gen_random_uuid();
  actor constant uuid := '10000000-0000-4000-8000-000000000001';
  request constant uuid := gen_random_uuid();
  goal_id uuid; ops jsonb; prior jsonb;
begin
  insert into public.games(id,league_id,season_id,home_team_id,away_team_id,status,home_score,away_score,game_type,playoff_series_id)
  select gid,league_id,season_id,home_team_id,away_team_id,'completed',1,0,'playoff',null
  from public.games where id='60000000-0000-4000-8000-000000000080';
  set local role service_role;
  goal_id := (public.correct_game_event_atomic('add',null,gid,actor,pg_temp.goal('home','manual-home'),'same winner')->>'event_id')::uuid;
  reset role;
  ops := jsonb_build_array(
    jsonb_build_object('operation','delete','event_id',goal_id),
    jsonb_build_object('operation','add','event',pg_temp.goal('away','manual-away')));
  prior := pg_temp.admin_state(gid);
  set local role service_role;
  begin
    perform public.correct_game_events_batch_atomic(gid,actor,request,ops,'flip');
    raise exception 'Unlinked playoff batch changed winner from home to away';
  exception when check_violation then
    if sqlerrm <> 'Winner-changing correction of a completed playoff game requires bracket repair' then raise; end if;
  end;
  reset role;
  if pg_temp.admin_state(gid) is distinct from prior then raise exception 'Unlinked playoff batch left writes'; end if;
  set local role service_role;
  begin
    perform public.correct_game_event_atomic('delete',goal_id,gid,actor,null,'tie');
    raise exception 'Unlinked playoff single correction removed winner';
  exception when check_violation then
    if sqlerrm <> 'Winner-changing correction of a completed playoff game requires bracket repair' then raise; end if;
  end;
  reset role;
  if pg_temp.admin_state(gid) is distinct from prior then raise exception 'Unlinked playoff single correction left writes'; end if;

  update public.games set game_type='regular' where id=gid;
  set local role service_role;
  perform public.correct_game_events_batch_atomic(gid,actor,request,ops,'flip');
  reset role;
  if not exists(select from public.games where id=gid and home_score=0 and away_score=1) then
    raise exception 'Regular game winner did not change';
  end if;
  update public.games set game_type=null where id=gid;
  select id into strict goal_id from public.game_events where game_id=gid and deleted_at is null;
  set local role service_role;
  perform public.correct_game_event_atomic('delete',goal_id,gid,actor,null,'tie');
  reset role;
  if not exists(select from public.games where id=gid and home_score=0 and away_score=0) then
    raise exception 'Legacy game with NULL type did not allow a tie';
  end if;
end $$;
rollback;

-- Game two clinches the best-of-three through the same source trigger.
-- Replay from the saved draft with different remaining brackets.
begin;
insert into public.games(id,league_id,season_id,home_team_id,away_team_id,status,home_score,away_score,game_type,playoff_series_id)
select '60000000-0000-4000-8000-000000000082',league_id,season_id,home_team_id,away_team_id,'in_progress',1,0,'playoff',playoff_series_id
from public.games where id='60000000-0000-4000-8000-000000000080';
update public.seasons set status='playoffs' where id=(select season_id from public.games where id='60000000-0000-4000-8000-000000000082');
set local role service_role;
select public.correct_game_event_atomic('add',null,'60000000-0000-4000-8000-000000000082',
  '10000000-0000-4000-8000-000000000001',pg_temp.goal('home','clinching-goal'),'Admin goal');
reset role;

create function pg_temp.check_clinch(expected_status text, expected_champion uuid) returns void language plpgsql as $$
declare
  gid constant uuid := '60000000-0000-4000-8000-000000000082';
  actor constant uuid := '10000000-0000-4000-8000-000000000001';
begin
  set local role service_role;
  perform public.finalize_admin_game_stats_atomic(gid,actor,true);
  begin
    perform public.finalize_admin_game_stats_atomic(gid,actor,true);
    raise exception 'Duplicate clincher accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'Only an in-progress game can use admin goal-ledger completion' then raise; end if;
  end;
  reset role;
  if not exists (
    select from public.games g join public.playoff_series ps on ps.id=g.playoff_series_id
      join public.seasons s on s.id=g.season_id join public.playoff_effects e on e.game_id=g.id
    where g.id=gid and g.status='completed' and g.stats_locked_at is not null and e.completions=1
      and ps.high_seed_wins=2 and ps.low_seed_wins=0 and ps.winner_id=g.home_team_id and ps.status='completed'
      and s.status=expected_status and s.champion_team_id is not distinct from expected_champion
  ) or (select count(*) from public.game_audit_log where game_id=gid and action='admin_goal_capture_complete')<>1 then
    raise exception 'Wrong clinching game, series or season state: expected %, %',expected_status,expected_champion;
  end if;
end $$;

savepoint before_clinch;
select pg_temp.check_clinch('completed','50000000-0000-4000-8000-000000000001');
rollback to before_clinch;

insert into public.divisions values ('a0000000-0000-4000-8000-000000000001'),('a0000000-0000-4000-8000-000000000002');
update public.playoff_series set division_id='a0000000-0000-4000-8000-000000000001'
where id='90000000-0000-4000-8000-000000000080';
insert into public.playoff_series(id,league_id,season_id,division_id,round_number,series_number,high_seed_id,low_seed_id)
select '90000000-0000-4000-8000-000000000082',league_id,season_id,'a0000000-0000-4000-8000-000000000002',2,1,high_seed_id,low_seed_id
from public.playoff_series where id='90000000-0000-4000-8000-000000000080';
savepoint other_division_open;
select pg_temp.check_clinch('playoffs',null);
rollback to other_division_open;

-- Different final round numbers must still yield two division winners.
update public.playoff_series set status='completed',low_seed_wins=2,winner_id=low_seed_id
where id='90000000-0000-4000-8000-000000000082';
select pg_temp.check_clinch('completed',null);
rollback;

-- The trigger owner can complete the season, ordinary callers cannot.
do $$ declare
  sig constant regprocedure := 'public.complete_playoff_season_if_ready(uuid)'::regprocedure;
  caller text;
begin
  if not exists (select from pg_proc where oid=sig and prosecdef and proconfig=array['search_path=pg_catalog']
      and proowner=(select proowner from pg_proc where oid='public.auto_update_playoff_series_on_game_complete()'::regprocedure)
      and has_function_privilege(proowner,sig,'execute')) then
    raise exception 'Unexpected playoff helper owner, privileges or search path';
  end if;
  foreach caller in array array['anon','authenticated'] loop
    if has_function_privilege(caller,sig,'execute') then raise exception 'Playoff helper exposed to %',caller; end if;
    execute format('set local role %I',caller);
    begin
      perform public.complete_playoff_season_if_ready(null);
      raise exception 'Unprivileged playoff helper executed';
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;
\echo 'Admin clincher, unfinished series, division finals, duplicate rejection and helper permissions passed'
