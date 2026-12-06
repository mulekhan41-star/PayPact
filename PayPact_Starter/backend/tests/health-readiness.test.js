import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import { after, before, test } from "node:test";

const backendDir = process.cwd();
const tempDir = await mkdtemp(join(tmpdir(), "paypact-readiness-test-"));
let server;
let baseUrl;

function freePort() {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.once("error", rejectPort);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(error => error ? rejectPort(error) : resolvePort(port));
    });
  });
}

before(async () => {
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["src/server.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: `file:${join(tempDir, "unmigrated.db")}`,
      JWT_SECRET: "paypact-health-test-jwt-secret-at-least-32",
      NODE_ENV: "test",
      PORT: String(port)
    },
    stdio: "ignore"
  });

  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (server.exitCode !== null) assert.fail("Test API exited before becoming available.");
    try {
      if ((await fetch(`${baseUrl}/api/health`)).ok) return;
    } catch {}
    await delay(250);
  }
  assert.fail("Test API did not become available.");
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([
      new Promise(resolveExit => server.once("exit", resolveExit)),
      delay(5000)
    ]);
  }
  await rm(tempDir, { recursive: true, force: true });
});

test("readiness rejects a reachable SQLite database with an unapplied registration schema", async () => {
  const response = await fetch(`${baseUrl}/api/health/ready`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    status: "not_ready",
    database: "unavailable"
  });
});
