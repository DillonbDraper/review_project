import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {openSync, closeSync, existsSync} from "node:fs";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {connect, createServer} from "node:net";
import {join, resolve} from "node:path";
import {until} from "../lib/spike_browser.mjs";

const [check, browser, destination] = process.argv.slice(2);
assert(
  ["room", "youtube"].includes(check) && ["chrome", "firefox"].includes(browser) && destination,
  "Usage: node scripts/recording/run.mjs room|youtube chrome|firefox NEW_DIRECTORY",
);
const root = resolve(destination);
await mkdir(root, {mode: 0o700});
const children = [];
const env = {
  ...process.env,
  MIX_ENV: "dev",
  HOLOGRAM_START: "1",
  MOZ_ENABLE_WAYLAND: "0",
  WAYLAND_DISPLAY: "",
  PGDATABASE: "review_recording_check",
  PGPORT: await freePort(),
  PORT: await freePort(),
  REPLAY_STORAGE_DIRECTORY: join(root, "replay-storage"),
  PLAYBACK_FIXTURE: join(root, "login.json"),
  RECORDING_BROWSER: browser,
  RECORDING_OUTPUT: root,
};
delete env.CONFERENCE_ICE_CONFIG;
env.RECORDING_APP = "http://localhost:" + env.PORT;
const downloads = join(root, "downloads");
await mkdir(downloads);
function launch(name, cmd, args, environment = env) {
  const log = join(root, name + ".log");
  const fd = openSync(log, "wx", 0o600);
  const process = spawn(cmd, args, {env: environment, detached: true, stdio: ["ignore", fd, fd]});
  closeSync(fd);
  const done = once(process, "exit");
  done.catch(() => {});
  const job = {process, done, log};
  children.push(job);
  return job;
}

async function run(name, cmd, args) {
  const job = launch(name, cmd, args);
  const [code] = await job.done;
  assert.equal(code, 0, name + " failed. See " + job.log);
}

async function listen(job, pattern, label) {
  let match;
  await until(
    async () => {
      match = (await readFile(job.log, "utf8")).match(pattern);
      return !!match || job.process.exitCode !== null || job.process.signalCode !== null;
    },
    label,
    30000,
  );
  assert(match, label + " exited before becoming ready. See " + job.log);
  return match[1];
}

async function stop(job) {
  if (!job.process.pid || job.process.exitCode !== null || job.process.signalCode !== null) return;
  try {
    process.kill(-job.process.pid, "SIGTERM");
  } catch (error) {
    if (error.code === "ESRCH") return;
    throw error;
  }
  const timer = setTimeout(() => {
    try {
      process.kill(-job.process.pid, "SIGKILL");
    } catch {}
  }, 5000);
  try {
    await job.done;
  } finally {
    clearTimeout(timer);
  }
}

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const {port} = server.address();
  await new Promise((resolve) => server.close(resolve));
  return String(port);
}

async function startBrowsers() {
  // Chrome can move into a separate systemd scope through the desktop bus.
  // Keep it in the runner's resource limits without changing Firefox's bus.
  const chromeEnv = {...env, DBUS_SESSION_BUS_ADDRESS: "unix:path=" + join(root, "no-desktop-bus")};
  const chrome = launch(
    "chrome",
    env.RECORDING_CHROME || "google-chrome",
    [
      "--ozone-platform=x11",
      "--user-data-dir=" + join(root, "chrome-profile"),
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
      "--autoplay-policy=no-user-gesture-required",
      ...(browser === "chrome" && check === "youtube"
        ? ["--auto-select-tab-capture-source-by-title=Recording verification"]
        : []),
      "about:blank",
    ],
    chromeEnv,
  );
  const url = await listen(chrome, /DevTools listening on (ws:\/\/\S+)/, "Chrome");
  env.CHROME_DEBUG_URL = "http://" + new URL(url).host;
  if (browser === "chrome") return;
  const firefoxProfile = join(root, "firefox-profile");
  await mkdir(firefoxProfile);
  await writeFile(
    join(firefoxProfile, "user.js"),
    [
      'user_pref("browser.sessionstore.resume_from_crash", false);',
      'user_pref("media.autoplay.default", 0);',
      'user_pref("media.autoplay.block-webaudio", false);',
      'user_pref("startup.homepage_welcome_url", "");',
      'user_pref("browser.aboutwelcome.enabled", false);',
      'user_pref("browser.download.folderList", 2);',
      'user_pref("browser.download.dir", ' + JSON.stringify(downloads) + ");",
      'user_pref("browser.helperApps.neverAsk.saveToDisk", "video/webm,application/json");',
      'user_pref("browser.download.alwaysOpenPanel", false);',
    ].join("\n") + "\n",
  );

  const firefox = launch("firefox", "firefox", [
    "--no-remote",
    "--profile",
    firefoxProfile,
    "--remote-debugging-port",
    "0",
    "--width",
    "1500",
    "--height",
    "1100",
    "about:blank",
  ]);
  env.FIREFOX_DEBUG_URL =
    (await listen(firefox, /WebDriver BiDi listening on (ws:\/\/\S+)/, "Firefox")) + "/session";
}

