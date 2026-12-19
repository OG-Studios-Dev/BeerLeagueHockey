\set ON_ERROR_STOP on

-- Batch corrections are atomic across every event, derived stat, score,
-- standings refresh, and audit entry. The first batch deliberately visits an
-- interim draw/loss before ending with the original home winner.
insert into public.games (
  id, league_id, season_id, home_team_id, away_team_id, status,
  home_score, away_score, playoff_series_id, skater_capture_status, goalie_capture_status
) values
  ('60000000-0000-4000-8000-000000000010','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
   '50000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002','completed',2,0,'90000000-0000-4000-8000-000000000010','complete',null),
  ('60000000-0000-4000-8000-000000000011','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
   '50000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002','completed',2,0,'90000000-0000-4000-8000-000000000011','complete',null),
  ('60000000-0000-4000-8000-000000000012','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
   '50000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002','completed',1,0,'90000000-0000-4000-8000-000000000012','complete','complete');

insert into public.game_events(
  id,game_id,league_id,team_id,team_type,player_id,goalie_in_net_id,event_type,period,entered_by
) values
  ('70000000-0000-4000-8000-000000000101','60000000-0000-4000-8000-000000000010','30000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','home','10000000-0000-4000-8000-000000000011',null,'goal',1,'10000000-0000-4000-8000-000000000001'),
  ('70000000-0000-4000-8000-000000000102','60000000-0000-4000-8000-000000000010','30000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','home','10000000-0000-4000-8000-000000000011',null,'goal',2,'10000000-0000-4000-8000-000000000001'),
  ('70000000-0000-4000-8000-000000000111','60000000-0000-4000-8000-000000000011','30000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','home','10000000-0000-4000-8000-000000000011',null,'goal',1,'10000000-0000-4000-8000-000000000001'),
  ('70000000-0000-4000-8000-000000000112','60000000-0000-4000-8000-000000000011','30000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','home','10000000-0000-4000-8000-000000000011',null,'goal',2,'10000000-0000-4000-8000-000000000001'),
  ('70000000-0000-4000-8000-000000000121','60000000-0000-4000-8000-000000000012','30000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','home','10000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000015','goal',1,'10000000-0000-4000-8000-000000000001');

insert into public.game_goalie_appearances(game_id,player_id,team_id,team_type,recorded_by) values
  ('60000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000014','50000000-0000-4000-8000-000000000001','home','10000000-0000-4000-8000-000000000001'),
  ('60000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000015','50000000-0000-4000-8000-000000000002','away','10000000-0000-4000-8000-000000000001');

insert into public.player_stats(game_id,player_id,team_id,season_id,league_id,goals,assists,plus_minus,scorekeeping_provenance)
values('60000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000011','50000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',1,0,7,'event_derived');
insert into public.game_stats(game_id,player_id,league_id,stat_type,value,team_id,entered_by,period,team_type,scorekeeping_provenance)
values('60000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000011','30000000-0000-4000-8000-000000000001',
  'Goal',1,'50000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','1','home','event_derived');
insert into public.goalie_stats(game_id,player_id,team_id,season_id,league_id,goals_against,saves,shots_against,scorekeeping_provenance)
values('60000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000014','50000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',0,77,77,'event_derived');

select public.refresh_standings();

do $$
declare
  v_before_home_goals integer;
  v_after_home_goals integer;
  v_result jsonb;
