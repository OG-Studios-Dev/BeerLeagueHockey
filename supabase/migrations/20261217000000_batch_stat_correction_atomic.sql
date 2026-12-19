begin;

-- Private idempotency receipts are written in the correction transaction. API
-- roles cannot inspect or mutate this table; only the trusted function owner
-- uses it while holding the target game's row lock.
create table public.stat_correction_batch_receipts (
  request_id uuid primary key,
  game_id uuid not null,
  changed_by uuid not null,
  operations jsonb not null check (jsonb_typeof(operations) = 'array'),
  reason text,
  response jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.stat_correction_batch_receipts enable row level security;
revoke all on table public.stat_correction_batch_receipts
  from public, anon, authenticated, service_role;

-- Apply completed-game stat corrections as one unit so winner validation sees
-- only the final event set, never an intermediate partial correction.
create or replace function public.correct_game_events_batch_atomic(
  p_game_id uuid,
  p_changed_by uuid,
  p_request_id uuid,
  p_operations jsonb,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_game public.games%rowtype;
  v_receipt public.stat_correction_batch_receipts%rowtype;
  v_response jsonb;
  v_operation jsonb;
  v_event jsonb;
  v_operation_type text;
  v_event_id uuid;
  v_old public.game_events%rowtype;
  v_new public.game_events%rowtype;
  v_event_type text;
  v_period numeric;
  v_penalty_minutes numeric;
  v_impacted_players uuid[] := array[]::uuid[];
  v_audit_records jsonb[] := array[]::jsonb[];
  v_audit_record jsonb;
  v_home integer;
  v_away integer;
  v_operation_count integer;
begin
  if jsonb_typeof(p_operations) is distinct from 'array' then
    raise exception using errcode='22023', message='Stat correction operations must be an array';
  end if;
  v_operation_count := jsonb_array_length(p_operations);
  if v_operation_count < 1 or v_operation_count > 100 then
    raise exception using errcode='22023', message='Stat correction batch must contain 1 to 100 operations';
  end if;

  select * into v_game from public.games where id=p_game_id for update;
  if not found then
    raise exception using errcode='P0002', message='Game not found';
  end if;
  if not public.scorekeeping_admin_authorized_private(v_game.league_id,p_changed_by) then
    raise exception using errcode='42501', message='League admin authorization required';
  end if;
  if v_game.status::text is distinct from 'completed' then
    raise exception using errcode='22023', message='Game must be completed';
  end if;

  if p_request_id is null then
    raise exception using errcode='22023', message='Stat correction request ID is required';
  end if;

  -- The game lock above serializes exact retries before the globally unique
  -- request receipt is examined. JSONB equality supplies canonical object-key
  -- ordering while preserving operation-array order and every payload field.
  select * into v_receipt
  from public.stat_correction_batch_receipts
  where request_id=p_request_id;
  if found then
    if v_receipt.request_id is distinct from p_request_id
       or v_receipt.game_id is distinct from p_game_id
       or v_receipt.changed_by is distinct from p_changed_by
       or v_receipt.operations is distinct from p_operations
       or v_receipt.reason is distinct from p_reason then
      raise exception using errcode='22023', message='Correction request ID reused with different payload';
    end if;
    return v_receipt.response;
  end if;

  -- Resolve and lock every affected existing event, and gather all player IDs
  -- before touching legacy-derived data. This reconciliation must use the full
  -- pre-correction event set, including when multiple operations affect a player.
  for v_operation in
    select item.value
    from jsonb_array_elements(p_operations) with ordinality as item(value,ordinality)
    order by item.ordinality
  loop
    if jsonb_typeof(v_operation) is distinct from 'object' then
      raise exception using errcode='22023', message='Each stat correction operation must be an object';
    end if;

    v_operation_type := v_operation->>'operation';
    if v_operation_type='delete' then
      if nullif(v_operation->>'event_id','') is null then
        raise exception using errcode='22023', message='Delete operation requires an event ID';
      end if;
      v_event_id := (v_operation->>'event_id')::uuid;
      select * into v_old
      from public.game_events
      where id=v_event_id and game_id=p_game_id and deleted_at is null
      for update;
      if not found then
        raise exception using errcode='P0002', message='Active event not found';
      end if;

      v_impacted_players := array_remove(v_impacted_players || array[
        case when v_old.event_type in ('goal','penalty') then v_old.player_id
             when v_old.event_type='save' then v_old.assist1_player_id end,
        case when v_old.event_type='goal' then v_old.assist1_player_id end,
        case when v_old.event_type='goal' then v_old.assist2_player_id end
      ], null);
    elsif v_operation_type='add' then
      v_event := v_operation->'event';
      if jsonb_typeof(v_event) is distinct from 'object' then
        raise exception using errcode='22023', message='Add operation requires an event object';
      end if;
      v_event_type := v_event->>'event_type';
      if v_event_type is null or v_event_type not in ('goal','penalty','save') then
        raise exception using errcode='22023', message='Invalid correction event type';
      end if;
      if jsonb_typeof(v_event->'period') is distinct from 'number' then
        raise exception using errcode='22023', message='Correction event period must be an integer from 1 to 4';
      end if;
      v_period := (v_event->>'period')::numeric;
      if v_period < 1 or v_period > 4 or v_period <> trunc(v_period) then
        raise exception using errcode='22023', message='Correction event period must be an integer from 1 to 4';
      end if;
      if v_event_type='penalty' then
        if jsonb_typeof(v_event->'penalty_minutes') is distinct from 'number' then
          raise exception using errcode='22023', message='Penalty minutes must be an integer from 1 to 25';
        end if;
        v_penalty_minutes := (v_event->>'penalty_minutes')::numeric;
        if v_penalty_minutes < 1 or v_penalty_minutes > 25
           or v_penalty_minutes <> trunc(v_penalty_minutes) then
          raise exception using errcode='22023', message='Penalty minutes must be an integer from 1 to 25';
        end if;
      end if;

      v_impacted_players := array_remove(v_impacted_players || array[
        case when v_event_type in ('goal','penalty') then nullif(v_event->>'player_id','')::uuid
             when v_event_type='save' then nullif(v_event->>'assist1_player_id','')::uuid end,
        case when v_event_type='goal' then nullif(v_event->>'assist1_player_id','')::uuid end,
        case when v_event_type='goal' then nullif(v_event->>'assist2_player_id','')::uuid end
      ], null);
    else
      raise exception using errcode='22023', message='Invalid correction operation';
    end if;
  end loop;

  perform public.reconcile_legacy_player_stats_private(p_game_id,v_impacted_players);

  -- Apply the entire event set without rebuilding stats or checking the winner
  -- between operations. Any later failure rolls every event and audit back.
  for v_operation in
    select item.value
    from jsonb_array_elements(p_operations) with ordinality as item(value,ordinality)
    order by item.ordinality
  loop
    v_operation_type := v_operation->>'operation';
    v_old := null;
    v_new := null;

    if v_operation_type='delete' then
      v_event_id := (v_operation->>'event_id')::uuid;
      select * into v_old
      from public.game_events
      where id=v_event_id and game_id=p_game_id and deleted_at is null
      for update;
      if not found then
        raise exception using errcode='P0002', message='Active event not found';
      end if;
      update public.game_events
      set deleted_at=clock_timestamp(), deleted_by=p_changed_by
      where id=v_event_id
      returning * into v_new;
    else
      v_event := v_operation->'event';
      insert into public.game_events(
        client_event_id,event_version,sync_status,created_offline,game_id,league_id,
        team_id,team_type,player_id,event_type,period,game_time_seconds,
        assist1_player_id,assist2_player_id,goalie_in_net_id,penalty_type,penalty_minutes,
        is_power_play,is_short_handed,is_empty_net,entered_by,entered_at
      ) values (
        v_event->>'client_event_id',1,'synced',false,p_game_id,v_game.league_id,
        (v_event->>'team_id')::uuid,v_event->>'team_type',nullif(v_event->>'player_id','')::uuid,
        v_event->>'event_type',nullif(v_event->>'period','')::numeric::integer,
        nullif(v_event->>'game_time_seconds','')::integer,
        nullif(v_event->>'assist1_player_id','')::uuid,nullif(v_event->>'assist2_player_id','')::uuid,
        nullif(v_event->>'goalie_in_net_id','')::uuid,v_event->>'penalty_type',
        nullif(v_event->>'penalty_minutes','')::integer,
        coalesce((v_event->>'is_power_play')::boolean,false),
        coalesce((v_event->>'is_short_handed')::boolean,false),
        coalesce((v_event->>'is_empty_net')::boolean,false),p_changed_by,clock_timestamp()
      ) returning * into v_new;
    end if;

    v_audit_records := array_append(v_audit_records,jsonb_build_object(
      'operation',v_operation_type,
      'previous_data',to_jsonb(v_old),
      'new_data',to_jsonb(v_new)
    ));
  end loop;

  if v_game.penalty_capture_status='complete' and exists(
    select 1 from public.game_events ge
    where ge.game_id=p_game_id and ge.deleted_at is null and ge.event_type='penalty'
      and (ge.player_id is null or ge.penalty_minutes is null or ge.penalty_minutes<=0)
  ) then
    raise exception using errcode='22023', message='Complete penalty capture contains invalid penalty';
  end if;

  perform public.rebuild_corrected_players_private(p_game_id,v_impacted_players);
  perform public.rebuild_game_goalie_stats_private(p_game_id);
  perform public.rebuild_legacy_game_stats_private(p_game_id);

  select count(*) filter(where team_type='home'),count(*) filter(where team_type='away')
    into v_home,v_away
  from public.game_events
  where game_id=p_game_id and event_type='goal' and deleted_at is null;

  -- Preserve the completed-playoff winner only after the complete correction
  -- has been applied and all derived rows have been rebuilt.
  if v_game.status::text='completed'
     and (v_game.playoff_series_id is not null or v_game.game_type = 'playoff')
     and sign(coalesce(v_game.home_score,0)-coalesce(v_game.away_score,0))
         is distinct from sign(v_home-v_away) then
    raise exception using errcode='23514',
      message='Winner-changing correction of a completed playoff game requires bracket repair';
  end if;

  update public.games
  set home_score=v_home,away_score=v_away,updated_at=clock_timestamp()
  where id=p_game_id;
  if v_game.status::text='completed' then
    perform public.refresh_standings();
  end if;

  foreach v_audit_record in array v_audit_records loop
    insert into public.game_audit_log(
      game_id,league_id,action,changed_by,previous_data,new_data,reason
    ) values (
      p_game_id,v_game.league_id,
      'stat_correction_' || (v_audit_record->>'operation'),p_changed_by,
      v_audit_record->'previous_data',v_audit_record->'new_data',
      coalesce(nullif(p_reason,''),'Admin stat correction')
    );
  end loop;

  v_response := jsonb_build_object(
    'game_id',p_game_id,
    'home_score',v_home,
    'away_score',v_away,
    'operation_count',v_operation_count
  );
  insert into public.stat_correction_batch_receipts(
    request_id,game_id,changed_by,operations,reason,response
  ) values (
    p_request_id,p_game_id,p_changed_by,p_operations,p_reason,v_response
  );
  return v_response;
end;
$function$;

revoke all on function public.correct_game_events_batch_atomic(uuid,uuid,uuid,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.correct_game_events_batch_atomic(uuid,uuid,uuid,jsonb,text)
  to service_role;

commit;
