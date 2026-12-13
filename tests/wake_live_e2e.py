#!/usr/bin/env python3
"""Automated live E2E integration suite for Crew Wake Stream + Local Watcher
across real agent harnesses (codex, agy, claude).

Runs against a hosted/dev Crew HTTPS endpoint (passed via --url) where the
harnesses already hold authorized MCP OAuth connections, and drives the full
feedback loop:
  1. Ready task -> agent wakes, claims, drafts, submits review, releases claim
  2. Request changes -> agent wakes, reads feedback, revises draft, resubmits
  3. Approve (+ option pick & preference note) -> agent wakes, records learning
     in its bucket notes, settles task without creating a duplicate review
  4. Reject (+ avoid rule) -> agent wakes, records avoid rule, settles task
"""

from __future__ import annotations

import argparse
import json
import os
import re
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


class CrewOwnerClient:
    def __init__(self, base_url: str, token: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token

    def request(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {
            "Authorization": self.token,
            "Content-Type": "application/json",
            "User-Agent": "pocketcontext-wake-e2e/1",
        }
        req = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"{method} {path} -> HTTP {exc.code}: {detail}") from exc

    def read(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self.request("POST", "/api/crew/read", payload)

    def write(
        self,
        action: str,
        data: dict[str, Any],
        record_id: str | None = None,
        expected_revision: int | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"action": action, "data": data}
        if record_id:
            body["id"] = record_id
        if expected_revision is not None:
            body["expected_revision"] = expected_revision
        return self.request("POST", "/api/crew/write", body)

    def wake_token(self, topics: list[str] | None = None) -> str:
        body: dict[str, Any] = {}
        if topics:
            body["topics"] = topics
        res = self.request("POST", "/api/crew/wake-token", body)
        tok = res.get("token", "")
        if not tok:
            raise RuntimeError(f"wake-token returned no token: {res}")
        return tok


def authenticate_via_dev_otp(base_url: str, email: str, otp_log: Path) -> str:
    """Requests an OTP email, reads the link/code from the local dev SMTP sink,
    and exchanges it for an owner session token."""
    base_url = base_url.rstrip("/")
    before_size = otp_log.stat().st_size if otp_log.exists() else 0
    req = urllib.request.Request(
        f"{base_url}/api/collections/users/request-otp",
        data=json.dumps({"email": email}).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "pocketcontext-wake-e2e/1"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        otp_reply = json.loads(resp.read().decode("utf-8"))
    otp_id = otp_reply["otpId"]

    deadline = time.time() + 15
    otp_secret = ""
    while time.time() < deadline:
        if otp_log.exists() and otp_log.stat().st_size > before_size:
            text = otp_log.read_text(encoding="utf-8")[before_size:]
            m = re.search(rf"otp=([A-Za-z0-9]+)&otpId={re.escape(otp_id)}", text)
            if m:
                otp_secret = m.group(1)
                break
        time.sleep(0.2)
    if not otp_secret:
        raise RuntimeError(f"Timed out waiting for OTP for {otp_id} in {otp_log}")

    auth_req = urllib.request.Request(
        f"{base_url}/api/collections/users/auth-with-otp",
        data=json.dumps({"otpId": otp_id, "password": otp_secret}).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "pocketcontext-wake-e2e/1"},
        method="POST",
    )
    with urllib.request.urlopen(auth_req, timeout=15) as resp:
        auth_reply = json.loads(resp.read().decode("utf-8"))
    return auth_reply["token"]


def wait_until(desc: str, timeout: float, fn):
    deadline = time.time() + timeout
    last_val = None
    while time.time() < deadline:
        last_val = fn()
        if last_val:
            return last_val
        time.sleep(1.5)
    raise TimeoutError(f"Timed out after {timeout:.0f}s waiting for: {desc} (last={last_val})")


def review_text(review: dict[str, Any]) -> str:
    parts = [str(review.get("draft") or "")]
    for opt in review.get("options") or []:
        if isinstance(opt, dict):
            parts.append(str(opt.get("label") or ""))
            parts.append(str(opt.get("body") or ""))
    return "\n".join(parts)


def build_decision_data(review: dict[str, Any], decision: str, note: str) -> dict[str, Any]:
    data: dict[str, Any] = {"decision": decision, "note": note}
    options = review.get("options") or []
    if options:
        opt_decs = []
        for idx, opt in enumerate(options):
            key = opt.get("key")
            if not key:
                continue
            if decision == "approved":
                # Pick option B (index 1) when available, else first option.
                pick_idx = 1 if len(options) > 1 else 0
                opt_dec = "approved" if idx == pick_idx else "rejected"
            else:
                opt_dec = "rejected"
            entry: dict[str, Any] = {"key": key, "decision": opt_dec}
            opt_decs.append(entry)
        if opt_decs:
            data["option_decisions"] = opt_decs
    return data


def notes_and_comments_text(client: CrewOwnerClient, bucket_id: str, task_id: str) -> str:
    chunks: list[str] = []
    notes = client.read({"collection": "notes", "parent": bucket_id, "fields": ["title", "body"], "limit": 50})
    for n in notes.get("items") or []:
        chunks.append(f"{n.get('title', '')}\n{n.get('body', '')}")
    events = client.read({"collection": "events", "parent": task_id, "limit": 50})
    for ev in events.get("items") or []:
        if ev.get("action") == "task.comment":
            chunks.append(json.dumps(ev.get("changes") or {}))
            chunks.append(str(ev.get("reason") or ""))
    return "\n".join(chunks)


def run_harness_suite(
    client: CrewOwnerClient,
    binary: Path,
    base_url: str,
    wake_token: str,
    runner: str,
    mcp_server: str,
    cwd: Path,
    timeout: float,
    keep_records: bool,
) -> dict[str, Any]:
    started = time.time()
    tag = f"e2e-{runner}-{int(started) % 100000}"
    print(f"\n==================== [{runner.upper()}] starting ({tag}) ====================", flush=True)

    # Create isolated test agent & bucket for this harness run.
    agent = client.write(
        "agent.create",
        {
            "name": tag,
            "instructions": (
                f"You are {tag}, an automated test agent in PocketContext Crew. "
                "Always follow task instructions concisely, use draft_options when multiple options are requested, "
                "request human review with review.request, release your claim with task.release, "
                "and whenever an owner approves or rejects a review with a note, save the durable learning/preference "
                "into a Markdown note in your responsible bucket and set the task on_hold without opening a duplicate review."
            ),
        },
    )
    agent_id = agent["id"]
    bucket = client.write(
        "bucket.create",
        {"name": f"{tag}-notes", "responsible_agent": agent_id},
    )
    bucket_id = bucket["id"]

    # Launch real pocketcontext-crew watch subprocess targeting this agent's opaque topic.
    scoped_token = client.wake_token(topics=[agent_id])
    cmd = [
        str(binary),
        "watch",
        "--url",
        base_url,
        "--wake-token",
        scoped_token,
        "--topic",
        agent_id,
        "--runner",
        runner,
        "--mcp-server",
        mcp_server,
        "--agent",
        tag,
        "--cwd",
        str(cwd),
    ]
    watch_log_path = Path(f"/tmp/crew-watch-{tag}.log")
    watch_log = watch_log_path.open("w", encoding="utf-8")
    proc = subprocess.Popen(cmd, stdout=watch_log, stderr=subprocess.STDOUT, cwd=str(cwd))

    created_tasks: list[tuple[str, int]] = []
    results: dict[str, Any] = {"runner": runner, "agent": tag, "scenarios": {}, "log": str(watch_log_path)}

    try:
        # Wait until SSE connects before creating tasks.
        wait_until(
            f"{runner} watcher SSE connected",
            15,
            lambda: "SSE connected" in watch_log_path.read_text(encoding="utf-8", errors="replace"),
        )
        print(f"[{runner}] watcher SSE connected (log: {watch_log_path})", flush=True)

        # ---- Scenario 1: Ready task -> draft (A/B/C options) -> review.request ----
        t1 = client.write(
            "task.create",
            {
                "title": f"[{runner}] Launch tagline options",
                "description": (
                    "Create two or three short tagline options (keys A, B, C) in draft_options "
                    "for PocketContext Crew, then call review.request and task.release."
                ),
                "assigned_agent": agent_id,
                "readiness": "ready",
            },
        )
        t1_id = t1["id"]
        created_tasks.append((t1_id, t1["revision"]))

        def find_pending_review(task_id: str, exclude_ids: set[str] | None = None):
            revs = client.read({"collection": "reviews", "parent": task_id, "limit": 20}).get("items") or []
            for r in revs:
                if r.get("status") == "pending" and (not exclude_ids or r["id"] not in exclude_ids):
                    return r
            return None

        r1 = wait_until(f"{runner} scenario 1 pending review", timeout, lambda: find_pending_review(t1_id))
        t1_after_s1 = client.read({"collection": "tasks", "id": t1_id})["items"][0]
        assert t1_after_s1["status"] == "needs_review", f"expected needs_review, got {t1_after_s1}"
        results["scenarios"]["1_ready_to_review"] = {
            "pass": True,
            "review_id": r1["id"],
            "has_options": bool(r1.get("options")),
            "claim_state_after": t1_after_s1.get("claim_state", ""),
        }
        print(f"[{runner}] PASS Scenario 1 (Ready -> Review {r1['id']}, options={len(r1.get('options') or [])})", flush=True)

        # ---- Scenario 2: Request changes -> agent wakes -> revised review with SUNRISE ----
        dec_change = build_decision_data(
            r1,
            "changes_requested",
            "Please include the exact token SUNRISE_42 in the revised draft/options and submit a new review.",
        )
        client.write("review.decide", dec_change, record_id=r1["id"], expected_revision=r1["revision"])

        def find_revised_review():
            r = find_pending_review(t1_id, exclude_ids={r1["id"]})
            if r and "SUNRISE_42" in review_text(r):
                return r
            return None

        r2 = wait_until(f"{runner} scenario 2 revised review containing SUNRISE_42", timeout, find_revised_review)
        results["scenarios"]["2_request_changes"] = {"pass": True, "review_id": r2["id"]}
        print(f"[{runner}] PASS Scenario 2 (Request changes -> Revised Review {r2['id']} with SUNRISE_42)", flush=True)

        # ---- Scenario 3: Approve (option pick + preference note) -> learning note & NO duplicate review ----
        dec_approve = build_decision_data(
            r2,
            "approved",
            "Approved! Remember for future work: owner prefers NORDIC_STYLE_99 concise copy. Save this learning in your bucket notes and put the task on hold.",
        )
        client.write("review.decide", dec_approve, record_id=r2["id"], expected_revision=r2["revision"])

        def check_approve_learning():
            task_now = client.read({"collection": "tasks", "id": t1_id})["items"][0]
            text = notes_and_comments_text(client, bucket_id, t1_id)
            settled = task_now["readiness"] == "waiting" or task_now["status"] in ("done", "wont_do")
            if "NORDIC_STYLE_99" in text and settled:
                return {"task": task_now, "learned_in_notes": "NORDIC_STYLE_99" in text}
            return None

        s3 = wait_until(f"{runner} scenario 3 approve learning (NORDIC_STYLE_99) + task settled", timeout, check_approve_learning)
        dup = find_pending_review(t1_id, exclude_ids={r1["id"], r2["id"]})
        if dup is not None:
            raise AssertionError(f"Scenario 3 created a duplicate pending review on Approve: {dup['id']}")
        results["scenarios"]["3_approve_feedback_loop"] = {
            "pass": True,
            "task_status": s3["task"]["status"],
            "task_readiness": s3["task"]["readiness"],
        }
        print(f"[{runner}] PASS Scenario 3 (Approve -> learned NORDIC_STYLE_99, settled, 0 duplicate reviews)", flush=True)

        # ---- Scenario 4: Reject (+ avoid rule) -> learning note & task settled ----
        t2 = client.write(
            "task.create",
            {
                "title": f"[{runner}] Quick announcement draft",
                "description": "Draft a 1-line announcement in draft, call review.request, and release your claim.",
                "assigned_agent": agent_id,
                "readiness": "ready",
            },
        )
        t2_id = t2["id"]
        created_tasks.append((t2_id, t2["revision"]))
        r3 = wait_until(f"{runner} scenario 4 initial review", timeout, lambda: find_pending_review(t2_id))
        dec_reject = build_decision_data(
            r3,
            "rejected",
            "Rejected: never use BANANA_FORBIDDEN_77 style. Record this rule in your bucket notes and put the task on hold without resubmitting.",
        )
        client.write("review.decide", dec_reject, record_id=r3["id"], expected_revision=r3["revision"])

        def check_reject_learning():
            task_now = client.read({"collection": "tasks", "id": t2_id})["items"][0]
            text = notes_and_comments_text(client, bucket_id, t2_id)
            settled = task_now["readiness"] == "waiting" or task_now["status"] in ("done", "wont_do")
            if "BANANA_FORBIDDEN_77" in text and settled:
                return {"task": task_now}
            return None

        s4 = wait_until(f"{runner} scenario 4 reject learning (BANANA_FORBIDDEN_77) + task settled", timeout, check_reject_learning)
        dup2 = find_pending_review(t2_id, exclude_ids={r3["id"]})
        if dup2 is not None:
            raise AssertionError(f"Scenario 4 created a duplicate pending review on Reject: {dup2['id']}")
        results["scenarios"]["4_reject_feedback_loop"] = {
            "pass": True,
            "task_status": s4["task"]["status"],
            "task_readiness": s4["task"]["readiness"],
        }
        print(f"[{runner}] PASS Scenario 4 (Reject -> learned BANANA_FORBIDDEN_77, settled, 0 duplicate reviews)", flush=True)

        results["ok"] = True
        results["elapsed_s"] = round(time.time() - started, 1)
        return results
    except Exception as exc:
        results["ok"] = False
        results["error"] = str(exc)
        results["elapsed_s"] = round(time.time() - started, 1)
        print(f"[{runner}] FAIL: {exc} (see {watch_log_path})", flush=True)
        return results
    finally:
        proc.send_signal(signal.SIGTERM)
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
        watch_log.close()
        if not keep_records:
            # Cleanly archive synthetic test tasks, bucket, and agent so dev board stays tidy.
            for tid, _ in created_tasks:
                try:
                    cur = client.read({"collection": "tasks", "id": tid})["items"][0]
                    client.write("task.update", {"archived": True}, record_id=tid, expected_revision=cur["revision"])
                except Exception:
                    pass
            try:
                cur_b = client.read({"collection": "buckets", "id": bucket_id})["items"][0]
                client.write("bucket.update", {"archived": True}, record_id=bucket_id, expected_revision=cur_b["revision"])
            except Exception:
                pass
            try:
                cur_a = client.read({"collection": "agents", "id": agent_id})["items"][0]
                client.write("agent.update", {"archived": True}, record_id=agent_id, expected_revision=cur_a["revision"])
            except Exception:
                pass


def run_multi_harness_isolation(
    client: CrewOwnerClient,
    binary: Path,
    base_url: str,
    runners: list[str],
    mcp_server: str,
    cwd: Path,
    timeout: float,
    keep_records: bool,
) -> dict[str, Any]:
    """Starts ALL requested harnesses simultaneously (each with its own topic-scoped
    wake token + dedicated Crew agent), creates one Ready task per agent sequentially,
    and verifies that ONLY the assigned harness wakes and executes while every other
    harness receives ZERO doorbell wakes."""
    started = time.time()
    ts = int(started) % 100000
    print(f"\n==================== [MULTI-HARNESS ISOLATION: {','.join(runners)}] ====================", flush=True)

    agents: dict[str, dict[str, Any]] = {}
    procs: dict[str, subprocess.Popen] = {}
    log_paths: dict[str, Path] = {}
    log_files: dict[str, Any] = {}
    created_tasks: list[str] = []
    res: dict[str, Any] = {"mode": "multi_harness_isolation", "runners": runners, "checks": {}, "logs": {}}

    try:
        for r in runners:
            name = f"iso-{r}-{ts}"
            ag = client.write(
                "agent.create",
                {
                    "name": name,
                    "instructions": (
                        f"You are {name}. When a Ready task arrives, claim it, write the exact requested reply "
                        "into draft, submit review.request, and release your claim."
                    ),
                },
            )
            agents[r] = ag
            scoped_tok = client.wake_token(topics=[ag["id"]])
            lp = Path(f"/tmp/crew-watch-{name}.log")
            lf = lp.open("w", encoding="utf-8")
            log_paths[r] = lp
            log_files[r] = lf
            res["logs"][r] = str(lp)
            cmd = [
                str(binary),
                "watch",
                "--url",
                base_url,
                "--wake-token",
                scoped_tok,
                "--topic",
                ag["id"],
                "--agent",
                name,
                "--runner",
                r,
                "--mcp-server",
                mcp_server,
                "--cwd",
                str(cwd),
            ]
            procs[r] = subprocess.Popen(cmd, stdout=lf, stderr=subprocess.STDOUT, cwd=str(cwd))

        for r in runners:
            wait_until(
                f"{r} watcher SSE connected",
                15,
                lambda rr=r: "SSE connected" in log_paths[rr].read_text(encoding="utf-8", errors="replace"),
            )
        print(f"[multi] all {len(runners)} watchers SSE connected simultaneously", flush=True)

        def wake_count(runner_name: str) -> int:
            txt = log_paths[runner_name].read_text(encoding="utf-8", errors="replace")
            return txt.count("doorbell wake received")

        def find_pending_review(task_id: str):
            revs = client.read({"collection": "reviews", "parent": task_id, "limit": 10}).get("items") or []
            for rv in revs:
                if rv.get("status") == "pending":
                    return rv
            return None

        for target_runner in runners:
            before_counts = {r: wake_count(r) for r in runners}
            marker = f"ONLY_{target_runner.upper()}_{ts}"
            t = client.write(
                "task.create",
                {
                    "title": f"[iso] Reply {marker}",
                    "description": f"Save the exact text {marker} in draft, call review.request, and call task.release.",
                    "assigned_agent": agents[target_runner]["id"],
                    "readiness": "ready",
                },
            )
            created_tasks.append(t["id"])
            rev = wait_until(
                f"{target_runner} review containing {marker}",
                timeout,
                lambda tid=t["id"], mk=marker: (
                    rv if (rv := find_pending_review(tid)) and mk in review_text(rv) else None
                ),
            )
            # Small settle window to ensure no stray wakes hit other watchers.
            time.sleep(2.0)
            after_counts = {r: wake_count(r) for r in runners}
            deltas = {r: after_counts[r] - before_counts[r] for r in runners}
            for other in runners:
                if other != target_runner and deltas[other] != 0:
                    raise AssertionError(
                        f"Isolation violation! Task for {target_runner} woke {other} ({deltas[other]} wakes)"
                    )
            if deltas[target_runner] < 1:
                raise AssertionError(f"Expected wake for {target_runner}, got deltas={deltas}")
            res["checks"][target_runner] = {"pass": True, "review_id": rev["id"], "wake_deltas": deltas}
            print(f"[multi] PASS {target_runner}: review={rev['id']} wake_deltas={deltas}", flush=True)

        res["ok"] = True
        res["elapsed_s"] = round(time.time() - started, 1)
        return res
    except Exception as exc:
        res["ok"] = False
        res["error"] = str(exc)
        res["elapsed_s"] = round(time.time() - started, 1)
        print(f"[multi] FAIL: {exc}", flush=True)
        return res
    finally:
        for p in procs.values():
            p.send_signal(signal.SIGTERM)
        for p in procs.values():
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait(timeout=5)
        for lf in log_files.values():
            lf.close()
        if not keep_records:
            for tid in created_tasks:
                try:
                    cur = client.read({"collection": "tasks", "id": tid})["items"][0]
                    client.write("task.update", {"archived": True}, record_id=tid, expected_revision=cur["revision"])
                except Exception:
                    pass
            for ag in agents.values():
                try:
                    cur = client.read({"collection": "agents", "id": ag["id"]})["items"][0]
                    client.write("agent.update", {"archived": True}, record_id=ag["id"], expected_revision=cur["revision"])
                except Exception:
                    pass


def main() -> int:
    parser = argparse.ArgumentParser(description="Live E2E wake integration suite for Crew across codex, agy, claude")
    parser.add_argument("--url", required=True, help="Crew base URL (e.g. https://crew.example.test)")
    parser.add_argument("--binary", default="bin/pocketcontext-crew")
    parser.add_argument("--runners", default="codex,agy,claude", help="Comma-separated runners to test")
    parser.add_argument("--mcp-server", default="crew", help="Configured MCP server name in the harnesses")
    parser.add_argument("--email", default="", help="Owner email for dev OTP sign-in (when using --otp-log)")
    parser.add_argument("--otp-log", default="")
    parser.add_argument("--owner-token", default=os.environ.get("CREW_OWNER_TOKEN", ""))
    parser.add_argument("--cwd", default=os.getcwd())
    parser.add_argument("--timeout", type=float, default=120.0)
    parser.add_argument("--keep-records", action="store_true")
    parser.add_argument("--multi-harness", action="store_true", help="Run simultaneous multi-harness topic isolation test")
    args = parser.parse_args()

    token = args.owner_token
    if not token:
        if not args.otp_log:
            raise SystemExit("Pass --owner-token or --otp-log to authenticate as owner")
        token = authenticate_via_dev_otp(args.url, args.email, Path(args.otp_log))

    client = CrewOwnerClient(args.url, token)
    runners = [r.strip() for r in args.runners.split(",") if r.strip()]
    if args.multi_harness:
        res = run_multi_harness_isolation(
            client=client,
            binary=Path(args.binary).resolve(),
            base_url=args.url,
            runners=runners,
            mcp_server=args.mcp_server,
            cwd=Path(args.cwd).resolve(),
            timeout=args.timeout,
            keep_records=args.keep_records,
        )
        print("\n==================== SUMMARY ====================")
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1

    wake_token = client.wake_token()
    summary = []
    for r in runners:
        res = run_harness_suite(
            client=client,
            binary=Path(args.binary).resolve(),
            base_url=args.url,
            wake_token=wake_token,
            runner=r,
            mcp_server=args.mcp_server,
            cwd=Path(args.cwd).resolve(),
            timeout=args.timeout,
            keep_records=args.keep_records,
        )
        summary.append(res)

    print("\n==================== SUMMARY ====================")
    print(json.dumps(summary, indent=2))
    return 0 if all(item.get("ok") for item in summary) else 1


if __name__ == "__main__":
    sys.exit(main())
