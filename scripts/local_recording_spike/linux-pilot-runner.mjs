import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {openSync, closeSync, existsSync} from 'node:fs';
import {mkdir, copyFile, readFile, writeFile} from 'node:fs/promises';
import {connect, createServer} from 'node:net';
import {cpus, totalmem, release} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {until} from '../lib/spike_browser.mjs';
import {generateSource} from '../recording_spike/compose.mjs';

const [destination, browser = 'both', cameraMode = 'both'] = process.argv.slice(2);
assert(destination, 'Usage: linux-pilot-runner.mjs OUTPUT [both|firefox|chrome] [both|voices|cameras]');
assert(['both', 'firefox', 'chrome'].includes(browser));
assert(['both', 'voices', 'cameras'].includes(cameraMode));
const root = resolve(destination);
const fixtures = process.env.PILOT_FIXTURES ? resolve(process.env.PILOT_FIXTURES) : null;
const pulsePath = process.env.PILOT_PULSE_BIN || '';
const children = [];
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(QUALITY_|RECORDING_|FIREFOX_|CHROME_DEBUG_URL$|GUEST_CHROME_DEBUG_URL$)/.test(name)));
const report = {kernel: release(), cpu: cpus()[0]?.model, logical_cpus: cpus().length,
  memory_bytes: totalmem(), display: 'private Xvfb', cpu_budget: 'unconstrained', fixtures: fixtures || 'generated MP4s', runs: []};
const save = () => writeFile(join(root, 'pilot.json'), JSON.stringify(report, null, 2) + '\n');
await mkdir(dirname(root), {recursive: true});
await mkdir(root, {mode: 0o700});

function launch(name, cmd, args, extra = {}) {
  const log = join(root, name + '.log');
  const fd = openSync(log, 'wx', 0o600);
  const process = spawn(cmd, args, {env: {...env, ...extra}, detached: true, stdio: ['ignore', fd, fd]});
  closeSync(fd);
  const done = once(process, 'exit');
  done.catch(() => {});
  const job = {process, done, log};
  children.push(job);
  return job;
}

async function run(name, cmd, args, extra = {}) {
  const job = launch(name, cmd, args, extra);
  const [code] = await job.done;
  assert.equal(code, 0, name + ' failed. See ' + job.log);
}

async function listen(job, pattern, label) {
  let match;
  await until(async () => {
    match = (await readFile(job.log, 'utf8')).match(pattern);
    return !!match || job.process.exitCode !== null || job.process.signalCode !== null;
  }, label, 30000);
  assert(match, label + ' exited before becoming ready. See ' + job.log);
  return match[1];
}

async function stop(job) {
  if (!job.process.pid || job.process.exitCode !== null || job.process.signalCode !== null) return;
  process.kill(-job.process.pid, 'SIGTERM');
  const timer = setTimeout(() => {
    try { process.kill(-job.process.pid, 'SIGKILL'); } catch {}
  }, 5000);
  try { await job.done; } finally { clearTimeout(timer); }
}

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const {port} = server.address();
  await new Promise(resolve => server.close(resolve));
  return String(port);
}

async function chrome(name, profile) {
  const job = launch(name, process.env.PILOT_CHROME || 'google-chrome', [
    '--ozone-platform=x11', '--user-data-dir=' + profile, '--remote-debugging-port=0',
    '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', 'about:blank',
  ]);
  const socket = new URL(await listen(job, /DevTools listening on (ws:\/\/\S+)/, name));
  return [job, 'http://' + socket.host];
}

