// Development-only LAN launcher. Uses Node built-ins, OpenSSL and the project Nix environment.
import {spawn, spawnSync} from "node:child_process";
import {mkdirSync, existsSync, readFileSync, writeFileSync, chmodSync, openSync, readlinkSync, unlinkSync} from "node:fs";
import {createServer} from "node:http";
import {get} from "node:https";
import {X509Certificate} from "node:crypto";
import {isIP} from "node:net";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const privateIP = ip => isIP(ip) === 4 && (ip.startsWith("10.") || ip.startsWith("192.168.") || /^172\.(1[6-9]|2\d|3[01])\./.test(ip));
function run(command, args, opts = {}) {
  const result = spawnSync(command, args, {encoding: "utf8", ...opts});
  if (result.error || result.status !== 0) throw new Error(`${command} failed: ${result.error?.message || result.stderr || result.stdout}`);
  return result.stdout;
}
export function detectLAN() {
  const routes = JSON.parse(run("ip", ["-j", "-4", "route", "get", "1.1.1.1"]));
  const route = routes[0];
  if (!route || !privateIP(route.prefsrc)) throw new Error("No private IPv4 LAN route found. Pass --ip YOUR_LAN_IP.");
  const networks = JSON.parse(run("ip", ["-j", "-4", "route", "show", "dev", route.dev]));
  const subnet = networks.find(item => item.scope === "link" && item.dst.includes("/"))?.dst;
  return {ip: route.prefsrc, device: route.dev, subnet};
}
export function prepareTLS(ip, directory, dnsNames = []) {
  if (!privateIP(ip)) throw new Error("Use a private LAN IPv4 address (10/8, 172.16/12 or 192.168/16).");
  if (!Array.isArray(dnsNames) || dnsNames.some(name => typeof name !== "string" || name.length > 253 || !/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d-]+$/i.test(name))) throw new Error("Invalid certificate DNS name");
  mkdirSync(directory, {recursive: true, mode: 0o700}); chmodSync(directory, 0o700);
  const ca = resolve(directory, "root-ca.crt"), caKey = resolve(directory, "root-ca.key");
  const cert = resolve(directory, "server.crt"), key = resolve(directory, "server.key");
  if (!existsSync(ca) && !existsSync(caKey)) {
    run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "30",
      "-keyout", caKey, "-out", ca, "-subj", "/CN=Review Project 3B LAN Test CA",
      "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0", "-addext", "keyUsage=critical,keyCertSign,cRLSign"]);
    chmodSync(caKey, 0o600);
  }
  if (!existsSync(ca) || !existsSync(caKey)) throw new Error("Incomplete CA files. Restore the matching CA certificate/key pair before starting.");
  run("openssl", ["x509", "-in", ca, "-checkend", "86400", "-noout"]);
  const csr = resolve(directory, "server.csr"), extensions = resolve(directory, "server.ext");
  writeFileSync(extensions, `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:${ip},IP:127.0.0.1,DNS:localhost${dnsNames.map(name => `,DNS:${name}`).join("")}\n`);
  run("openssl", ["req", "-new", "-newkey", "rsa:2048", "-nodes", "-sha256", "-keyout", key,
    "-out", csr, "-subj", `/CN=${ip}`]); chmodSync(key, 0o600);
  run("openssl", ["x509", "-req", "-in", csr, "-CA", ca, "-CAkey", caKey, "-CAcreateserial",
    "-out", cert, "-days", "7", "-sha256", "-extfile", extensions]);
  run("openssl", ["verify", "-CAfile", ca, cert]);
  return {ca, cert, key, fingerprint: new X509Certificate(readFileSync(ca)).fingerprint256};
}
export function setupPage(ip, fingerprint) {
  if (!privateIP(ip) || !/^[A-F\d:]+$/i.test(fingerprint)) throw new Error("Invalid setup page parameters");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Watch party · device setup</title>
<style>body{font:17px/1.6 system-ui;background:#020617;color:#e2e8f0;max-width:760px;margin:8vh auto;padding:24px}a{color:#67e8f9}code{overflow-wrap:anywhere}li{margin:16px 0}h1{line-height:1.15}</style>
<h1>Join the five-device test</h1><p>This setup page provides the public test certificate. Camera and microphone testing happens at the HTTPS link below.</p>
<ol><li><a href="/root-ca.crt">Download the test CA certificate</a>. Compare its SHA-256 fingerprint with the test host:<br><code>${fingerprint}</code></li>
<li>Trust this certificate for websites on this test computer. Windows: import into the current user's Trusted Root Certification Authorities. Mac: import using Keychain Access and trust it for SSL. Firefox/Linux: Settings → Privacy &amp; Security → Certificates → View Certificates → Authorities → Import; trust it to identify websites.</li>
<li>Restart the browser after importing. Open <a href="https://${ip}:4001/dev/spikes/youtube-mesh-manual">the manual 3B test</a>. The page should open without a certificate warning.</li>
<li>Use real camera/microphone permissions and normal autoplay settings. The host creates a room and shares its guest link. Each guest joins, enables YouTube playback, starts media, then enables room audio.</li></ol>
<p>Start with headphones. Use a separate physical computer per person, ideally in separate rooms. Download each device's report before closing its tab. Remove the test CA from your trust store after testing.</p>
<p><a href="/instructions">Full test instructions</a></p></html>`;
}
async function main() {
  const args = process.argv.slice(2);
  const directory = resolve(project, ".spike-lan");
  const pidfile = resolve(directory, "launcher.pid");
  if (args.includes("--help")) { console.log("node scripts/start_mesh_lan.mjs [--ip PRIVATE_IPV4] [--setup-only] | --stop\nStarts development HTTPS on LAN port 4001 and certificate setup on port 4002. Ctrl+C or --stop stops both; keys/logs live in ignored .spike-lan/."); return; }
  if (existsSync(pidfile)) {
    const pid = Number(readFileSync(pidfile, "utf8").trim());
    let matches = false;
    if (Number.isInteger(pid) && pid > 1) {
      try {
        const command = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
        matches = resolve(readlinkSync(`/proc/${pid}/cwd`), command[1] || "") === fileURLToPath(import.meta.url);
      } catch { /* stale pid file */ }
    }
    if (matches) {
      if (!args.includes("--stop")) throw new Error("The LAN launcher is already running. Use --stop before restarting.");
      process.kill(pid, "SIGTERM");
      for (let count = 0; count < 100 && existsSync(pidfile); count++) await new Promise(ok => setTimeout(ok, 100));
      if (existsSync(pidfile)) throw new Error("Launcher shutdown is still pending; check .spike-lan/server.log before restarting.");
      console.log("Stopped the LAN test and setup server."); return;
    }
    unlinkSync(pidfile);
  }
  if (args.includes("--stop")) { console.log("No running LAN launcher found."); return; }
  const allowed = new Set(["--ip", "--setup-only"]);
  for (let i = 0; i < args.length; i++) { if (!allowed.has(args[i])) throw new Error(`Unknown argument: ${args[i]}`); if (args[i] === "--ip") i++; }
  const index = args.indexOf("--ip");
  let detected;
  try { detected = detectLAN(); } catch (error) { if (index < 0) throw error; detected = {}; }
  const ip = index < 0 ? detected.ip : args[index + 1];
  const tls = prepareTLS(ip, directory);
  const page = setupPage(ip, tls.fingerprint);
  writeFileSync(resolve(directory, "setup.html"), page);
  console.log(`Test URL: https://${ip}:4001/dev/spikes/youtube-mesh-manual\nSetup URL: http://${ip}:4002/\nPublic CA: ${tls.ca}\nCA SHA-256: ${tls.fingerprint}`);
  console.log(`Ownership / handoff spike: https://${ip}:4001/dev/spikes/room-access`);
  if (detected.subnet) console.log(`If blocked by the NixOS firewall, run in another terminal:\nsudo bash scripts/mesh_lan_firewall.sh open ${detected.device} ${detected.subnet}`);
  if (args.includes("--setup-only")) return;
  const server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
    if (!["GET", "HEAD"].includes(request.method)) { response.writeHead(405); response.end(); return; }
    const path = request.url.split("?")[0];
    let body;
    if (path === "/root-ca.crt") {
      response.setHeader("Content-Type", "application/x-x509-ca-cert");
      response.setHeader("Content-Disposition", 'attachment; filename="review-project-3b-ca.crt"');
      body = readFileSync(tls.ca);
    } else if (path === "/instructions") {
      response.setHeader("Content-Type", "text/plain; charset=utf-8"); body = readFileSync(resolve(project, "docs/manual-mesh-spike.md"));
    } else if (path === "/") { response.setHeader("Content-Type", "text/html; charset=utf-8"); body = page; }
    else { response.writeHead(404); response.end(); return; }
    response.end(request.method === "HEAD" ? undefined : body);
  });
  await new Promise((ok, fail) => { server.once("error", fail); server.listen(4002, ip, ok); });
  writeFileSync(pidfile, `${process.pid}\n`, {mode: 0o600});
  process.on("exit", () => {
    try { if (readFileSync(pidfile, "utf8").trim() === String(process.pid)) unlinkSync(pidfile); } catch { /* already removed */ }
  });
  const db = spawnSync("direnv", ["exec", ".", "dbstart"], {cwd: project, stdio: "inherit"});
  if (db.error || db.status !== 0) { server.close(); throw db.error || new Error("Could not start PostgreSQL"); }
  const log = resolve(directory, "server.log");
  const fd = openSync(log, "a", 0o600);
  const child = spawn("direnv", ["exec", ".", "mix", "holo"], {cwd: project, stdio: ["ignore", fd, fd],
    env: {...process.env, MIX_ENV: "dev", DEV_HTTPS_CERT: tls.cert, DEV_HTTPS_KEY: tls.key, DEV_HTTPS_IP: ip, DEV_HTTPS_HOST: ip}});
  console.log(`Building/starting Phoenix; log: ${log}`);
  let stopping = false;
  const stop = () => { if (stopping) return; stopping = true; clearInterval(ready); server.close(); child.kill("SIGTERM"); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
  child.on("error", error => { console.error(error.message); stop(); process.exitCode = 1; });
  child.on("exit", code => { clearInterval(ready); server.close(); if (!stopping) { console.error(`Phoenix stopped (${code}); see ${log}`); process.exitCode = code || 1; } });
  const ready = setInterval(() => {
    const request = get(`https://${ip}:4001/dev/spikes/youtube-mesh-manual`, {ca: readFileSync(tls.ca)}, response => {
      response.resume();
      if (response.statusCode === 200) { clearInterval(ready); console.log("READY: HTTPS page responds with a valid LAN certificate. Open the setup URL on each test computer."); }
    });
    request.setTimeout(1500, () => request.destroy()); request.on("error", () => {});
  }, 2000);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
