import { loadWeb } from "./puddi-web.mjs";
import { createRenderer } from "./renderer.mjs";

const field = document.querySelector("#field");
const canvas = document.querySelector("#particles");
const shapeLabel = document.querySelector("#field-shape");
const countLabel = document.querySelector("#field-count");
const status = document.querySelector("#status");
const modes = [...document.querySelectorAll("[data-mode]")];
const speedInput = document.querySelector("#speed");
const speedValue = document.querySelector("#speed-value");
const playback = document.querySelector("#playback");
const controls = [...modes, speedInput, playback];

async function start() {
  const gl = canvas.getContext("webgl2", {
    antialias: false, depth: false, stencil: false, powerPreference: "low-power",
  });
  if (!gl) {
    status.textContent = "Live particles require WebGL 2";
    return;
  }

  const app = await loadWeb(new URL("./particle-field.wasm", import.meta.url));
  if (await app.run() !== 0) throw new Error("Could not initialize the Puddi field");
  const count = app.callPuddi("particleCount");
  const { field_init, field_frame, memory } = app.exports;
  const seedAddress = field_init();

  const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
  const number = new Intl.NumberFormat("en");
  let renderer;
  let frame;
  let drawnCount = 0;
  let width = 0;
  let height = 0;
  let viewX = 0;
  let viewY = 0;
  let mode = 0;
  let speed = 1;
  let playing = !motionPreference.matches;
  let visible = true;
  let snap = false;
  let request = null;
  let lastTime = null;

  function schedule() {
    if (request === null && renderer && visible && !document.hidden) {
      request = requestAnimationFrame(draw);
    }
  }

  function idle() {
    if (request !== null) cancelAnimationFrame(request);
    request = null;
    lastTime = null;
  }

  function draw(time) {
    request = null;
    if (!renderer || drawnCount === 0 || !visible || document.hidden) return;
    const elapsed = playing && lastTime !== null ? (time - lastTime) / 1_000 : 0;
    const address = field_frame(elapsed, mode, speed, viewX, viewY, snap);
    snap = false;
    if (!frame || frame.buffer !== memory.buffer) frame = new Float32Array(memory.buffer, address, 6);
    renderer.draw(frame, drawnCount);
    if (playing) {
      lastTime = time;
      schedule();
    }
  }

  function resize() {
    if (!renderer) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) {
      drawnCount = 0;
      return;
    }
    const ratio = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(1_250_000 / (width * height)));
    const pixelWidth = Math.max(1, Math.round(width * ratio));
    const pixelHeight = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    renderer.resize(pixelWidth, pixelHeight, ratio);
    const nextCount = width < 490 ? count / 2 : count;
    if (drawnCount !== nextCount) {
      drawnCount = nextCount;
      countLabel.textContent = number.format(drawnCount) + " particles";
    }
    schedule();
  }

  function updatePlayback() {
    field.toggleAttribute("data-motion", playing);
    playback.textContent = playing ? "Pause motion" : "Play motion";
    idle();
    schedule();
  }

  function ready() {
    renderer = createRenderer(gl, new Float32Array(memory.buffer, seedAddress, count * 4));
    field.setAttribute("data-ready", "");
    status.textContent = "";
    for (const control of controls) control.disabled = false;
    resize();
    updatePlayback();
  }

  for (const button of modes) {
    button.addEventListener("click", () => {
      mode = Number(button.dataset.mode);
      for (const item of modes) item.setAttribute("aria-pressed", String(item === button));
      shapeLabel.textContent = button.textContent;
      snap = !playing;
      schedule();
    });
  }
  speedInput.addEventListener("input", () => {
    speed = speedInput.valueAsNumber;
    speedValue.textContent = speed.toFixed(2) + "×";
  });
  playback.addEventListener("click", () => {
    playing = !playing;
    updatePlayback();
  });
  motionPreference.addEventListener("change", (event) => {
    playing = !event.matches;
    updatePlayback();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!playing || event.pointerType === "touch" || !width || !height) return;
    viewX = 2 * event.offsetX / width - 1;
    viewY = 1 - 2 * event.offsetY / height;
  }, { passive: true });
  canvas.addEventListener("pointerleave", () => {
    viewX = 0;
    viewY = 0;
  });
  document.addEventListener("visibilitychange", () => {
    idle();
    schedule();
  });
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    idle();
    schedule();
  }).observe(field);
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    idle();
    renderer = null;
    field.removeAttribute("data-ready");
    for (const control of controls) control.disabled = true;
    status.textContent = "The graphics context was interrupted";
  });
  canvas.addEventListener("webglcontextrestored", () => {
    try { ready(); } catch (error) { showError(error); }
  });
  ready();
}

function showError(error) {
  field.removeAttribute("data-ready");
  for (const control of controls) control.disabled = true;
  status.textContent = "Could not start the live field";
  console.error(error);
}

start().catch(showError);
