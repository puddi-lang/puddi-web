# Puddi Particle Field

A browser showcase with a particle field you can steer, reshape, slow down, or pause.

## Run

From the Puddi Web checkout, use [Puddi v0.1.2](https://github.com/puddi-lang/puddi/releases/tag/v0.1.2) and Node.js.

```sh
node examples/particle-field/build.mjs
python3 -m http.server --bind 127.0.0.1 --directory examples/particle-field/target/browser 8000
```

Open [Particle Field on localhost](http://127.0.0.1:8000/). The output directory can also be served by a static host. The builder uses `pud` on `PATH` or the executable set in `PUD`.

## Rendering

Puddi generates deterministic seeds in Wasm linear memory. The page reads the particle budget with `app.callPuddi` during setup and uploads the seed buffer to WebGL once per graphics context. Each frame calls a numeric Wasm export that blends the shape and camera state and returns six floats. A vertex shader positions the particles in one draw call.

The field draws up to 32,768 particles and halves the count on compact canvases. It caps drawing-buffer resolution and stops scheduling frames when paused, offscreen, or in a hidden tab. Reduced-motion mode starts with a static field. A static illustration covers browsers without WebGL 2.
