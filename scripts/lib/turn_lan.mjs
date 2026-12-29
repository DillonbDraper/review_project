// LAN discovery and certificate generation for the local coturn VM.
import {spawnSync} from "node:child_process";
import {mkdirSync, existsSync, writeFileSync, chmodSync} from "node:fs";
import {isIP} from "node:net";
import {resolve} from "node:path";

export const privateIP = ip => isIP(ip) === 4 && (ip.startsWith("10.") || ip.startsWith("192.168.") || /^172\.(1[6-9]|2\d|3[01])\./.test(ip));
function run(command, args) {
  const result = spawnSync(command, args, {encoding: "utf8"});
  if (result.error || result.status !== 0) throw new Error(`${command} failed: ${result.error?.message || result.stderr || result.stdout}`);
  return result.stdout;
}
export function detectLANAddress() {
  const routes = JSON.parse(run("ip", ["-j", "-4", "route", "get", "1.1.1.1"]));
  const route = routes[0];
  if (!route || !privateIP(route.prefsrc)) throw new Error("No private IPv4 LAN route found.");
  return route.prefsrc;
}
export function prepareTLS(ip, directory, dnsNames = []) {
  if (!privateIP(ip)) throw new Error("Use a private LAN IPv4 address (10/8, 172.16/12 or 192.168/16).");
  if (!Array.isArray(dnsNames) || dnsNames.some(name => typeof name !== "string" || name.length > 253 || !/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d-]+$/i.test(name))) throw new Error("Invalid certificate DNS name");
  mkdirSync(directory, {recursive: true, mode: 0o700}); chmodSync(directory, 0o700);
  const ca = resolve(directory, "root-ca.crt"), caKey = resolve(directory, "root-ca.key");
  const cert = resolve(directory, "server.crt"), key = resolve(directory, "server.key");
  if (!existsSync(ca) && !existsSync(caKey)) {
    run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "30",
      "-keyout", caKey, "-out", ca, "-subj", "/CN=Review Project LAN Test CA",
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
  return {cert, key};
}
