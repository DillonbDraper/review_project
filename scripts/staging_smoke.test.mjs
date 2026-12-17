import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";

test("staging ICE packaging contains metadata, never a secret value", () => {
  const root = new URL("../", import.meta.url);
  const json = JSON.parse(readFileSync(new URL("priv/conference/staging-ice.json", root), "utf8"));
  assert.deepEqual(Object.keys(json).sort(), ["secret_file", "stun_urls", "ttl_seconds", "turn_urls"]);
  const docker = readFileSync(new URL("Dockerfile", root), "utf8");
  const fly = readFileSync(new URL("fly.staging.toml", root), "utf8");
  assert.ok(docker.includes("COPY --chmod=0444 priv/conference/staging-ice.json /app/conference/staging-ice.json"));
  assert.ok(docker.includes("mkdir -p /app/secrets && chmod 0755 /app/secrets"));
  assert.ok(docker.includes("USER nobody"));
  assert.match(fly, /app = ['"]review-project['"]/);
  assert.match(fly, /PHX_HOST = ['"]review-project.fly.dev['"]/);
  assert.match(fly, /CONFERENCE_ICE_CONFIG = ['"]\/app\/conference\/staging-ice.json['"]/);
  assert.match(fly, /\[\[files\]\]\s+guest_path = "\/app\/secrets\/conference-turn-secret"\s+secret_name = "CONFERENCE_TURN_SECRET_B64"/);
  assert.ok(!/CONFERENCE_TURN_SECRET_B64\s*=/.test(fly));
  assert.ok(!/COPY[^\n]*conference-turn-secret/.test(docker));
});

const script = new URL("./staging_smoke.sh", import.meta.url);
test("smoke keeps the internal bridge without relying on published ports", () => {
  const source = readFileSync(script, "utf8");
  assert.ok(source.includes('docker network create --internal "$network"'));
  assert.ok(source.includes('.NetworkSettings.Networks'));
  assert.ok(source.includes('base="http://$address:8080"'));
  assert.ok(!source.includes('docker port '));
  assert.ok(!source.includes('-p 127.0.0.1'));
  execFileSync("bash", ["-n", script.pathname]);
});
