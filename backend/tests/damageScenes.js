// Synthetic "photos" for testing the damage analysis without real pictures.
// An item (wood-like body, buttons, label) on a noisy background, which can be
// re-photographed with a different camera position / lighting, and damaged.
import jpeg from "jpeg-js";

export const W = 640;
export const H = 480;

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

// Smooth value noise in [0,1].
function makeNoise(seed, cell) {
  const rand = rng(seed);
  const gw = Math.ceil(W / cell) + 3, gh = Math.ceil(H / cell) + 3;
  const grid = Array.from({ length: gw * gh }, rand);
  return (x, y) => {
    const gx = x / cell, gy = y / cell;
    const x0 = Math.floor(gx), y0 = Math.floor(gy);
    const fx = gx - x0, fy = gy - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const g = (i, j) => grid[(((j % gh) + gh) % gh) * gw + (((i % gw) + gw) % gw)];
    return (g(x0, y0) * (1 - sx) + g(x0 + 1, y0) * sx) * (1 - sy) + (g(x0, y0 + 1) * (1 - sx) + g(x0 + 1, y0 + 1) * sx) * sy;
  };
}

const noiseA = makeNoise(1, 40), noiseB = makeNoise(2, 9), noiseC = makeNoise(3, 3), noiseBg = makeNoise(4, 25);

// World coordinates (0..W, 0..H) -> colour of the pristine scene.
function scene(x, y) {
  const inBody = x > 150 && x < 490 && y > 110 && y < 370 && !(x < 175 && y < 135) && !(x > 465 && y > 345);
  if (!inBody) {
    const v = 90 + noiseBg(x, y) * 70 + noiseC(x, y) * 14;
    return [v * 0.95, v, v * 1.05];
  }
  // wood grain along x
  const grain = noiseB(x * 0.25, y * 3) * 40 + noiseA(x, y) * 30 + noiseC(x, y) * 10;
  let r = 150 + grain, g = 100 + grain * 0.8, b = 60 + grain * 0.5;
  // buttons
  for (const [cx, cy] of [[230, 180], [290, 180], [350, 180], [410, 180]]) {
    const d = Math.hypot(x - cx, y - cy);
    if (d < 20) { const k = d < 14 ? 30 : 80; r = k + 20; g = k + 25; b = k + 40; }
  }
  // label with text-like bars
  if (x > 210 && x < 430 && y > 250 && y < 330) {
    r = g = b = 225;
    const row = Math.floor((y - 255) / 12);
    if (y - 255 >= 0 && (y - 255) % 12 < 6 && x < 210 + 60 + ((row * 53) % 140)) r = g = b = 40;
  }
  // bolts
  for (const [cx, cy] of [[175, 135], [465, 135], [175, 345], [450, 355]]) {
    if (Math.hypot(x - cx, y - cy) < 7) r = g = b = 190 - (x - cx) * 3;
  }
  return [r, g, b];
}

// Renders the item as seen by a camera: scale, shift and rotation of the camera,
// brightness / tint, sensor noise, then optional damage drawn on top.
export function photo({ scale = 1, dx = 0, dy = 0, rotDeg = 0, brightness = 1, tint = [1, 1, 1], noise = 4, damage = [], seed = 7 } = {}) {
  const rand = rng(seed);
  const data = Buffer.alloc(W * H * 4);
  const c = Math.cos((rotDeg * Math.PI) / 180), s = Math.sin((rotDeg * Math.PI) / 180);
  const draw = (x, y) => {
    let [r, g, b] = scene(x, y);
    for (const d of damage) {
      const out = d(x, y, [r, g, b]);
      if (out) [r, g, b] = out;
    }
    return [r, g, b];
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px = x - W / 2, py = y - H / 2;
      // camera transform: object looks `scale` times bigger, rotated and shifted
      const wx = ((c * px + s * py) / scale) + W / 2 - dx / scale, wy = ((-s * px + c * py) / scale) + H / 2 - dy / scale;
      const [r, g, b] = draw(wx, wy);
      const shade = brightness * (1 + 0.12 * ((x / W) - 0.5)); // soft lighting gradient
      const n = () => (rand() - 0.5) * 2 * noise;
      const o = (y * W + x) * 4;
      data[o] = Math.min(255, Math.max(0, r * shade * tint[0] + n()));
      data[o + 1] = Math.min(255, Math.max(0, g * shade * tint[1] + n()));
      data[o + 2] = Math.min(255, Math.max(0, b * shade * tint[2] + n()));
      data[o + 3] = 255;
    }
  }
  return jpeg.encode({ width: W, height: H, data }, 88).data;
}

// ---- damage painters (world coordinates) ----
const line = (x1, y1, x2, y2, width = 1.6, light = true) => (x, y, c) => {
  const t = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2)));
  const d = Math.hypot(x - (x1 + t * (x2 - x1)), y - (y1 + t * (y2 - y1)));
  if (d > width) return null;
  return light ? [225, 215, 200] : [35, 25, 20];
};
export const scratch = (x1, y1, x2, y2) => line(x1, y1, x2, y2, 1.8, true);
export const crack = (x1, y1, x2, y2) => line(x1, y1, x2, y2, 1.4, false);
export const stain = (cx, cy, r, col = [95, 60, 120]) => (x, y, c) => {
  const d = Math.hypot(x - cx, y - cy);
  if (d > r) return null;
  const k = 0.75 * (1 - d / r * 0.4);
  return [c[0] * (1 - k) + col[0] * k, c[1] * (1 - k) + col[1] * k, c[2] * (1 - k) + col[2] * k];
};
export const dent = (cx, cy, r) => (x, y, c) => {
  const d = Math.hypot(x - cx, y - cy);
  if (d > r) return null;
  const k = 0.5 * (1 - d / r);
  const shade = (x - cx) / r > 0 ? 1 + k : 1 - k;
  return [c[0] * shade, c[1] * shade, c[2] * shade];
};
export const missingPart = (x0, y0, x1, y1) => (x, y) => (x > x0 && x < x1 && y > y0 && y < y1 ? [100, 100, 105] : null);
