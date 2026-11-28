import { loadWeb } from "./puddi-web.mjs";

try {
  const app = await loadWeb(new URL("./field-notes.wasm", import.meta.url));
  const code = await app.run();
  if (code !== 0) throw new Error("Puddi exited with status " + code);
  document.querySelector("#save").disabled = false;
} catch (error) {
  document.querySelector("#status").textContent = "Could not start Field Notes";
  console.error(error);
}