begin
  select goals_for into v_before_home_goals from public.standings_calculated
  where season_id='40000000-0000-4000-8000-000000000001' and team_id='50000000-0000-4000-8000-000000000001';

  -- Delete both home goals first, then add an away goal and three home goals.
  -- Intermediate winners are draw, away, draw, then home; one batch must only
  -- apply the established winner rule to the final 3-1 result.
  v_result := public.correct_game_events_batch_atomic(
    '60000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001',
    '80000000-0000-4000-8000-000000000010',
    jsonb_build_array(
      jsonb_build_object('operation','delete','event_id','70000000-0000-4000-8000-000000000101'),
      jsonb_build_object('operation','delete','event_id','70000000-0000-4000-8000-000000000102'),
      jsonb_build_object('operation','add','event',jsonb_build_object(
        'client_event_id','batch-order-a-away','team_id','50000000-0000-4000-8000-000000000002','team_type','away',
        'player_id','10000000-0000-4000-8000-000000000013','event_type','goal','period',1)),
      jsonb_build_object('operation','add','event',jsonb_build_object(
        'client_event_id','batch-order-a-home-1','team_id','50000000-0000-4000-8000-000000000001','team_type','home',
        'player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period',1)),
      jsonb_build_object('operation','add','event',jsonb_build_object(
        'client_event_id','batch-order-a-home-2','team_id','50000000-0000-4000-8000-000000000001','team_type','home',
        'player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period',2)),
      jsonb_build_object('operation','add','event',jsonb_build_object(
        'client_event_id','batch-order-a-home-3','team_id','50000000-0000-4000-8000-000000000001','team_type','home',
        'player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period',3))
    ), 'batch order A');

  -- Same net correction in another ordering. The final score and winner match.
  v_result := public.correct_game_events_batch_atomic(
    '60000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001',
    '80000000-0000-4000-8000-000000000011',
    jsonb_build_array(
      jsonb_build_object('operation','add','event',jsonb_build_object(
        'client_event_id','batch-order-b-away','team_id','50000000-0000-4000-8000-000000000002','team_type','away',
        'player_id','10000000-0000-4000-8000-000000000013','event_type','goal','period',1)),
      jsonb_build_object('operation','delete','event_id','70000000-0000-4000-8000-000000000111'),
      jsonb_build_object('operation','delete','event_id','70000000-0000-4000-8000-000000000112'),
      jsonb_build_object('operation','add','event',jsonb_build_object(
        'client_event_id','batch-order-b-home-1','team_id','50000000-0000-4000-8000-000000000001','team_type','home',
        'player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period',1)),
      jsonb_build_object('operation','add','event',jsonb_build_object(
        'client_event_id','batch-order-b-home-2','team_id','50000000-0000-4000-8000-000000000001','team_type','home',
        'player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period',2)),
      jsonb_build_object('operation','add','event',jsonb_build_object(
        'client_event_id','batch-order-b-home-3','team_id','50000000-0000-4000-8000-000000000001','team_type','home',
        'player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period',3))
    ), 'batch order B');

  if v_result->>'home_score' is distinct from '3' or v_result->>'away_score' is distinct from '1' then
    raise exception 'batch RPC did not return final scores';
  end if;

  if (select count(*)<>2 from public.games where id in (
      '60000000-0000-4000-8000-000000000010','60000000-0000-4000-8000-000000000011')
      and home_score=3 and away_score=1) then
    raise exception 'same-final-winner corrections did not produce 3-1 scores';
  end if;
  if (select count(*)<>2 from public.game_events where game_id='60000000-0000-4000-8000-000000000010'
      and deleted_at is not null and deleted_by='10000000-0000-4000-8000-000000000001') then
    raise exception 'batch soft delete attribution mismatch';
  end if;
  if (select count(*)<>4 from public.game_events where game_id='60000000-0000-4000-8000-000000000010'
      and deleted_at is null and entered_by='10000000-0000-4000-8000-000000000001') then
    raise exception 'batch add attribution or event set mismatch';
  end if;
  if (select count(*) from public.player_stats where game_id='60000000-0000-4000-8000-000000000010'
      and scorekeeping_provenance='event_derived' and (
        (player_id='10000000-0000-4000-8000-000000000011' and goals=3)
        or (player_id='10000000-0000-4000-8000-000000000013' and goals=1)
      ))<>2 then
    raise exception 'batch player stat rebuild mismatch';
  end if;
  if (select count(*)<>6 from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000010'
      and action in ('stat_correction_add','stat_correction_delete') and reason='batch order A') then
    raise exception 'batch audit semantics did not preserve one audit per operation';
  end if;
  if (select count(*)<>4 from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000010'
      and action='stat_correction_add' and reason='batch order A'
      and new_data->>'id' is not null
      and new_data->>'entered_by'='10000000-0000-4000-8000-000000000001'
      and previous_data->>'id' is null)
     or (select count(*)<>2 from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000010'
      and action='stat_correction_delete' and reason='batch order A'
      and previous_data->>'id' is not null
      and new_data->>'deleted_by'='10000000-0000-4000-8000-000000000001') then
    raise exception 'batch audit attribution or before/after data mismatch';
  end if;

  select goals_for into v_after_home_goals from public.standings_calculated
  where season_id='40000000-0000-4000-8000-000000000001' and team_id='50000000-0000-4000-8000-000000000001';
  if v_after_home_goals<>v_before_home_goals+2 then
    raise exception 'completed batch corrections did not refresh standings';
  end if;
