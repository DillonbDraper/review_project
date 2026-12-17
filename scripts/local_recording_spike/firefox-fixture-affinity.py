"""Check only this runner's owned helper process groups, excluding Firefox."""
import datetime
import json
import os
import pathlib
import sys
root = pathlib.Path(sys.argv[1]).resolve()
assert '/review_project/tmp/local-recording-spike/firefox-compat-20261201/' in str(root)
output = pathlib.Path(sys.argv[2]).resolve()
assert output.is_relative_to(root)
owned = json.loads((root / 'ownership.json').read_text())
cpus = set(range(4, 16))
tokens = {'chrome-guests': b'chrome-guests-profile', 'server': b'local_recording_spike/server.exs',
          'pulse': b'research.pa', 'display': b'Xvfb', 'window-manager': b'private-window-manager.py'}
groups = {}
for job in owned['jobs']:
    if job['name'] not in tokens:
        continue
    pid = job['pid']
    command = pathlib.Path('/proc', str(pid), 'cmdline').read_bytes()
    assert tokens[job['name']] in command, 'Owned process identity changed'
    assert os.getpgid(pid) == pid
    groups[pid] = job['name']
rows = []
for process in pathlib.Path('/proc').iterdir():
    if not process.name.isdigit():
        continue
    try:
        label = groups.get(os.getpgid(int(process.name)))
        if not label:
            continue
        for task in (process / 'task').iterdir():
            try:
                mask = os.sched_getaffinity(int(task.name))
                if '--pin' in sys.argv[3:] and not mask <= cpus:
                    os.sched_setaffinity(int(task.name), cpus)
                    mask = os.sched_getaffinity(int(task.name))
                rows.append({'pid': int(process.name), 'tid': int(task.name), 'fixture': label, 'cpus': sorted(mask)})
            except ProcessLookupError:
                pass
    except (ProcessLookupError, FileNotFoundError, PermissionError):
        pass
out = {'date': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'threads': rows,
       'expected_cpus': sorted(cpus), 'pass': bool(rows) and all(set(r['cpus']) <= cpus for r in rows)}
output.write_text(json.dumps(out, indent=2))
assert out['pass'], 'A helper escaped the helper CPU set'
print('Verified', len(rows), 'helper threads on CPUs 4-15')
