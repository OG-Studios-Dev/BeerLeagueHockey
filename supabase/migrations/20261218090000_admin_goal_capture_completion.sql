BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Admin event corrections may be entered while a live game has a separately
-- recorded final score. Keep that score authoritative until the full goal
-- ledger is explicitly confirmed and matches it.
create or replace function public.correct_game_event_atomic(
  p_operation text,
  p_event_id uuid,
  p_game_id uuid,
  p_changed_by uuid,
  p_event jsonb,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_game public.games%rowtype;
  v_old public.game_events%rowtype;
  v_new public.game_events%rowtype;
  v_id uuid;
  v_event_type text;
  v_impacted uuid[];
  v_home int;
  v_away int;
begin
  select * into v_game from public.games where id = p_game_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Game not found';
  end if;
  if not public.scorekeeping_admin_authorized_private(v_game.league_id, p_changed_by) then
    raise exception using errcode = '42501', message = 'League admin authorization required';
  end if;

  if v_game.status is null or v_game.status::text not in ('in_progress', 'completed') then
    raise exception using errcode = '22023', message = 'Game is not eligible for stat correction';
  end if;

  if v_game.status::text = 'in_progress' then
    if v_game.stats_locked_at is not null then
      raise exception using errcode = '22023', message = 'Game stats are already locked';
    end if;
    perform 1 from public.game_submissions where game_id = p_game_id for update;
    if found then
      raise exception using errcode = '23514', message = 'Live admin stat correction requires no game submission';
    end if;
  end if;

  -- A live add/delete may have waited behind admin completion on this lock.
  -- For that newly completed workflow, save additions/deletions via the batch
  -- RPC. Keep prior completed-game corrections and attribution edits intact.
  if v_game.status::text = 'completed' and p_operation in ('add', 'delete') and exists (
    select 1 from public.game_audit_log
    where game_id = p_game_id and action = 'admin_goal_capture_complete'
  ) then
    raise exception using errcode = '22023', message = 'Admin goal capture has closed; use completed-game batch correction';
  end if;

  if p_operation in ('edit', 'delete') then
    select * into v_old
    from public.game_events
    where id = p_event_id and game_id = p_game_id and deleted_at is null
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'Active event not found';
    end if;
  end if;

  v_event_type := coalesce(p_event->>'event_type', v_old.event_type);
  v_impacted := array_remove(array[
    case when v_old.event_type in ('goal', 'penalty') then v_old.player_id when v_old.event_type = 'save' then v_old.assist1_player_id end,
    case when v_old.event_type = 'goal' then v_old.assist1_player_id end,
    case when v_old.event_type = 'goal' then v_old.assist2_player_id end,
    case when v_event_type in ('goal', 'penalty') then nullif(p_event->>'player_id', '')::uuid when v_event_type = 'save' then nullif(p_event->>'assist1_player_id', '')::uuid end,
    case when v_event_type = 'goal' then nullif(p_event->>'assist1_player_id', '')::uuid end,
    case when v_event_type = 'goal' then nullif(p_event->>'assist2_player_id', '')::uuid end
  ], null);
  perform public.reconcile_legacy_player_stats_private(p_game_id, v_impacted);

  if p_operation = 'add' then
    insert into public.game_events(
      client_event_id, event_version, sync_status, created_offline, game_id, league_id,
      team_id, team_type, player_id, event_type, period, game_time_seconds,
      assist1_player_id, assist2_player_id, goalie_in_net_id, penalty_type,
      penalty_minutes, is_power_play, is_short_handed, is_empty_net, entered_by, entered_at
    )
    values (
      p_event->>'client_event_id', 1, 'synced', false, p_game_id, v_game.league_id,
      (p_event->>'team_id')::uuid, p_event->>'team_type', nullif(p_event->>'player_id', '')::uuid,
      p_event->>'event_type', nullif(p_event->>'period', '')::int,
      nullif(p_event->>'game_time_seconds', '')::int,
      nullif(p_event->>'assist1_player_id', '')::uuid,
      nullif(p_event->>'assist2_player_id', '')::uuid,
      nullif(p_event->>'goalie_in_net_id', '')::uuid, p_event->>'penalty_type',
      nullif(p_event->>'penalty_minutes', '')::int,
      coalesce((p_event->>'is_power_play')::boolean, false),
      coalesce((p_event->>'is_short_handed')::boolean, false),
      coalesce((p_event->>'is_empty_net')::boolean, false), p_changed_by, clock_timestamp()
    )
    returning * into v_new;
    v_id := v_new.id;
  elsif p_operation = 'edit' then
    update public.game_events set
      team_id = case when p_event ? 'team_id' then (p_event->>'team_id')::uuid else team_id end,
      team_type = case when p_event ? 'team_type' then p_event->>'team_type' else team_type end,
      player_id = case when p_event ? 'player_id' then nullif(p_event->>'player_id', '')::uuid else player_id end,
      assist1_player_id = case when p_event ? 'assist1_player_id' then nullif(p_event->>'assist1_player_id', '')::uuid else assist1_player_id end,
      assist2_player_id = case when p_event ? 'assist2_player_id' then nullif(p_event->>'assist2_player_id', '')::uuid else assist2_player_id end,
      goalie_in_net_id = case when p_event ? 'goalie_in_net_id' then nullif(p_event->>'goalie_in_net_id', '')::uuid else goalie_in_net_id end,
      penalty_minutes = case when p_event ? 'penalty_minutes' then nullif(p_event->>'penalty_minutes', '')::int else penalty_minutes end,
      period = case when p_event ? 'period' then nullif(p_event->>'period', '')::int else period end,
      event_version = event_version + 1,
      updated_at = clock_timestamp()
    where id = p_event_id
    returning * into v_new;
    v_id := v_new.id;
  elsif p_operation = 'delete' then
    update public.game_events
    set deleted_at = clock_timestamp(), deleted_by = p_changed_by
    where id = p_event_id
    returning * into v_new;
    v_id := v_new.id;
  else
    raise exception using errcode = '22023', message = 'Invalid correction operation';
  end if;

  if v_game.penalty_capture_status = 'complete' and exists (
    select 1 from public.game_events ge
    where ge.game_id = p_game_id and ge.deleted_at is null
      and ge.event_type = 'penalty'
      and (ge.player_id is null or ge.penalty_minutes is null or ge.penalty_minutes <= 0)
  ) then
    raise exception using errcode = '22023', message = 'Complete penalty capture contains invalid penalty';
  end if;

  perform public.rebuild_corrected_players_private(p_game_id, v_impacted);
  perform public.rebuild_game_goalie_stats_private(p_game_id);
  perform public.rebuild_legacy_game_stats_private(p_game_id);
  select count(*) filter (where team_type = 'home'),
         count(*) filter (where team_type = 'away')
  into v_home, v_away
  from public.game_events
  where game_id = p_game_id and event_type = 'goal' and deleted_at is null;

  if v_game.status::text = 'completed'
     and (v_game.playoff_series_id is not null or v_game.game_type = 'playoff')
     and sign(coalesce(v_game.home_score, 0) - coalesce(v_game.away_score, 0)) is distinct from sign(v_home - v_away) then
    raise exception using errcode = '23514',
      message = 'Winner-changing correction of a completed playoff game requires bracket repair';
  end if;

  if v_game.status::text = 'completed' then
    update public.games
    set home_score = v_home, away_score = v_away, updated_at = clock_timestamp()
    where id = p_game_id;
    perform public.refresh_standings();
  end if;

  insert into public.game_audit_log(game_id, league_id, action, changed_by, previous_data, new_data, reason)
  values (
    p_game_id, v_game.league_id, 'stat_correction_' || p_operation, p_changed_by,
    to_jsonb(v_old), to_jsonb(v_new), coalesce(nullif(p_reason, ''), 'Admin stat correction')
  );
  return jsonb_build_object('event_id', v_id, 'game_id', p_game_id);
end;
$function$;

create or replace function public.finalize_admin_game_stats_atomic(
  p_game_id uuid,
  p_changed_by uuid,
  p_goal_capture_complete boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_game public.games%rowtype;
  v_home int;
  v_away int;
begin
  select * into v_game from public.games where id = p_game_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Game not found';
  end if;
  if not public.scorekeeping_admin_authorized_private(v_game.league_id, p_changed_by) then
    raise exception using errcode = '42501', message = 'League admin authorization required';
  end if;
  if p_goal_capture_complete is distinct from true then
    raise exception using errcode = '22023', message = 'Explicit complete goal capture confirmation is required';
  end if;
  if v_game.status is null or v_game.status::text <> 'in_progress' then
    raise exception using errcode = '22023', message = 'Only an in-progress game can use admin goal-ledger completion';
  end if;

  if v_game.stats_locked_at is not null then
    raise exception using errcode = '22023', message = 'Game stats are already locked';
  end if;
  perform 1 from public.game_submissions where game_id = p_game_id for update;
  if found then
    raise exception using errcode = '23514', message = 'Admin goal-ledger completion requires no game submission';
  end if;

  select count(*) filter (where team_type = 'home'),
         count(*) filter (where team_type = 'away')
  into v_home, v_away
  from public.game_events
  where game_id = p_game_id and event_type = 'goal' and deleted_at is null;

  if v_game.home_score is distinct from v_home or v_game.away_score is distinct from v_away then
    raise exception using errcode = '23514', message = 'Goal event ledger does not match saved score';
  end if;

  if (v_game.playoff_series_id is not null or v_game.game_type = 'playoff') and v_home = v_away then
    raise exception using errcode = '23514', message = 'A playoff game cannot end in a tie';
  end if;

  -- The completion trigger credits home to the high seed. Serialize against
  -- other games in this series and refuse mappings it would silently miscredit.
  if v_game.playoff_series_id is not null then
    perform 1 from public.playoff_series ps
    where ps.id = v_game.playoff_series_id
      and ps.league_id = v_game.league_id and ps.season_id = v_game.season_id
      and ps.status in ('pending', 'in_progress') and ps.winner_id is null
      and ps.high_seed_id = v_game.home_team_id and ps.low_seed_id = v_game.away_team_id
      and ps.high_seed_id <> ps.low_seed_id
    for update;
    if not found then
      raise exception using errcode = '23514', message = 'Playoff series is not open for these teams';
    end if;
  end if;

  insert into public.game_audit_log(
    game_id, league_id, action, changed_by, previous_data, new_data, reason
  )
  values (
    p_game_id, v_game.league_id, 'admin_goal_capture_complete', p_changed_by,
    jsonb_build_object(
      'home_score', v_game.home_score,
      'away_score', v_game.away_score,
      'skater_capture_status', v_game.skater_capture_status
    ),
    jsonb_build_object(
      'home_score', v_home,
      'away_score', v_away,
      'skater_capture_status', 'complete'
    ),
    'Admin confirmed the complete goal event ledger'
  );

  update public.games set
    skater_capture_status = 'complete',
    status = 'completed',
    -- Retire stale links, but admin confirmation is not captain verification.
    home_verification_token = null,
    away_verification_token = null,
    home_verification_token_expires_at = null,
    away_verification_token_expires_at = null,
    stats_locked_at = coalesce(stats_locked_at, clock_timestamp()),
    updated_at = clock_timestamp()
  where id = p_game_id and status::text = 'in_progress';
  if not found then
    raise exception using errcode = '40001', message = 'Game changed before admin finalization';
  end if;

  perform public.rebuild_game_player_stats_private(p_game_id);
  perform public.rebuild_game_goalie_stats_private(p_game_id);
  perform public.rebuild_legacy_game_stats_private(p_game_id);
  perform public.refresh_standings();

  return jsonb_build_object(
    'game_id', p_game_id,
    'status', 'completed',
    'home_score', v_home,
    'away_score', v_away,
    'already_completed', false
  );
end;
$function$;

revoke all on function public.correct_game_event_atomic(text, uuid, uuid, uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.finalize_admin_game_stats_atomic(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.correct_game_event_atomic(text, uuid, uuid, uuid, jsonb, text) to service_role;
grant execute on function public.finalize_admin_game_stats_atomic(uuid, uuid, boolean) to service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