end
$$;

-- A retry with the same request identity returns the exact saved response and
-- does not repeat events/audits. Every dimension of a reused identity is bound.
insert into public.profiles(id) values ('10000000-0000-4000-8000-000000000016');
insert into public.league_memberships(league_id,user_id,role,status)
values ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000016','owner','active');

do $$
declare
  v_request_id uuid := '80000000-0000-4000-8000-000000000020';
  v_operations jsonb := jsonb_build_array(jsonb_build_object('operation','add','event',jsonb_build_object(
    'client_event_id','admin-80000000-0000-4000-8000-000000000020-0',
    'team_id','50000000-0000-4000-8000-000000000001','team_type','home',
    'player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period',4
  )));
  v_result jsonb;
  v_replay jsonb;
  v_event_count integer;
  v_audit_count integer;
  v_home integer;
  v_away integer;
  v_case_event_count integer;
  v_case_audit_count integer;
  v_case_home integer;
  v_case_away integer;
  v_case record;
  v_rejected boolean;
  v_message text;
begin
  v_result := public.correct_game_events_batch_atomic(
    '60000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001',
    v_request_id,v_operations,'retry receipt acceptance');
  select count(*) into v_event_count from public.game_events
    where game_id='60000000-0000-4000-8000-000000000010';
  select count(*) into v_audit_count from public.game_audit_log
    where game_id='60000000-0000-4000-8000-000000000010';
  select home_score,away_score into v_home,v_away from public.games
    where id='60000000-0000-4000-8000-000000000010';

  -- JSONB object-key order is immaterial to the canonical operation payload.
  v_replay := public.correct_game_events_batch_atomic(
    '60000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001',
    v_request_id,jsonb_build_array(jsonb_build_object(
      'event',v_operations->0->'event','operation','add'
    )),'retry receipt acceptance');
  if v_replay is distinct from v_result then
    raise exception 'exact correction replay did not return its saved response';
  end if;
  if (select count(*) from public.game_events where game_id='60000000-0000-4000-8000-000000000010')<>v_event_count
     or (select count(*) from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000010')<>v_audit_count
     or (select count(*) from public.game_events where client_event_id='admin-80000000-0000-4000-8000-000000000020-0')<>1 then
    raise exception 'exact correction replay duplicated event or audit rows';
  end if;

  for v_case in
    select * from (values
      ('payload'::text,'60000000-0000-4000-8000-000000000010'::uuid,
        '10000000-0000-4000-8000-000000000001'::uuid,
        jsonb_set(v_operations,'{0,event,period}','3'::jsonb),'retry receipt acceptance'::text),
      ('game','60000000-0000-4000-8000-000000000011'::uuid,
        '10000000-0000-4000-8000-000000000001'::uuid,v_operations,'retry receipt acceptance'),
      ('user','60000000-0000-4000-8000-000000000010'::uuid,
        '10000000-0000-4000-8000-000000000016'::uuid,v_operations,'retry receipt acceptance'),
      ('reason','60000000-0000-4000-8000-000000000010'::uuid,
        '10000000-0000-4000-8000-000000000001'::uuid,v_operations,'different reason')
    ) as mismatch(case_name,game_id,changed_by,operations,reason)
  loop
    select count(*) into v_case_event_count from public.game_events where game_id=v_case.game_id;
    select count(*) into v_case_audit_count from public.game_audit_log where game_id=v_case.game_id;
    select home_score,away_score into v_case_home,v_case_away from public.games where id=v_case.game_id;
    v_rejected := false;
    begin
      perform public.correct_game_events_batch_atomic(
        v_case.game_id,v_case.changed_by,v_request_id,v_case.operations,v_case.reason);
    exception when sqlstate '22023' then
      get stacked diagnostics v_message = message_text;
      if v_message is distinct from 'Correction request ID reused with different payload' then
        raise exception 'request ID % mismatch was rejected for the wrong reason: %',v_case.case_name,v_message;
      end if;
      v_rejected := true;
    end;
    if not v_rejected then
      raise exception 'request ID reuse with changed % unexpectedly succeeded',v_case.case_name;
    end if;
    if (select count(*) from public.game_events where game_id='60000000-0000-4000-8000-000000000010')<>v_event_count
       or (select count(*) from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000010')<>v_audit_count
       or (select home_score<>v_home or away_score<>v_away from public.games
          where id='60000000-0000-4000-8000-000000000010')
       or (select count(*) from public.game_events where game_id=v_case.game_id)<>v_case_event_count
       or (select count(*) from public.game_audit_log where game_id=v_case.game_id)<>v_case_audit_count
       or (select home_score<>v_case_home or away_score<>v_case_away
          from public.games where id=v_case.game_id) then
      raise exception 'rejected request ID reuse left partial correction writes for %',v_case.case_name;
    end if;
  end loop;

  if (select count(*) from public.stat_correction_batch_receipts where request_id=v_request_id)<>1 then
    raise exception 'correction receipt was not persisted exactly once';
  end if;
end
$$;

-- A final winner change must reject and roll back event, derived stat, audit,
-- score, and standings changes from the entire batch.
do $$
declare
  v_rejected boolean := false;
  v_message text;
  v_audits integer;
  v_home_goals integer;
begin
  select count(*) into v_audits from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000012';
  select goals_for into v_home_goals from public.standings_calculated
  where season_id='40000000-0000-4000-8000-000000000001' and team_id='50000000-0000-4000-8000-000000000001';

  begin
    perform public.correct_game_events_batch_atomic(
      '60000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000001',
      '80000000-0000-4000-8000-000000000012',
      jsonb_build_array(
        jsonb_build_object('operation','delete','event_id','70000000-0000-4000-8000-000000000121'),
        jsonb_build_object('operation','add','event',jsonb_build_object(
          'client_event_id','batch-rollback-away','team_id','50000000-0000-4000-8000-000000000002','team_type','away',
          'player_id','10000000-0000-4000-8000-000000000013','event_type','goal','period',1,
          'goalie_in_net_id','10000000-0000-4000-8000-000000000014'))
      ), 'winner-changing batch must roll back');
  exception when check_violation then
    get stacked diagnostics v_message = message_text;
    if v_message is distinct from 'Winner-changing correction of a completed playoff game requires bracket repair' then
      raise;
    end if;
    v_rejected := true;
  end;

  if not v_rejected then raise exception 'final winner-changing batch unexpectedly succeeded'; end if;
  if (select home_score<>1 or away_score<>0 from public.games where id='60000000-0000-4000-8000-000000000012')
     or (select deleted_at is not null from public.game_events where id='70000000-0000-4000-8000-000000000121')
     or exists(select 1 from public.game_events where client_event_id='batch-rollback-away') then
    raise exception 'winner-changing batch left event or score mutations';
  end if;
  if (select count(*) from public.player_stats where game_id='60000000-0000-4000-8000-000000000012'
      and player_id='10000000-0000-4000-8000-000000000011' and goals=1 and plus_minus=7
      and scorekeeping_provenance='event_derived')<>1
     or (select count(*) from public.game_stats where game_id='60000000-0000-4000-8000-000000000012'
      and player_id='10000000-0000-4000-8000-000000000011' and stat_type='Goal' and value=1
      and scorekeeping_provenance='event_derived')<>1
     or (select count(*) from public.goalie_stats where game_id='60000000-0000-4000-8000-000000000012'
      and player_id='10000000-0000-4000-8000-000000000014' and saves=77 and shots_against=77
      and scorekeeping_provenance='event_derived')<>1 then
    raise exception 'winner-changing batch left derived stat mutations';
  end if;
  if exists(select 1 from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000012') then
    raise exception 'winner-changing batch left audit mutations';
  end if;
  if (select goals_for<>v_home_goals from public.standings_calculated
      where season_id='40000000-0000-4000-8000-000000000001' and team_id='50000000-0000-4000-8000-000000000001') then
    raise exception 'winner-changing batch left standings mutations';
  end if;
end
$$;

-- Direct database callers must also be limited to completed games.
do $$
declare
  v_rejected boolean := false;
  v_message text;
begin
  begin
    perform public.correct_game_events_batch_atomic(
      '60000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001',
      '80000000-0000-4000-8000-000000000015',
      jsonb_build_array(jsonb_build_object(
        'operation','delete','event_id','70000000-0000-4000-8000-000000000051'
      )), 'in-progress rejection');
    raise exception 'non-completed batch unexpectedly succeeded';
  exception when sqlstate '22023' then
    get stacked diagnostics v_message = message_text;
    if v_message is distinct from 'Game must be completed' then
      raise;
    end if;
    v_rejected := true;
  end;

  if not v_rejected then raise exception 'non-completed batch was not rejected'; end if;
  if not exists(select 1 from public.game_events where id='70000000-0000-4000-8000-000000000051' and deleted_at is null) then
    raise exception 'rejected non-completed batch changed its event set';
  end if;
end
$$;

-- Both the RPC and the server action enforce the same bounded batch size.
do $$
declare
  v_rejected boolean := false;
  v_operations jsonb;
begin
  select jsonb_agg(jsonb_build_object(
    'operation','delete','event_id','70000000-0000-4000-8000-000000000101'
  )) into v_operations
  from generate_series(1,101);

  begin
    perform public.correct_game_events_batch_atomic(
      '60000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001',
      '80000000-0000-4000-8000-000000000016',v_operations,'over-limit batch');
  exception when sqlstate '22023' then
    v_rejected := true;
  end;
  if not v_rejected then raise exception 'over-limit batch unexpectedly reached event processing'; end if;
end
$$;

-- Invalid event periods must be rejected before any batch mutation, including
-- when a valid delete precedes the malformed add in the same payload.
do $$
declare
  v_case record;
  v_rejected boolean;
  v_message text;
  v_expected_message text := 'Correction event period must be an integer from 1 to 4';
  v_sentinel text := 'invalid period acceptance sentinel';
  v_home integer;
  v_away integer;
  v_event_count integer;
  v_audit_count integer;
begin
  select home_score,away_score into v_home,v_away
  from public.games where id='60000000-0000-4000-8000-000000000012';
  select count(*) into v_event_count
  from public.game_events where game_id='60000000-0000-4000-8000-000000000012';
  select count(*) into v_audit_count
  from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000012';

  for v_case in
    select * from (values
      ('missing', jsonb_build_object(
        'client_event_id','batch-invalid-period-missing','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','goal')),
      ('null', jsonb_build_object(
        'client_event_id','batch-invalid-period-null','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period',null)),
      ('fractional', jsonb_build_object(
        'client_event_id','batch-invalid-period-fractional','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period',1.5)),
      ('numeric string', jsonb_build_object(
        'client_event_id','batch-invalid-period-string','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period','2')),
      ('below range', jsonb_build_object(
        'client_event_id','batch-invalid-period-below','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period',0)),
      ('above range', jsonb_build_object(
        'client_event_id','batch-invalid-period-above','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','goal','period',5))
    ) as invalid_cases(case_name,event)
  loop
    v_rejected := false;
    begin
      perform public.correct_game_events_batch_atomic(
        '60000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000001',
        gen_random_uuid(),
        jsonb_build_array(
          jsonb_build_object('operation','delete','event_id','70000000-0000-4000-8000-000000000121'),
          jsonb_build_object('operation','add','event',v_case.event)
        ), 'invalid period must roll back');
      raise exception using errcode='P0001', message=v_sentinel;
    exception
      when sqlstate '22023' then
        get stacked diagnostics v_message = message_text;
        if v_message is distinct from v_expected_message then
          raise exception 'invalid period % rejected for the wrong reason: %', v_case.case_name, v_message;
        end if;
        v_rejected := true;
      when others then
        get stacked diagnostics v_message = message_text;
        if v_message is distinct from v_sentinel then
          raise;
        end if;
    end;

    if not v_rejected then
      raise exception 'batch RPC accepted invalid event period: %', v_case.case_name;
    end if;
    if not exists(select 1 from public.game_events
        where id='70000000-0000-4000-8000-000000000121' and deleted_at is null)
       or exists(select 1 from public.game_events where client_event_id=v_case.event->>'client_event_id')
       or (select count(*) from public.game_events where game_id='60000000-0000-4000-8000-000000000012')<>v_event_count then
      raise exception 'invalid period % left partial event writes', v_case.case_name;
    end if;
    if (select home_score<>v_home or away_score<>v_away
        from public.games where id='60000000-0000-4000-8000-000000000012')
       or (select count(*) from public.game_audit_log
        where game_id='60000000-0000-4000-8000-000000000012')<>v_audit_count then
      raise exception 'invalid period % left partial score or audit writes', v_case.case_name;
    end if;
  end loop;
end
$$;

-- The SQL boundary independently accepts penalty-minute endpoints and rejects
-- missing, nonnumeric, fractional, zero, negative, and above-25 payloads early.
do $$
declare
  v_case record;
  v_request_id uuid;
  v_rejected boolean;
  v_message text;
  v_event_count integer;
  v_audit_count integer;
  v_home integer;
  v_away integer;
  v_minutes integer;
  v_result jsonb;
begin
  foreach v_minutes in array array[1,25] loop
    v_request_id := gen_random_uuid();
    v_result := public.correct_game_events_batch_atomic(
      '60000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001',
      v_request_id,jsonb_build_array(jsonb_build_object('operation','add','event',jsonb_build_object(
        'client_event_id','batch-penalty-valid-' || v_minutes,
        'team_id','50000000-0000-4000-8000-000000000001','team_type','home',
        'player_id','10000000-0000-4000-8000-000000000011','event_type','penalty','period',2,
        'penalty_type','minor','penalty_minutes',v_minutes
      ))),'valid penalty boundary');
    if v_result->>'operation_count' is distinct from '1'
       or (select count(*) from public.game_events where client_event_id='batch-penalty-valid-' || v_minutes
          and penalty_minutes=v_minutes)<>1 then
      raise exception 'SQL batch rejected or misstored valid penalty boundary %',v_minutes;
    end if;
  end loop;

  select home_score,away_score into v_home,v_away
    from public.games where id='60000000-0000-4000-8000-000000000012';
  select count(*) into v_event_count from public.game_events
    where game_id='60000000-0000-4000-8000-000000000012';
  select count(*) into v_audit_count from public.game_audit_log
    where game_id='60000000-0000-4000-8000-000000000012';

  for v_case in
    select * from (values
      ('missing',jsonb_build_object(
        'client_event_id','batch-penalty-invalid-missing','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','penalty','period',2)),
      ('null',jsonb_build_object(
        'client_event_id','batch-penalty-invalid-null','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','penalty','period',2,
        'penalty_minutes',null)),
      ('zero',jsonb_build_object(
        'client_event_id','batch-penalty-invalid-zero','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','penalty','period',2,
        'penalty_minutes',0)),
      ('negative',jsonb_build_object(
        'client_event_id','batch-penalty-invalid-negative','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','penalty','period',2,
        'penalty_minutes',-1)),
      ('fractional',jsonb_build_object(
        'client_event_id','batch-penalty-invalid-fractional','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','penalty','period',2,
        'penalty_minutes',1.5)),
      ('above range',jsonb_build_object(
        'client_event_id','batch-penalty-invalid-above','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','penalty','period',2,
        'penalty_minutes',26)),
      ('numeric string',jsonb_build_object(
        'client_event_id','batch-penalty-invalid-string','team_id','50000000-0000-4000-8000-000000000001',
        'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','penalty','period',2,
        'penalty_minutes','2'))
    ) as invalid_cases(case_name,event)
  loop
    v_request_id := gen_random_uuid();
    v_rejected := false;
    begin
      perform public.correct_game_events_batch_atomic(
        '60000000-0000-4000-8000-000000000012','10000000-0000-4000-8000-000000000001',
        v_request_id,jsonb_build_array(
          jsonb_build_object('operation','delete','event_id','70000000-0000-4000-8000-000000000121'),
          jsonb_build_object('operation','add','event',v_case.event)
        ),'invalid penalty must roll back');
      raise exception using errcode='P0001',message='invalid penalty acceptance sentinel';
    exception
      when sqlstate '22023' then
        get stacked diagnostics v_message = message_text;
        if v_message is distinct from 'Penalty minutes must be an integer from 1 to 25' then
          raise exception 'invalid penalty % rejected for the wrong reason: %',v_case.case_name,v_message;
        end if;
        v_rejected := true;
      when others then
        get stacked diagnostics v_message = message_text;
        if v_message is distinct from 'invalid penalty acceptance sentinel' then raise; end if;
    end;

    if not v_rejected then
      raise exception 'SQL batch accepted invalid penalty minutes: %',v_case.case_name;
    end if;
    if not exists(select 1 from public.game_events
        where id='70000000-0000-4000-8000-000000000121' and deleted_at is null)
       or exists(select 1 from public.game_events where client_event_id=v_case.event->>'client_event_id')
       or (select count(*) from public.game_events where game_id='60000000-0000-4000-8000-000000000012')<>v_event_count
       or (select count(*) from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000012')<>v_audit_count
       or (select home_score<>v_home or away_score<>v_away from public.games
          where id='60000000-0000-4000-8000-000000000012')
       or exists(select 1 from public.stat_correction_batch_receipts where request_id=v_request_id) then
      raise exception 'invalid penalty % left partial correction writes',v_case.case_name;
    end if;
  end loop;
end
$$;

-- A service-role-only SECURITY DEFINER must retain the existing writer owner and
-- an immutable schema-qualified search path.
do $$
declare v_batch oid; v_single oid; v_batch_proc pg_proc%rowtype; v_single_proc pg_proc%rowtype;
begin
  v_batch := 'public.correct_game_events_batch_atomic(uuid,uuid,uuid,jsonb,text)'::regprocedure;
  v_single := 'public.correct_game_event_atomic(text,uuid,uuid,uuid,jsonb,text)'::regprocedure;
  select * into v_batch_proc from pg_proc where oid=v_batch;
  select * into v_single_proc from pg_proc where oid=v_single;
  if not v_batch_proc.prosecdef or v_batch_proc.proowner<>v_single_proc.proowner then
    raise exception 'batch correction SECURITY DEFINER owner mismatch';
  end if;
  if not exists(select 1 from unnest(coalesce(v_batch_proc.proconfig,array[]::text[])) as config(setting)
      where lower(replace(config.setting,' ',''))='search_path=pg_catalog') then
    raise exception 'batch correction search_path is not pinned';
  end if;
  if has_function_privilege('anon',v_batch,'execute')
     or has_function_privilege('authenticated',v_batch,'execute')
     or not has_function_privilege('service_role',v_batch,'execute') then
    raise exception 'batch correction ACL mismatch';
  end if;
  if exists(
    select 1
    from unnest(array['anon','authenticated','service_role']) as api_role(role_name)
    cross join (values ('select'),('insert'),('update'),('delete')) as privilege(privilege_name)
    where has_table_privilege(api_role.role_name,'public.stat_correction_batch_receipts',privilege.privilege_name)
  ) then
    raise exception 'ordinary API role has direct receipt-table access';
  end if;
end
$$;

-- Exercise database authorization under real caller roles. service_role may
-- execute with a league-admin actor; anon/authenticated may not enter the RPC,
-- and a forged/non-admin actor is rejected before any durable write.
set role service_role;
select public.correct_game_events_batch_atomic(
  '60000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001',
  '80000000-0000-4000-8000-000000000031',
  jsonb_build_array(jsonb_build_object('operation','add','event',jsonb_build_object(
    'client_event_id','batch-role-service-event','team_id','50000000-0000-4000-8000-000000000001',
    'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','penalty',
    'period',4,'penalty_type','minor','penalty_minutes',2
  ))),'service role acceptance');
reset role;

do $$
declare
  v_before_events integer;
  v_before_audits integer;
  v_before_home integer;
  v_before_away integer;
  v_rejected boolean := false;
  v_message text;
  v_operations jsonb := jsonb_build_array(jsonb_build_object('operation','add','event',jsonb_build_object(
    'client_event_id','batch-role-non-admin-event','team_id','50000000-0000-4000-8000-000000000001',
    'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','penalty',
    'period',4,'penalty_type','minor','penalty_minutes',2
  )));
begin
  select count(*) into v_before_events from public.game_events where game_id='60000000-0000-4000-8000-000000000010';
  select count(*) into v_before_audits from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000010';
  select home_score,away_score into v_before_home,v_before_away from public.games where id='60000000-0000-4000-8000-000000000010';
  begin
    perform public.correct_game_events_batch_atomic(
      '60000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000011',
      '80000000-0000-4000-8000-000000000034',v_operations,'non-admin actor rejection');
  exception when insufficient_privilege then
    get stacked diagnostics v_message=message_text;
    if v_message is distinct from 'League admin authorization required' then
      raise exception 'non-admin actor rejected for the wrong reason: %',v_message;
    end if;
    v_rejected := true;
  end;
  if not v_rejected then raise exception 'non-admin actor unexpectedly corrected the game'; end if;
  if (select count(*) from public.game_events where game_id='60000000-0000-4000-8000-000000000010')<>v_before_events
     or (select count(*) from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000010')<>v_before_audits
     or (select home_score<>v_before_home or away_score<>v_before_away
        from public.games where id='60000000-0000-4000-8000-000000000010')
     or exists(select 1 from public.stat_correction_batch_receipts
        where request_id='80000000-0000-4000-8000-000000000034') then
    raise exception 'non-admin actor rejection left durable writes';
  end if;
end
$$;

set role anon;
do $$ begin
  begin
    perform public.correct_game_events_batch_atomic(
      '60000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001',
      '80000000-0000-4000-8000-000000000032',jsonb_build_array(jsonb_build_object(
        'operation','add','event',jsonb_build_object(
          'client_event_id','batch-role-anon-event','team_id','50000000-0000-4000-8000-000000000001',
          'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','penalty',
          'period',4,'penalty_type','minor','penalty_minutes',2
        ))),'anon must be denied');
    raise exception 'anon unexpectedly executed the batch correction RPC';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

set role authenticated;
do $$ begin
  begin
    perform public.correct_game_events_batch_atomic(
      '60000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001',
      '80000000-0000-4000-8000-000000000033',jsonb_build_array(jsonb_build_object(
        'operation','add','event',jsonb_build_object(
          'client_event_id','batch-role-authenticated-event','team_id','50000000-0000-4000-8000-000000000001',
          'team_type','home','player_id','10000000-0000-4000-8000-000000000011','event_type','penalty',
          'period',4,'penalty_type','minor','penalty_minutes',2
        ))),'authenticated must be denied');
    raise exception 'authenticated unexpectedly executed the batch correction RPC';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

do $$ begin
  if exists(select 1 from public.game_events where client_event_id in (
      'batch-role-anon-event','batch-role-authenticated-event','batch-role-non-admin-event'))
     or exists(select 1 from public.stat_correction_batch_receipts where request_id in (
      '80000000-0000-4000-8000-000000000032','80000000-0000-4000-8000-000000000033','80000000-0000-4000-8000-000000000034'))
     or (select count(*) from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000010'
        and reason in ('anon must be denied','authenticated must be denied','non-admin actor rejection'))<>0 then
    raise exception 'denied role or actor left event, receipt, or audit writes';
  end if;
  if (select count(*) from public.game_events where client_event_id='batch-role-service-event')<>1
     or (select count(*) from public.stat_correction_batch_receipts
        where request_id='80000000-0000-4000-8000-000000000031')<>1
     or (select count(*) from public.game_audit_log where game_id='60000000-0000-4000-8000-000000000010'
        and action='stat_correction_add' and reason='service role acceptance')<>1 then
    raise exception 'authorized service_role invocation did not commit exactly once';
  end if;
end $$;

select 'batch stat correction acceptance tests passed' as result;
