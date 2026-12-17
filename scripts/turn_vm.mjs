// Reproducible, unprivileged local coturn VM. Node 24 + Nix + OpenSSH + OpenSSL.
import {spawn, spawnSync} from "node:child_process";
import {mkdirSync, chmodSync, existsSync, readFileSync, writeFileSync, copyFileSync, openSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {createConnection} from "node:net";
import {resolve, dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {detectLAN, prepareTLS} from "./start_mesh_lan.mjs";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const state = resolve(project, ".spike-turn"), runtime = resolve(state, "runtime");
const qmpPath = resolve(state, "qmp.sock");
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {cwd: project, encoding: "utf8", ...options});
  if (result.error || result.status !== 0) throw new Error(`${command} failed: ${result.error?.message || result.stderr || result.status}`);
  return result.stdout;
}
function ssh(args) {
  return run("ssh", ["-i", resolve(state, "admin"), "-p", "2223", "-o", "BatchMode=yes", "-o", "ConnectTimeout=3",
    "-o", "StrictHostKeyChecking=accept-new", "-o", `UserKnownHostsFile=${state}/known_hosts`, "root@127.0.0.1", ...args]);
}
async function qmp(command) {
  return new Promise((ok, fail) => {
    const socket = createConnection(qmpPath);
    let buffer = "", stage = 0;
    const timer = setTimeout(() => socket.destroy(new Error("QMP timeout")), 3000);
    socket.on("error", fail);
    socket.on("close", () => clearTimeout(timer));
    socket.on("data", data => {
      buffer += data;
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const value = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
        if (value.error) { socket.destroy(); fail(new Error(JSON.stringify(value.error))); return; }
        if (value.QMP) { socket.write('{"execute":"qmp_capabilities"}\n'); stage = 1; }
        else if ("return" in value && stage === 1) { socket.write(JSON.stringify({execute: command}) + "\n"); stage = 2; }
        else if ("return" in value && stage === 2) { socket.end(); ok(value.return); }
      }
    });
  });
}
async function main() {
  const command = process.argv[2] || "help";
  if (command === "help" || command === "--help") {
    console.log("node scripts/turn_vm.mjs build|start|status|logs|stop\nLocal KVM VM: 2 CPUs, 2 GiB RAM, 12 GiB sparse disk. LAN listeners 3478 UDP/TCP, 5349 TLS; UDP relay 49160–49259. SSH admin only on 127.0.0.1:2223. See docs/turn-spike.md."); return;
  }
  if (!["build", "start", "status", "logs", "stop"].includes(command)) throw new Error("Unknown command; use --help");
  if (command === "stop") {
    try { await qmp("system_powerdown"); }
    catch (error) { if (["ENOENT", "ECONNREFUSED"].includes(error.code)) { console.log("VM is stopped."); return; } throw error; }
    for (let count = 0; count < 60; count++) {
      await new Promise(ok => setTimeout(ok, 500));
      try { await qmp("query-status"); }
      catch (error) { if (["ENOENT", "ECONNREFUSED"].includes(error.code)) { console.log("VM stopped."); return; } throw error; }
    }
    throw new Error("Graceful shutdown is still pending; inspect the console log before starting again");
  }
  if (command === "status") {
    console.log(JSON.stringify(await qmp("query-status")));
    console.log(JSON.stringify({kvm: await qmp("query-kvm")}));
    console.log(ssh(["systemctl is-active coturn; turnserver --version; ss -lntu | head -12"])); return;
  }
  if (command === "logs") { console.log(ssh(["journalctl -u coturn -n 100 --no-pager"])); return; }
  const {ip} = detectLAN();
  mkdirSync(runtime, {recursive: true, mode: 0o700}); chmodSync(state, 0o700); chmodSync(runtime, 0o700);
  if (command === "build") {
    const lock = JSON.parse(readFileSync(resolve(project, "flake.lock"))).nodes.nixpkgs.locked;
    const url = `github:${lock.owner}/${lock.repo}/${lock.rev}?narHash=${encodeURIComponent(lock.narHash)}`;
    // Only the small configuration is imported, avoiding a copy of the database/media workspace.
    const expression = `import ${JSON.stringify(project + "/infra/turn-vm")} { nixpkgs = builtins.getFlake ${JSON.stringify(url)}; hostIP = ${JSON.stringify(ip)}; }`;
    run("nix", ["build", "--impure", "--expr", expression, "--out-link", resolve(state, "vm")], {stdio: "inherit"});
    writeFileSync(resolve(state, "build-ip"), ip); console.log(`Built coturn VM for ${ip}. Run: node scripts/turn_vm.mjs start`); return;
  }
  try { await qmp("query-status"); throw new Error("VM is already running"); }
  catch (error) { if (!["ENOENT", "ECONNREFUSED"].includes(error.code)) throw error; }
  if (!existsSync(resolve(state, "vm/bin/run-turn-spike-vm"))) throw new Error("Build the VM first");
  if (readFileSync(resolve(state, "build-ip"), "utf8") !== ip) throw new Error("LAN address changed; rebuild the VM before starting");
  if (!existsSync(resolve(runtime, "secret"))) writeFileSync(resolve(runtime, "secret"), randomBytes(32).toString("hex"), {mode: 0o600});
  if (!existsSync(resolve(state, "admin"))) run("ssh-keygen", ["-t", "ed25519", "-N", "", "-f", resolve(state, "admin")]);
  copyFileSync(resolve(state, "admin.pub"), resolve(runtime, "admin.pub"));
  // Firefox currently rejects literal-IP TURN-TLS URLs (Mozilla bug 2019255).
  // sslip.io resolves this research hostname to the encoded LAN IP; no DNS writes.
  const tlsHost = `${ip.replaceAll(".", "-")}.sslip.io`;
  const tls = prepareTLS(ip, resolve(project, ".spike-lan"), [tlsHost]);
  copyFileSync(tls.cert, resolve(runtime, "server.crt")); copyFileSync(tls.key, resolve(runtime, "server.key")); chmodSync(resolve(runtime, "server.key"), 0o600);
  writeFileSync(resolve(state, "app.json"), JSON.stringify({host: ip, tls_host: tlsHost, secret_file: resolve(runtime, "secret"), ttl_seconds: 3600}), {mode: 0o600});
  const fd = openSync(resolve(state, "console.log"), "a", 0o600);
  const child = spawn(resolve(state, "vm/bin/run-turn-spike-vm"), [], {cwd: state, detached: true, stdio: ["ignore", fd, fd],
    env: {...process.env, TURN_VM_RUNTIME: runtime, TURN_VM_QMP: qmpPath, NIX_DISK_IMAGE: resolve(state, "disk.qcow2")}});
  child.unref();
  for (let count = 0; count < 24; count++) {
    await new Promise(ok => setTimeout(ok, 5000));
    try {
      if (ssh(["systemctl is-active coturn"]).trim() === "active") {
        console.log(`READY: coturn VM at ${ip}:3478 (UDP/TCP), ${ip}:5349 (TLS).\nShared secret remains in ignored .spike-turn/runtime/secret.\nApp integration: TURN_SPIKE_CONFIG=${state}/app.json node scripts/start_mesh_lan.mjs\nStatus/logs: node scripts/turn_vm.mjs status|logs`); return;
      }
    } catch { /* booting */ }
  }
  throw new Error("VM did not become ready; inspect .spike-turn/console.log and run status/logs");
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
