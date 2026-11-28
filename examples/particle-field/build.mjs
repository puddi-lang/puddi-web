import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync } from "node:fs";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL(".", import.meta.url));
const output = new URL("./target/browser/", import.meta.url);
const build = spawnSync(process.env.PUD || "pud", ["build", "--target", "browser"], {
  cwd: directory,
  stdio: "inherit",
});
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

cpSync(new URL("./web/", import.meta.url), output, { recursive: true });
copyFileSync(new URL("../../puddi-web.mjs", import.meta.url), new URL("puddi-web.mjs", output));
