import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, rmSync, readFileSync, statSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {X509Certificate} from "node:crypto";
import {privateIP, prepareTLS} from "./lib/turn_lan.mjs";

test("TURN certificates validate the chosen LAN address and protect private keys", () => {
  const directory = mkdtempSync(join(tmpdir(), "review-turn-tls-"));
  try {
    assert.ok(privateIP("192.168.1.58")); assert.ok(privateIP("172.16.1.1"));
    for (const ip of ["0.0.0.0", "127.0.0.1", "8.8.8.8", "172.32.0.1", "192.168.999.1", "192.168.1.1;id"]) assert.ok(!privateIP(ip));
    const tls = prepareTLS("192.168.1.58", directory, ["192-168-1-58.sslip.io"]);
    const certificate = new X509Certificate(readFileSync(tls.cert));
    assert.equal(certificate.checkIP("192.168.1.58"), "192.168.1.58");
    assert.equal(certificate.checkIP("192.168.1.59"), undefined);
    assert.equal(certificate.checkHost("192-168-1-58.sslip.io"), "192-168-1-58.sslip.io");
    assert.throws(() => prepareTLS("192.168.1.58", directory, ["unsafe\nkey=value"]));
    assert.ok(certificate.verify(new X509Certificate(readFileSync(join(directory, "root-ca.crt"))).publicKey));
    assert.equal(statSync(tls.key).mode & 0o777, 0o600);
    assert.equal(statSync(join(directory, "root-ca.key")).mode & 0o777, 0o600);
    assert.throws(() => prepareTLS("0.0.0.0", directory));
  } finally { rmSync(directory, {recursive: true, force: true}); }
});
