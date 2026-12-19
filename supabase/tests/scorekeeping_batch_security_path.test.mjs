import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const migrationUrl = new URL('../migrations/20261217000000_batch_stat_correction_atomic.sql', import.meta.url);
const sql = await readFile(migrationUrl, 'utf8');
const functionBody = sql.split('$function$')[1] ?? '';

test('private correction receipts have default-deny RLS and no direct API grants', () => {
  assert.match(sql, /alter table public\.stat_correction_batch_receipts enable row level security;/i);
  assert.match(sql, /revoke all on table public\.stat_correction_batch_receipts\s+from public, anon, authenticated, service_role;/i);
});

test('batch correction SECURITY DEFINER uses only the trusted catalog search path', () => {
  assert.match(sql, /set\s+search_path\s*=\s*pg_catalog\b/i);

  const relationReferences = [...functionBody.matchAll(/(?<!distinct )\b(?:from|join|update|insert\s+into)\s+([a-z_][a-z_0-9]*(?:\.[a-z_][a-z_0-9]*)?)/gi)]
    .map((match) => match[1].toLowerCase());
  const catalogFunctionsInFrom = new Set(['jsonb_array_elements', 'sign']);
  const unsafeReferences = relationReferences.filter((name) => !name.startsWith('public.') && !catalogFunctionsInFrom.has(name));
  assert.deepEqual(unsafeReferences, [], 'all application relations must be schema-qualified');
});

test('batch correction validates added event periods before derived or event writes', () => {
  const periodGuard = functionBody.indexOf("jsonb_typeof(v_event->'period')");
  const derivedReconciliation = functionBody.indexOf('reconcile_legacy_player_stats_private');
  const eventInsert = functionBody.indexOf('insert into public.game_events');
  const integerCast = functionBody.indexOf("nullif(v_event->>'period','')::numeric::integer");
  assert.ok(periodGuard >= 0 && periodGuard < derivedReconciliation
    && periodGuard < eventInsert && periodGuard < integerCast,
  'period shape/range validation must precede reconciliation, insert, and integer cast');
});

test('batch correction refuses games outside completed status before processing operations', () => {
  const authorizationCheck = functionBody.indexOf('scorekeeping_admin_authorized_private');
  const completedCheck = functionBody.search(/v_game\.status::text\s+is\s+distinct\s+from\s+'completed'/i);
  const operationLoop = functionBody.indexOf('for v_operation in');
  assert.ok(authorizationCheck >= 0 && completedCheck > authorizationCheck && operationLoop > completedCheck,
    'completed-game guard must follow database admin authorization and precede event processing');
});

test('batch correction returns an exact persisted receipt only after locking the game', () => {
  const gameLock = functionBody.search(/from\s+public\.games\s+where\s+id\s*=\s*p_game_id\s+for\s+update/i);
  const receiptLookup = functionBody.indexOf('from public.stat_correction_batch_receipts');
  assert.match(sql, /p_request_id\s+uuid/i);
  assert.match(sql, /create table public\.stat_correction_batch_receipts/i);
  assert.ok(gameLock >= 0 && receiptLookup > gameLock,
    'the game row must be locked before checking the request receipt');
  for (const comparison of [
    /v_receipt\.request_id\s+is distinct from p_request_id/i,
    /v_receipt\.game_id\s+is distinct from p_game_id/i,
    /v_receipt\.changed_by\s+is distinct from p_changed_by/i,
    /v_receipt\.operations\s+is distinct from p_operations/i,
    /v_receipt\.reason\s+is distinct from p_reason/i,
  ]) assert.match(functionBody, comparison);
  assert.match(functionBody, /return v_receipt\.response/i);
  assert.match(functionBody, /insert into public\.stat_correction_batch_receipts/i);
  assert.match(sql, /revoke all on table public\.stat_correction_batch_receipts[\s\S]*?from public, anon, authenticated, service_role;/i);
});

test('batch correction enforces integer penalty minutes from 1 through 25 before writes', () => {
  const penaltyGuard = functionBody.indexOf("jsonb_typeof(v_event->'penalty_minutes')");
  const derivedReconciliation = functionBody.indexOf('reconcile_legacy_player_stats_private');
  const eventInsert = functionBody.indexOf('insert into public.game_events');
  assert.ok(penaltyGuard >= 0 && penaltyGuard < derivedReconciliation && penaltyGuard < eventInsert,
    'penalty shape and range validation must precede reconciliation and event writes');
  assert.match(functionBody, /v_penalty_minutes\s*<\s*1/i);
  assert.match(functionBody, /v_penalty_minutes\s*>\s*25/i);
  assert.match(functionBody, /v_penalty_minutes\s*<>\s*trunc\(v_penalty_minutes\)/i);
});
