const vertex = `#version 300 es
precision highp float;

layout(location = 0) in vec4 seed;
uniform vec3 weights;
uniform vec2 view;
uniform vec2 fit;
uniform float time;
uniform float pixels;
out vec3 tint;
out float strength;

const float TAU = 6.283185307;

mat2 rotate(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, s, -s, c);
}

vec3 orbit(float u, float jitter, float stream) {
  float a = u + 0.20 * time + jitter * 0.12;
  float b = stream + 4.0 * u + 0.65 * sin(3.0 * u + 0.35 * time);
  float tube = 0.22 + 0.055 * sin(3.0 * a - 0.27 * time);
  float r = 0.72 + tube * cos(b) + jitter * 0.14;
  return vec3(r * cos(a), tube * sin(b) + 0.07 * sin(2.0 * a), r * sin(a));
}

vec3 knot(float u, float jitter, float stream) {
  float a = u + 0.16 * time;
  float tube = 0.11 + jitter * 0.11;
  float r = 0.56 + 0.27 * cos(3.0 * a) + tube * cos(stream);
  return vec3(r * cos(2.0 * a), 0.31 * sin(3.0 * a) + tube * sin(stream), r * sin(2.0 * a));
}

vec3 wave(float u, float jitter, float stream) {
  float x = 1.72 * (u / TAU - 0.5);
  float z = 0.64 * cos(stream) + jitter * 0.18;
  float pulse = sin(2.0 * u + 4.0 * z - 0.9 * time);
  float y = pulse * (0.25 + 0.11 * sin(stream)) + 0.13 * cos(u - stream);
  return vec3(x, y + jitter * 0.13, z);
}

void main() {
  float u = TAU * seed.x;
  float stream = TAU * (floor(seed.y * 17.0) + 0.31 * fract(seed.y * 17.0)) / 17.0;
  float jitter = seed.z - 0.5;
  vec3 p = vec3(0.0);
  if (weights.x > 0.001) p += weights.x * orbit(u, jitter, stream);
  if (weights.y > 0.001) p += weights.y * knot(u, jitter, stream);
  if (weights.z > 0.001) p += weights.z * wave(u, jitter, stream);

  float dust = step(0.968, seed.w);
  p *= 1.0 + dust * (0.12 + 0.45 * seed.z);
  p.y += dust * 0.2 * sin(9.0 * u + stream);
  p.yz = rotate(0.95 + 0.30 * view.y) * p.yz;
  p.xz = rotate(0.18 * sin(time * 0.35) + 0.40 * view.x) * p.xz;
  p.xy = rotate(-0.29) * p.xy;

  float near = smoothstep(-0.85, 0.85, p.z);
  float spark = pow(seed.w, 12.0);
  float highlight = smoothstep(-0.7, 0.95, sin(2.0 * u + 0.28 * time));
  tint = mix(vec3(0.77, 0.09, 0.24), vec3(1.0, 0.66, 0.39),
             0.10 + 0.54 * near + 0.25 * highlight);
  strength = mix(0.13 + 0.33 * near + 0.18 * spark, 0.20 + 0.34 * spark, dust);

  float perspective = 2.95 / (2.85 - 0.80 * p.z);
  gl_Position = vec4(p.xy * fit * perspective, 0.0, 1.0);
  gl_PointSize = max(1.0, pixels * (1.05 + 1.8 * near + 1.30 * spark));
}`;

const fragment = `#version 300 es
precision mediump float;

in vec3 tint;
in float strength;
out vec4 color;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float falloff = max(0.0, 1.0 - dot(p, p));
  float alpha = strength * falloff * falloff;
  color = vec4(tint * alpha, alpha);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(info || "Could not compile the field shader");
  }
  return shader;
}

export function createRenderer(gl, seeds) {
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(info || "Could not link the field shaders");
  }

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);

  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(0, 0, 0, 0);

  const time = gl.getUniformLocation(program, "time");
  const weights = gl.getUniformLocation(program, "weights");
  const view = gl.getUniformLocation(program, "view");
  const fit = gl.getUniformLocation(program, "fit");
  const pixels = gl.getUniformLocation(program, "pixels");

  return {
    resize(width, height, ratio) {
      gl.viewport(0, 0, width, height);
      gl.uniform2f(fit, Math.min(1, height / width), Math.min(1, width / height));
      gl.uniform1f(pixels, ratio);
    },
    draw(frame, count) {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(time, frame[0]);
      gl.uniform3fv(weights, frame, 1, 3);
      gl.uniform2fv(view, frame, 4, 2);
      gl.drawArrays(gl.POINTS, 0, count);
    },
  };
}
