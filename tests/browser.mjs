import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { launch } from "./chrome.mjs";

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css"]],
  ["/main.mjs", ["main.mjs", "text/javascript"]],
  ["/puddi.mjs", ["puddi.mjs", "text/javascript"]],
  ["/puddi-web.mjs", ["puddi-web.mjs", "text/javascript"]],
  ["/field-notes.wasm", ["field-notes.wasm", "application/wasm"]],
  ["/prompt.json", ["prompt.json", "application/json"]],
]);
const files = new Map(await Promise.all([...assets].map(async ([path, [name, type]]) => [
  path,
  [await readFile(new URL("./site/" + name, import.meta.url)), type],
])));
const server = createServer((req, res) => {
  const file = files.get(new URL(req.url, "http://localhost").pathname);
  if (!file) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": file[1] }).end(file[0]);
});

await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await launch({ webgl: false });
  await browser.send("Page.enable");
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const navigate = async (path) => {
    const loaded = new Promise((resolve) => browser.on("Page.loadEventFired", resolve));
    await browser.send("Page.navigate", { url: base + path });
    await loaded;
    const state = await browser.evaluate(`(async () => {
      const deadline = performance.now() + 7000;
      const save = document.querySelector("#save");
      while (save.disabled && !document.querySelector("#status").textContent && performance.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      return { enabled: !save.disabled, status: document.querySelector("#status").textContent };
    })()`);
    assert.equal(state.enabled, true, state.status || "The app did not become ready");
  };

  await navigate("/?tag=one&tag=two#journal");
  assert.equal(await browser.evaluate('document.querySelector("#prompt").textContent'),
    "What did you notice today that you might otherwise forget?");

  const title = "海 & sky";
  const note = "<a>Wind from the west</a>";
  await browser.evaluate(`(() => {
    document.querySelector("#title").value = ${JSON.stringify(title)};
    document.querySelector("#note").value = ${JSON.stringify(note)};
    document.querySelector("#draft").requestSubmit();
  })()`);
  assert.equal(await browser.evaluate('document.querySelector("#status").textContent'), "Draft saved on this device");
  const location = await browser.evaluate(`(() => {
    const url = new URL(window.location.href);
    return [url.searchParams.get("title"), url.searchParams.getAll("tag"), url.hash];
  })()`);
  assert.deepEqual(location, [title, ["one", "two"], "#journal"]);

  await navigate("/");
  const restored = await browser.evaluate(`[
    document.querySelector("#title").value,
    document.querySelector("#note").value,
    document.documentElement.scrollWidth <= window.innerWidth,
  ]`);
  assert.deepEqual(restored, [title, note, true]);
  console.log("Field Notes loaded its prompt, saved a draft, preserved URL parameters, and restored the draft.");
} finally {
  try {
    await browser?.close();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
