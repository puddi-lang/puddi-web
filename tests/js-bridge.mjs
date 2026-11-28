import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = join(root, "target");
mkdirSync(target, { recursive: true });
const output = mkdtempSync(join(target, "js-bridge-"));

try {
  const build = spawnSync(process.env.PUD || "pud", [
    "build", "tests/fixtures/js-bridge", "--target", "browser", "-o", output,
  ], { cwd: root, stdio: "inherit" });
  if (build.error) throw build.error;
  assert.equal(build.status, 0, "could not build the JS bridge fixture");

  copyFileSync(join(root, "puddi-web.mjs"), join(output, "puddi-web.mjs"));
  const { loadWeb, PuddiCallError } = await import(pathToFileURL(join(output, "puddi-web.mjs")));
  const wasm = readFileSync(join(output, "js-bridge.wasm"));
  let app;
  let notified = false;
  app = await loadWeb(wasm, {
    bindings: {
      prefix: () => "Puddi",
      notify() { notified = true; },
      later(value) {
        return { then(resolve) { queueMicrotask(() => resolve(value)); } };
      },
      reject: async () => { throw new Error("rejected by JS"); },
      invalid: () => ({ value: Infinity }),
      loopback: (...args) => app.callPuddi("echo", ...args),
    },
  });

  const bridgeError = (code) => (error) => error instanceof PuddiCallError && error.code === code;
  assert.throws(() => app.callPuddi("echo"), bridgeError("unavailable"));
  assert.equal(await app.run(), 0, "Puddi could not call its JS bindings");
  assert.equal(notified, true);

  const value = { text: "海\u{1D11E}\0sky", flags: [null, true, 1.5] };
  assert.deepEqual(app.callPuddi("round-trip", value), [value]);
  assert.throws(() => app.callPuddi("prefixed", 1n), /bridge values must be JSON data/);
  assert.throws(() => app.callPuddi("fail"), (error) => bridgeError("handler")(error)
    && error.exportName === "fail" && /declined by Puddi/.test(error.message));
  assert.equal(app.callPuddi("remove-echo"), true);
  assert.throws(() => app.callPuddi("echo"), bridgeError("unknown-export"));
  assert.deepEqual(app.callPuddi("prefixed", value), ["Puddi", [value]]);
  console.log("JS bridge passed a nested JSON round trip, Promise settlement, and handler removal.");
} finally {
  rmSync(output, { recursive: true, force: true });
}
