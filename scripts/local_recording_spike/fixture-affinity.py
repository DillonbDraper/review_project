"""Pin/verify only the owned benchmark's remote browser and helper processes."""
import datetime
import json
import os
import pathlib
import sys

root, output = map(lambda p: pathlib.Path(p).resolve(), sys.argv[1:3])
assert "/review_project/tmp/local-recording-spike/quality-20261130/" in str(root)
assert output.is_relative_to(root)
cpus = set(range(4, 16))
specs = [("guests/chrome-headed.pid", b"/guests/chrome-profile"),
         ("server/server.pid", b"local_recording_spike/server.exs"),
         ("pulse/pulse.pid", b"/tmp/review-recording-ff-20261130/research.pa"),
         ("display/xvfb.pid", b"Xvfb :103"),
         ("display/window-manager.pid", b"local_recording_spike/private-window-manager.py")]
groups = {}
for file, token in specs:
    pid = int((root / file).read_text())
    command = pathlib.Path("/proc", str(pid), "cmdline").read_bytes().replace(b"\0", b" ")
    assert token in command, "Owned fixture identity changed: " + file
    assert os.getpgid(pid) == pid
    groups[pid] = file
rows, repinned = [], []
for process in pathlib.Path("/proc").iterdir():
    if not process.name.isdigit():
        continue
    try:
        group = os.getpgid(int(process.name))
        if group not in groups:
            continue
        for task in (process / "task").iterdir():
            try:
                tid = int(task.name)
                mask = os.sched_getaffinity(tid)
                if "--pin" in sys.argv[3:] and not mask <= cpus:
                    os.sched_setaffinity(tid, cpus)
                    repinned.append(tid)
                    mask = os.sched_getaffinity(tid)
                rows.append({"pid": int(process.name), "tid": tid, "fixture": groups[group], "cpus": sorted(mask)})
            except ProcessLookupError:
                pass
    except (ProcessLookupError, FileNotFoundError, PermissionError):
        pass
out = {"date": datetime.datetime.now(datetime.timezone.utc).isoformat(), "threads": rows,
       "preflight_repinned_thread_ids": repinned,
       "pass": bool(rows) and all(set(t["cpus"]) <= cpus for t in rows)}
output.write_text(json.dumps(out, indent=2))
assert out["pass"], "Fixture affinity escaped onto recording-host CPUs"
print("Verified", len(rows), "fixture threads")