async function startApp() {
  const database = join(root, "postgres");
  await run("init", "initdb", [
    "-D",
    database,
    "-U",
    "postgres",
    "--auth=trust",
    "--locale=C",
    "--encoding=UTF8",
  ]);
  const postgres = launch("postgres", "postgres", [
    "-D",
    database,
    "-h",
    "127.0.0.1",
    "-p",
    env.PGPORT,
    "-k",
    root,
  ]);
  await listen(postgres, /database system is ready to accept connections/, "PostgreSQL");
  await run("create", "mix", ["ecto.create", "--no-compile"]);
  await run("migrate", "mix", ["ecto.migrate", "--no-compile", "--quiet"]);
  const server = launch("server", "mix", [
    "run",
    "--no-compile",
    "--no-start",
    "--no-halt",
    "scripts/recording/server.exs",
  ]);
  await until(
    async () =>
      server.process.exitCode !== null ||
      (existsSync(env.PLAYBACK_FIXTURE) &&
        (await fetch(env.RECORDING_APP + "/healthz", {signal: AbortSignal.timeout(1000)})).ok),
    "Phoenix",
    60000,
  );
  assert.equal(server.process.exitCode, null, "See " + server.log);
  const response = await fetch(env.RECORDING_APP + "/watch", {signal: AbortSignal.timeout(15000)});
  await response.body?.cancel();
  assert.equal(response.status, 200, "Workspace failed to render. See " + server.log);
}

async function startDesktop() {
  const managed = browser === "firefox";
  if (managed)
    assert(
      !existsSync("/tmp/.X11-unix/X103") && !existsSync("/tmp/.X103-lock"),
      "Private test display :103 is already in use",
    );
  const display = launch("display", "Xvfb", [
    ...(managed ? [":103"] : []),
    "-displayfd",
    "1",
    "-screen",
    "0",
    "1920x1440x24",
    "-nolisten",
    "tcp",
  ]);
  env.DISPLAY = ":" + (await listen(display, /^(\d+)$/m, "private display"));
  if (managed) {
    assert.equal(env.DISPLAY, ":103");
    const manager = launch("window-manager", env.RECORDING_PYTHON || "python3", [
      "scripts/recording/private-window-manager.py",
    ]);
    await listen(manager, /(configure\/focus manager ready)/, "private window manager");
  }
  const socket = join(root, "pulse.sock");
  const pulseConfig = join(root, "pulse.pa");
  await writeFile(
    pulseConfig,
    `load-module module-native-protocol-unix socket=${socket} auth-anonymous=1\nload-module module-null-sink sink_name=recording rate=48000 channels=2\nset-default-sink recording\n`,
  );
  env.PULSE_SERVER = "unix:" + socket;
  env.PULSE_RUNTIME_PATH = root;
  const pulse = launch("pulse", "dbus-run-session", [
    "--",
    env.RECORDING_PULSE || "pulseaudio",
    "--daemonize=no",
    "--exit-idle-time=-1",
    "--use-pid-file=no",
    "--disable-shm=yes",
    "--realtime=no",
    "-n",
    "--file=" + pulseConfig,
  ]);
  await until(
    async () => {
      assert.equal(pulse.process.exitCode, null, "Private PulseAudio exited");
      return new Promise((resolve) => {
        const client = connect(socket);
        client.once("error", () => resolve(false));
        client.once("connect", () => {
          client.end();
          resolve(true);
        });
      });
    },
    "private audio sink",
    15000,
  );

  return display;
}

async function runScenario(display) {
  const job = launch(check, process.execPath, ["scripts/recording/" + check + ".mjs"]);
  if (check === "youtube" && browser === "firefox") {
    const {selectFirefoxWindow} = await import("./private-picker.mjs");
    for (let attempt = 1; attempt <= 2; attempt++) {
      await until(
        async () =>
          job.process.exitCode !== null ||
          (await readFile(job.log, "utf8")).split("Waiting for native capture picker").length > attempt,
        "Firefox picker",
        120000,
      );
      if (job.process.exitCode !== null) break;
      assert.equal(display.process.exitCode, null);
      assert.equal(display.process.signalCode, null);
      await selectFirefoxWindow(env, 1);
    }
  }
  await until(() => job.process.exitCode !== null || job.process.signalCode !== null, check, 300000);
  assert.equal(job.process.exitCode, 0, "See " + job.log);
  console.log(await readFile(join(root, "report.json"), "utf8"));
}

async function cleanup() {
  for (const job of children.splice(0).reverse()) await stop(job);
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, async () => {
    await cleanup();
    process.exit(1);
  });
try {
  await run("media", "ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=640x360:rate=30:duration=30",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=220:sample_rate=48000:duration=30",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    join(root, "fixture.mp4"),
  ]);
  await startApp();
  const display = await startDesktop();
  await startBrowsers();
  await runScenario(display);
} finally {
  await cleanup();
}
