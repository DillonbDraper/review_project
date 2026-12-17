"""Verify real thread affinity, CPU quota and memory cap for owned lab scopes."""
import datetime
import json
import os
import pathlib
import sys

browser, output = sys.argv[1:3]
assert browser in ("firefox", "chrome")
assert any(part in str(pathlib.Path(output).resolve()) for part in ("/quality-20261130/", "/firefox-compat-20261201/"))
cpus = {0, 1, 2, 3} if browser == "firefox" else {16, 17}
scope = "recording-modest-" + browser + "-20261130.scope"
cg = pathlib.Path("/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice") / scope
rows = []
repinned = []
if "--pin" in sys.argv[3:]:
    pids = (cg / "cgroup.procs").read_text().split()
    assert any(b"/review_project/tmp/local-recording-spike/" in pathlib.Path("/proc", pid, "cmdline").read_bytes() for pid in pids), "Scope does not contain an owned research browser"
    # Chrome's GPU process may expand its inherited mask during startup.
    # Apply this before a benchmark only; end checks never repair escaped masks.
    for pid in pids:
        try:
            for task in pathlib.Path("/proc", pid, "task").iterdir():
                try:
                    before = os.sched_getaffinity(int(task.name))
                    if not before <= cpus:
                        os.sched_setaffinity(int(task.name), cpus)
                        repinned.append(int(task.name))
                except ProcessLookupError:
                    pass
        except FileNotFoundError:
            pass
for pid in (cg / "cgroup.procs").read_text().split():
    try:
        tasks = list(pathlib.Path("/proc", pid, "task").iterdir())
    except FileNotFoundError:
        continue
    for task in tasks:
        try:
            rows.append({"pid": int(pid), "tid": int(task.name), "cpus": sorted(os.sched_getaffinity(int(task.name)))})
        except ProcessLookupError:
            pass
out = {"date": datetime.datetime.now(datetime.timezone.utc).isoformat(),
       "scope": scope, "expected_cpus": sorted(cpus), "threads": rows,
       "preflight_repinned_thread_ids": repinned,
       "cpu.max": (cg / "cpu.max").read_text().strip(),
       "memory.max": (cg / "memory.max").read_text().strip(),
       "memory_current_bytes": int((cg / "memory.current").read_text()),
       "memory_peak_bytes": int((cg / "memory.peak").read_text()),
       "memory.events": (cg / "memory.events").read_text().strip()}
out["pass"] = bool(rows) and all(set(row["cpus"]) <= cpus for row in rows)
out["pass"] = out["pass"] and out["cpu.max"] == ("400000 100000" if browser == "firefox" else "200000 100000")
out["pass"] = out["pass"] and int(out["memory.max"]) == (3 if browser == "firefox" else 2) * 1024**3
pathlib.Path(output).write_text(json.dumps(out, indent=2))
assert out["pass"], "Actual browser affinity or resource limit differs from the claimed budget"
print(browser, "verified", len(rows), "threads", sorted(cpus))
