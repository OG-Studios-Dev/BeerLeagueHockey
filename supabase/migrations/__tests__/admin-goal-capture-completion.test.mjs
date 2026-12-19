import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const migrationsDirectory = path.resolve(process.cwd(), 'supabase/migrations');

test('admin goal-ledger completion is explicit, score-preserving, and isolated from captain finalization', () => {
  const migrationName = fs.readdirSync(migrationsDirectory).find((name) =>
    name > '20260913000000'
      && name.endsWith('_admin_goal_capture_completion.sql'),
  );
  assert.ok(migrationName, 'expected a forward admin_goal_capture_completion migration');

  const sql = fs.readFileSync(path.join(migrationsDirectory, migrationName), 'utf8');
  assert.match(sql, /create or replace function public\.correct_game_event_atomic\(/i);
  assert.match(
    sql,
    /if v_game\.status::text\s*=\s*'completed'\s+then\s+update public\.games\s+set home_score\s*=\s*v_home,\s*away_score\s*=\s*v_away/i,
  );

  const adminFinalizer = sql.match(
    /create or replace function public\.finalize_admin_game_stats_atomic\([\s\S]*?\$function\$;/i,
  )?.[0];
  assert.ok(adminFinalizer, 'expected an admin-only atomic finalizer');
  assert.match(adminFinalizer, /p_goal_capture_complete is distinct from true/i);
  assert.match(adminFinalizer, /scorekeeping_admin_authorized_private\(v_game\.league_id\s*,\s*p_changed_by\)/i);
  assert.match(adminFinalizer, /v_game\.status::text\s*<>\s*'in_progress'/i);
  assert.match(adminFinalizer, /game_submissions[\s\S]*?if found/i);
  assert.match(adminFinalizer, /goal event ledger does not match saved score/i);
  assert.match(adminFinalizer, /skater_capture_status\s*=\s*'complete'/i);
  assert.match(adminFinalizer, /rebuild_game_player_stats_private\(p_game_id\)/i);
  assert.match(adminFinalizer, /rebuild_game_goalie_stats_private\(p_game_id\)/i);
  assert.match(adminFinalizer, /rebuild_legacy_game_stats_private\(p_game_id\)/i);
  assert.match(adminFinalizer, /refresh_standings\(\)/i);

  assert.match(sql, /revoke all on function public\.finalize_admin_game_stats_atomic\(uuid\s*,\s*uuid\s*,\s*boolean\) from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.finalize_admin_game_stats_atomic\(uuid\s*,\s*uuid\s*,\s*boolean\) to service_role/i);
  assert.match(sql, /notify\s+pgrst\s*,\s*'reload schema'/i);
  assert.doesNotMatch(sql, /create or replace function public\.finalize_game_stats_atomic\(/i);

  const integrationTest = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/tests/scorekeeping_reliability_catalog_test.sql'),
    'utf8',
  );
  assert.match(integrationTest, /in-progress goal entry overwrote the manually saved score/i);
  assert.match(integrationTest, /has_function_privilege\('anon',\s*'public\.finalize_admin_game_stats_atomic\(uuid,uuid,boolean\)',\s*'execute'\)/i);
  assert.match(integrationTest, /has_function_privilege\('authenticated',\s*'public\.finalize_admin_game_stats_atomic\(uuid,uuid,boolean\)',\s*'execute'\)/i);
  assert.match(integrationTest, /has_function_privilege\('service_role',\s*'public\.finalize_admin_game_stats_atomic\(uuid,uuid,boolean\)',\s*'execute'\)/i);
  assert.match(integrationTest, /admin goal-ledger completion created a captain submission/i);
  assert.match(integrationTest, /admin goal-ledger completion did not rebuild player stats/i);
});