let databaseStarted = false;
try {
  if (fixtures) {
    for (const file of ['fixture.mp4', 'local-b.mp4']) await copyFile(join(fixtures, file), join(root, file));
  } else {
    await generateSource(join(root, 'fixture.mp4'));
    await generateSource(join(root, 'local-b.mp4'), {frequency: 280, hue: 90});
  }
  Object.assign(env, {
    MIX_ENV: 'dev', PGDATABASE: 'review_recording_spike_linux_pilot', PGPORT: await freePort(),
    LOCAL_RECORDING_OUTPUT: root, LOCAL_RECORDING_PORT: await freePort(),
    HOLOGRAM_START: '1', WAYLAND_DISPLAY: '', MOZ_ENABLE_WAYLAND: '0',
  });
  env.LOCAL_RECORDING_APP = 'http://localhost:' + env.LOCAL_RECORDING_PORT;
  const database = join(root, 'postgres');
  await run('database-init', 'initdb', ['-D', database, '-U', 'postgres', '--auth=trust', '--locale=C', '--encoding=UTF8']);
  await run('database-start', 'pg_ctl', ['-D', database, '-l', join(root, 'postgres.log'), '-o',
    '-h 127.0.0.1 -p ' + env.PGPORT + ' -k ' + JSON.stringify(root), 'start']);
  databaseStarted = true;
  await run('database-create', 'mix', ['ecto.create', '--no-compile']);
  await run('database-migrate', 'mix', ['ecto.migrate', '--no-compile', '--quiet']);

  // Reuse the lab's X11 helpers, which only send input to this lab display.
  assert(!existsSync('/tmp/.X11-unix/X103')&&!existsSync('/tmp/.X103-lock'), 'Private test display :103 is already in use');
  const display = launch('display', 'Xvfb', [':103', '-displayfd', '1', '-screen', '0', '1920x1440x24', '-nolisten', 'tcp']);
  env.DISPLAY = ':' + await listen(display, /^(103)$/m, 'private display');
  const manager = launch('window-manager', process.env.PILOT_PYTHON || 'python3',
    ['scripts/local_recording_spike/private-window-manager.py']);
  await listen(manager, /(configure\/focus manager ready)/, 'private window manager');
  const socket = join(root, 'pulse.sock');
  const pulseConfig = join(root, 'pulse.pa');
  await writeFile(pulseConfig, `load-module module-native-protocol-unix socket=${socket} auth-anonymous=1\nload-module module-null-sink sink_name=recording_pilot rate=48000 channels=2\nset-default-sink recording_pilot\n`);
  env.PULSE_SERVER = 'unix:' + socket;
  env.PULSE_RUNTIME_PATH = root;
  const pulse = launch('pulse', 'dbus-run-session', ['--', join(pulsePath, 'pulseaudio'), '--daemonize=no',
    '--exit-idle-time=-1', '--use-pid-file=no', '--disable-shm=yes', '--realtime=no', '-n', '--file=' + pulseConfig]);
  await until(async () => {
    assert.equal(pulse.process.exitCode, null, 'Private PulseAudio exited');
    return new Promise(resolve => {
      const client = connect(socket);
      client.once('error', () => resolve(false));
      client.once('connect', () => { client.end(); resolve(true); });
    });
  }, 'private audio sink', 15000);
  launch('server', 'mix', ['run', '--no-compile', '--no-start', '--no-halt', 'scripts/local_recording_spike/server.exs']);
  await until(async () => {
    try { return (await fetch(env.LOCAL_RECORDING_APP + '/__local_recording/', {signal: AbortSignal.timeout(1000)})).ok; }
    catch { return false; }
  }, 'local research server', 60000);

  for (const kind of browser === 'both' ? ['firefox', 'chrome'] : [browser]) {
    for (const mode of cameraMode === 'both' ? ['cameras', 'voices'] : [cameraMode]) {
      const name = kind + '-' + mode, output = join(root, name);
      const row = {browser: kind, devices: mode, output};
      report.runs.push(row);
      await mkdir(output);
      console.log('Starting', name);
      const jobs = [];
      try {
        const [guest, endpoint] = await chrome(name + '-chrome', join(output, 'chrome-profile'));
        jobs.push(guest);
        const flags = {CHROME_DEBUG_URL: endpoint, RECORDING_BROWSER: kind};
        if (kind === 'firefox') {
          const profile = join(output, 'firefox-profile');
          await mkdir(profile);
          const downloads = join(output, 'downloads');
          await mkdir(downloads);
          await writeFile(join(profile, 'user.js'), [
            'user_pref("media.autoplay.default", 0);',
            'user_pref("media.autoplay.block-webaudio", false);',
            'user_pref("startup.homepage_welcome_url", "");',
            'user_pref("browser.aboutwelcome.enabled", false);',
            'user_pref("browser.download.folderList", 2);',
            'user_pref("browser.download.dir", ' + JSON.stringify(downloads) + ');',
            'user_pref("browser.helperApps.neverAsk.saveToDisk", "video/webm,application/json");',
            'user_pref("browser.download.alwaysOpenPanel", false);',
          ].join('\n') + '\n');
          const host = launch(name + '-firefox', 'firefox', [
            '--no-remote', '--profile', profile, '--remote-debugging-port', '0', '--width', '1500', '--height', '1100', 'about:blank',
          ]);
          jobs.push(host);
          const websocket = await listen(host, /WebDriver BiDi listening on (ws:\/\/\S+)/, name + ' BiDi');
          Object.assign(flags, {FIREFOX_DEBUG_URL: websocket + '/session', FIREFOX_DOWNLOAD_DIR: downloads,
            FIREFOX_NATIVE_WINDOW: '1', FIREFOX_NATIVE_FOCUS: '1', GUEST_CHROME_DEBUG_URL: endpoint});
        }
        const capture = launch(name + '-capture', process.execPath, ['scripts/local_recording_spike/quality-harness.mjs'], {
          ...flags, LOCAL_RECORDING_OUTPUT: output, QUALITY_FIXTURE_ROOT: root, QUALITY_PILOT: '1',
          QUALITY_CAMERAS: mode === 'cameras' ? '1' : '0',
          QUALITY_AUDIO_CLOCK: process.env.PILOT_AUDIO_CLOCK || 'context-sample-clock',
        });
        jobs.push(capture);
        const source = join(output, 'quality.json');
        // Read the final report before teardown, including a failed run with a salvaged export.
        let result;
        await until(async () => {
          try { result = JSON.parse(await readFile(source, 'utf8')); } catch {}
          if (result && result.result !== 'running') return true;
          return capture.process.exitCode !== null || capture.process.signalCode !== null;
        }, name + ' capture', 360000);
        assert(result && result.result !== 'running', 'Capture exited before reporting. See ' + capture.log);
        row.capture = result.result;
        row.browser_version = result.browser;
        row.guest_browser_version = result.guest_browser;
        if (result.error) row.error = result.error;
        if (result.download?.video) {
          const validate = launch(name + '-validate', process.execPath, ['scripts/local_recording_spike/quality-validate.mjs'], {SOURCE_REPORT: source});
          await validate.done;
          const saved = JSON.parse(await readFile(join(output, 'quality-validation.json'), 'utf8'));
          const rates = saved.source_cadence.flatMap(phase => [phase.transient.distinct_source_fps, phase.steady.distinct_source_fps]);
          row.validation = saved.result;
          row.minimum_distinct_fps = rates.length ? Math.min(...rates) : null;
        }
      } catch (error) {
        row.error = error.stack;
      } finally {
        for (const job of jobs.reverse()) await stop(job);
        await save();
      }
      console.log(name, row.validation || row.capture || row.error);
    }
  }
  if (report.runs.some(row => row.validation !== 'pass')) process.exitCode = 1;
} catch (error) {
  report.error = error.stack;
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  for (const child of children.reverse()) await stop(child);
  if (databaseStarted) await run('database-stop', 'pg_ctl', ['-D', join(root, 'postgres'), '-m', 'fast', 'stop']);
  await save();
}
