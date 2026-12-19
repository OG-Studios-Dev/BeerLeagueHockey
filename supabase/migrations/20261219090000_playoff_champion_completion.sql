-- PostgreSQL has no built-in max(uuid). Take the sole final's UUID directly;
-- multiple division finals must not produce a league-wide champion.
CREATE OR REPLACE FUNCTION public.complete_playoff_season_if_ready(p_season_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_champion_team_id UUID;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.playoff_series
    WHERE season_id = p_season_id
      AND status <> 'completed'
  ) THEN
    RETURN;
  END IF;

  WITH scoped_finals AS (
    SELECT
      COALESCE(division_id, '00000000-0000-0000-0000-000000000000'::uuid) AS scope_key,
      MAX(round_number) AS final_round
    FROM public.playoff_series
    WHERE season_id = p_season_id
    GROUP BY 1
  ),
  winners AS (
    SELECT ps.winner_id
    FROM scoped_finals sf
    JOIN public.playoff_series ps
      ON ps.season_id = p_season_id
     AND COALESCE(ps.division_id, '00000000-0000-0000-0000-000000000000'::uuid) = sf.scope_key
     AND ps.round_number = sf.final_round
  )
  SELECT winner_id INTO v_champion_team_id
  FROM winners
  WHERE (SELECT COUNT(*) FROM winners) = 1;

  UPDATE public.seasons
  SET champion_team_id = v_champion_team_id,
      status = 'completed'
  WHERE id = p_season_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.complete_playoff_season_if_ready(uuid) FROM PUBLIC, anon, authenticated;
