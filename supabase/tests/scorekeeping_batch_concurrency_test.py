#!/usr/bin/env python3
"""Exercise same-request concurrent retries against a disposable PostgreSQL DB."""

from __future__ import annotations

import subprocess
import sys
import time


def psql(database_url: str, sql: str, *, wait: bool = True):
    command = [
        "psql",
        database_url,
        "-X",
        "-v",
        "ON_ERROR_STOP=1",
        "-qAt",
        "-c",
        sql,
    ]
    if wait:
        return subprocess.run(command, check=False, capture_output=True, text=True, timeout=15)
    return subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)


def fail(message: str, *results: subprocess.CompletedProcess[str] | tuple[str, str]) -> None:
    print(message, file=sys.stderr)
    for index, result in enumerate(results, start=1):
        stdout, stderr = (result.stdout, result.stderr) if not isinstance(result, tuple) else result
        if stdout.strip():
            print(f"session {index} stdout:\n{stdout}", file=sys.stderr)
        if stderr.strip():
            print(f"session {index} stderr:\n{stderr}", file=sys.stderr)
    raise SystemExit(1)


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(f"usage: {sys.argv[0]} postgresql://...")

    database_url = sys.argv[1]
    database_name = psql(database_url, "select current_database()")
    if database_name.returncode != 0:
        fail("could not identify the PostgreSQL test database", database_name)
    if not database_name.stdout.strip().startswith("blh_reliability_test"):
        raise SystemExit("refusing concurrency test outside a blh_reliability_test* database")

    game_id = "60000000-0000-4000-8000-000000000010"
    actor_id = "10000000-0000-4000-8000-000000000001"
    request_id = "80000000-0000-4000-8000-000000000035"
    client_event_id = "batch-concurrent-retry-event"
    reason = "concurrent retry acceptance"
    operations = (
        "[{\"operation\":\"add\",\"event\":{"
        f"\"client_event_id\":\"{client_event_id}\","
        "\"team_id\":\"50000000-0000-4000-8000-000000000001\","
        "\"team_type\":\"home\","
        "\"player_id\":\"10000000-0000-4000-8000-000000000011\","
        "\"event_type\":\"penalty\",\"period\":4,"
        "\"penalty_type\":\"minor\",\"penalty_minutes\":2}}]"
    )
    call = (
        "select public.correct_game_events_batch_atomic("
        f"'{game_id}','{actor_id}','{request_id}','{operations}'::jsonb,'{reason}');"
    )

    existing = psql(
        database_url,
        "select (select count(*) from public.game_events "
        f"where client_event_id='{client_event_id}') || '|' || "
        "(select count(*) from public.stat_correction_batch_receipts "
        f"where request_id='{request_id}');",
    )
    if existing.returncode != 0:
        fail("could not inspect the disposable concurrency-test rows", existing)
    if existing.stdout.strip() != "0|0":
        raise SystemExit("refusing to reuse a request/event identity in the disposable database")

    # Session A locks the game for the same duration that Session B will spend
    # waiting to replay. The function is then called and committed by Session A.
    held_lock = (
        "begin; do $$ begin "
        f"perform 1 from public.games where id='{game_id}' for update; "
        "perform pg_sleep(3); end $$; "
        f"{call} commit;"
    )
    session_a = psql(database_url, held_lock, wait=False)
    time.sleep(0.25)
    replay_started = time.monotonic()
    session_b = psql(database_url, call, wait=False)
    try:
        out_b, err_b = session_b.communicate(timeout=15)
        replay_elapsed = time.monotonic() - replay_started
        out_a, err_a = session_a.communicate(timeout=15)
    except subprocess.TimeoutExpired:
        session_a.kill()
        session_b.kill()
        out_a, err_a = session_a.communicate()
        out_b, err_b = session_b.communicate()
        fail("concurrent correction calls timed out", (out_a, err_a), (out_b, err_b))

    if session_a.returncode != 0 or session_b.returncode != 0:
        fail(
            "one of the concurrent correction calls failed",
            (out_a, err_a),
            (out_b, err_b),
        )
    if replay_elapsed < 2.0:
        fail(
            f"replay did not wait on the held game lock (elapsed {replay_elapsed:.2f}s)",
            (out_a, err_a),
            (out_b, err_b),
        )
    if out_a.strip() != out_b.strip():
        fail("concurrent retry returned a different response", (out_a, err_a), (out_b, err_b))

    counts = psql(
        database_url,
        "select (select count(*) from public.game_events "
        f"where client_event_id='{client_event_id}') || '|' || "
        "(select count(*) from public.game_audit_log "
        f"where game_id='{game_id}' and action='stat_correction_add' and reason='{reason}') || '|' || "
        "(select count(*) from public.stat_correction_batch_receipts "
        f"where request_id='{request_id}');",
    )
    if counts.returncode != 0:
        fail("could not verify concurrent correction write counts", counts)
    if counts.stdout.strip() != "1|1|1":
        fail(f"expected exactly one event/audit/receipt, got {counts.stdout.strip()}")

    print("concurrent same-request retry passed: both sessions returned the same response; one event, one audit, one receipt")


if __name__ == "__main__":
    main()
