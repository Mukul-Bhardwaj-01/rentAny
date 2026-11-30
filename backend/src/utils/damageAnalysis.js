// Damage estimation by comparing HANDOVER and RETURN photos of the same item.
//
// No machine-learning model and no external API: this is classical computer
// vision written from scratch, so it needs no training data and runs offline.
//
// For every angle we have a "before" photo (A, taken by the owner) and an
// "after" photo (B, taken by the renter). The pipeline per pair is:
//
//   1. Resample both to a small common grid (256 px on the long side).
//   2. Match B's colour statistics to A's (cancels exposure / white balance).
//   3. ALIGN: search for the scale + rotation + shift that makes B overlap A,
//      scoring candidates with normalised cross-correlation on locally
//      normalised (lighting-independent) images. Coarse-to-fine so it's fast.
//      The best transform also tells us HOW the renter's camera was off, which
//      becomes the "move left / step back" hints.
//   4. Warp B onto A and compare them block by block (16x16 px):
//        - structure : local-contrast-normalised difference, allowing a small
//                      residual shift (scratches, cracks, dents, missing parts)
//        - colour    : chroma shift of the block (stains, burns, paint damage)
//        - brightness: large local darkening/lightening not explained by the
//                      global exposure match (smudges, dirt)
//   5. Flagged blocks are grouped into regions, and an "damage index" (0-100,
//      share of the item's area that visibly changed, weighted by strength)
//      is computed.
//
// summarise() then combines all angles into a severity and a suggested
// deduction from the security deposit. It is an ESTIMATE meant as the opening
// number of a negotiation, never a final verdict.
import jpeg from "jpeg-js";

const GRID = 256; // comparison resolution (long side)
const BLOCK = 16;
const MARGIN = 0.08; // ignore the outer 8 % (warping leaves empty borders)

// ---------------------------------------------------------------------------
// Image helpers
// ---------------------------------------------------------------------------

export function decodeJpeg(buffer) {
  const { width, height, data } = jpeg.decode(buffer, { useTArray: true, maxMemoryUsageInMB: 256 });
  return { width, height, data };
}

// Area-average resample of a decoded RGBA image to w x h, as float planes.
function resample(img, w, h) {
  const r = new Float32Array(w * h);
  const g = new Float32Array(w * h);
  const b = new Float32Array(w * h);
  const { width: sw, height: sh, data } = img;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * sh) / h);
    const y1 = Math.max(y0 + 1, Math.ceil(((y + 1) * sh) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * sw) / w);
      const x1 = Math.max(x0 + 1, Math.ceil(((x + 1) * sw) / w));
      let sr = 0, sg = 0, sb = 0, n = 0;
      for (let yy = y0; yy < y1 && yy < sh; yy++) {
        for (let xx = x0; xx < x1 && xx < sw; xx++) {
          const i = (yy * sw + xx) * 4;
          sr += data[i]; sg += data[i + 1]; sb += data[i + 2]; n++;
        }
      }
      const o = y * w + x;
      r[o] = sr / n; g[o] = sg / n; b[o] = sb / n;
    }
  }
  return { w, h, r, g, b };
}

const grayOf = (p) => {
  const out = new Float32Array(p.w * p.h);
  for (let i = 0; i < out.length; i++) out[i] = 0.299 * p.r[i] + 0.587 * p.g[i] + 0.114 * p.b[i];
  return out;
};

// Box blur with edge clamping, via an integral image.
function boxBlur(src, w, h, rad) {
  const W = w + 1;
  const integral = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - rad), y1 = Math.min(h - 1, y + rad);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - rad), x1 = Math.min(w - 1, x + rad);
      const sum = integral[(y1 + 1) * W + x1 + 1] - integral[y0 * W + x1 + 1] - integral[(y1 + 1) * W + x0] + integral[y0 * W + x0];
      out[y * w + x] = sum / ((x1 - x0 + 1) * (y1 - y0 + 1));
    }
  }
  return out;
}

// Local contrast normalisation: (pixel - local mean) / (local std + floor).
// Removes shading and exposure differences, keeps edges and texture.
function localNorm(gray, w, h, rad) {
  const mean = boxBlur(gray, w, h, rad);
  const sq = new Float32Array(gray.length);
  for (let i = 0; i < sq.length; i++) sq[i] = gray[i] * gray[i];
  const meanSq = boxBlur(sq, w, h, rad);
  const out = new Float32Array(gray.length);
  for (let i = 0; i < out.length; i++) {
    const variance = Math.max(0, meanSq[i] - mean[i] * mean[i]);
    out[i] = (gray[i] - mean[i]) / (Math.sqrt(variance) + 8);
  }
  return out;
}

function downscale2(p) {
  const w = Math.max(1, p.w >> 1), h = Math.max(1, p.h >> 1);
  const out = { w, h, d: new Float32Array(w * h) };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * 2 * p.w + x * 2;
      out.d[y * w + x] = (p.d[i] + p.d[i + 1] + p.d[i + p.w] + p.d[i + p.w + 1]) / 4;
    }
  }
  return out;
}

// Match B's per-channel mean/std to A's (exposure and white balance).
function matchColour(a, b) {
  for (const ch of ["r", "g", "b"]) {
    const A = a[ch], B = b[ch];
    let ma = 0, mb = 0;
    for (let i = 0; i < A.length; i++) { ma += A[i]; mb += B[i]; }
    ma /= A.length; mb /= B.length;
    let va = 0, vb = 0;
    for (let i = 0; i < A.length; i++) { va += (A[i] - ma) ** 2; vb += (B[i] - mb) ** 2; }
    const gain = Math.min(1.6, Math.max(0.6, Math.sqrt(va / (vb || 1))));
    for (let i = 0; i < B.length; i++) B[i] = Math.min(255, Math.max(0, (B[i] - mb) * gain + ma));
  }
}

// ---------------------------------------------------------------------------
// Alignment
// ---------------------------------------------------------------------------

// A point (px, py) of A (pixels from the image centre) is found in B at
//   scale * R(rot) * p + t.      scale > 1: the item looks bigger in B.
function mapPoint(t, w, h, px, py) {
  const c = Math.cos(t.rot), s = Math.sin(t.rot);
  return [t.s * (c * px - s * py) + t.tx * w + w / 2, t.s * (s * px + c * py) + t.ty * h + h / 2];
}

function sampleBilinear(p, x, y) {
  if (x < 0 || y < 0 || x > p.w - 1 || y > p.h - 1) return NaN;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(p.w - 1, x0 + 1), y1 = Math.min(p.h - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const d = p.d;
  return (
    d[y0 * p.w + x0] * (1 - fx) * (1 - fy) + d[y0 * p.w + x1] * fx * (1 - fy) +
    d[y1 * p.w + x0] * (1 - fx) * fy + d[y1 * p.w + x1] * fx * fy
  );
}

// Normalised cross-correlation of A and B-warped-by-t over A's inner area.
// (Written without helper calls / allocations: this is the hot loop.)
function ncc(A, B, t, stride = 1) {
  const { w, h } = A;
  const x0 = Math.floor(w * MARGIN), x1 = Math.ceil(w * (1 - MARGIN));
  const y0 = Math.floor(h * MARGIN), y1 = Math.ceil(h * (1 - MARGIN));
  const c = t.s * Math.cos(t.rot), s = t.s * Math.sin(t.rot);
  const offX = t.tx * w + w / 2 - 0.5, offY = t.ty * h + h / 2 - 0.5;
  const bd = B.d, ad = A.d, maxX = B.w - 1, maxY = B.h - 1;
  let n = 0, total = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let y = y0; y < y1; y += stride) {
    const py = y + 0.5 - h / 2;
    for (let x = x0; x < x1; x += stride) {
      total++;
      const px = x + 0.5 - w / 2;
      const bx = c * px - s * py + offX, by = s * px + c * py + offY;
      if (bx < 0 || by < 0 || bx > maxX || by > maxY) continue;
      const ix = bx | 0, iy = by | 0;
      const jx = ix < maxX ? ix + 1 : ix, jy = iy < maxY ? iy + 1 : iy;
      const fx = bx - ix, fy = by - iy;
      const bv =
        bd[iy * B.w + ix] * (1 - fx) * (1 - fy) + bd[iy * B.w + jx] * fx * (1 - fy) +
        bd[jy * B.w + ix] * (1 - fx) * fy + bd[jy * B.w + jx] * fx * fy;
      const av = ad[y * w + x];
      n++; sa += av; sb += bv; saa += av * av; sbb += bv * bv; sab += av * bv;
    }
  }
  if (n < total * 0.55) return -1; // too little overlap to trust
  const cov = sab - (sa * sb) / n;
  const va = saa - (sa * sa) / n, vb = sbb - (sb * sb) / n;
  if (va < 1e-6 || vb < 1e-6) return -1;
  return cov / Math.sqrt(va * vb);
}

const range = (from, to, step) => {
  const out = [];
  for (let v = from; v <= to + 1e-9; v += step) out.push(+v.toFixed(5));
  return out;
};
const DEG = Math.PI / 180;

// Searches the transform around `centre` over the given offsets; returns the best.
function search(A, B, centre, { scales, rots, shifts, stride }) {
  let best = { score: -2, t: centre };
  for (const ds of scales) {
    for (const dr of rots) {
      for (const dx of shifts.x) {
        for (const dy of shifts.y) {
          const t = { s: centre.s + ds, rot: centre.rot + dr * DEG, tx: centre.tx + dx, ty: centre.ty + dy };
          const score = ncc(A, B, t, stride);
          if (score > best.score) best = { score, t };
        }
      }
    }
  }
  return best;
}

// Coarse-to-fine estimate of how B must be transformed to overlay A.
// Four pyramid levels (32, 64, 128, 256 px): the wide search happens only on
// the tiny level, the big levels only polish the result.
function align(lnA, lnB) {
  const a = [lnA], b = [lnB];
  for (let i = 0; i < 3; i++) { a.unshift(downscale2(a[0])); b.unshift(downscale2(b[0])); }
  const px = (level) => 1 / a[level].w; // one pixel of that level, as a fraction of width

  let best = search(a[0], b[0], { s: 1, rot: 0, tx: 0, ty: 0 }, {
    scales: range(-0.16, 0.18, 0.04),
    rots: [-8, -4, 0, 4, 8],
    shifts: { x: range(-6 * px(0), 6 * px(0), px(0)), y: range(-6 * px(0), 6 * px(0), px(0)) },
    stride: 1,
  });
  best = search(a[1], b[1], best.t, {
    scales: range(-0.04, 0.04, 0.02),
    rots: [-3, -1.5, 0, 1.5, 3],
    shifts: { x: range(-2 * px(1), 2 * px(1), px(1)), y: range(-2 * px(1), 2 * px(1), px(1)) },
    stride: 1,
  });
  best = search(a[2], b[2], best.t, {
    scales: range(-0.01, 0.01, 0.005),
    rots: [-1, 0, 1],
    shifts: { x: range(-2 * px(2), 2 * px(2), px(2)), y: range(-2 * px(2), 2 * px(2), px(2)) },
    stride: 2,
  });
  best = search(a[3], b[3], best.t, {
    scales: range(-0.004, 0.004, 0.004),
    rots: [-0.5, 0, 0.5],
    shifts: { x: range(-1.5 * px(3), 1.5 * px(3), 0.75 * px(3)), y: range(-1.5 * px(3), 1.5 * px(3), 0.75 * px(3)) },
    stride: 2,
  });
  return { transform: best.t, quality: best.score };
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

const clamp01 = (v) => Math.min(1, Math.max(0, v));

function median(values) {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

// Groups touching flagged blocks (8-neighbourhood) into regions.
function regionsOf(flags, cols, rows) {
  const seen = new Uint8Array(flags.length);
  const regions = [];
  for (let start = 0; start < flags.length; start++) {
    if (!flags[start] || seen[start]) continue;
    const stack = [start];
    seen[start] = 1;
    let minC = cols, maxC = 0, minR = rows, maxR = 0, sum = 0, count = 0;
    while (stack.length) {
      const i = stack.pop();
      const c = i % cols, r = (i / cols) | 0;
      minC = Math.min(minC, c); maxC = Math.max(maxC, c);
      minR = Math.min(minR, r); maxR = Math.max(maxR, r);
      sum += flags[i]; count++;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nc = c + dc, nr = r + dr;
          if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
          const j = nr * cols + nc;
          if (flags[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
        }
      }
    }
    regions.push({ minC, maxC, minR, maxR, strength: sum / count, blocks: count });
  }
  return regions.sort((a, b) => b.strength * b.blocks - a.strength * a.blocks).slice(0, 8);
}

// How much the block's COLOUR (not brightness) changed: compares each channel
// as a share of the block's brightness, so a shadow or a lamp change (same
// colour, less light) is not mistaken for a stain.
function colourShift(a, b) {
  const ya = 0.299 * a[0] + 0.587 * a[1] + 0.114 * a[2] + 1e-6;
  const yb = 0.299 * b[0] + 0.587 * b[1] + 0.114 * b[2] + 1e-6;
  return 64 * Math.hypot(b[0] / yb - a[0] / ya, b[1] / yb - a[1] / ya, b[2] / yb - a[2] / ya);
}

// Analyses ONE angle. a and b are decoded JPEGs ({ width, height, data }).
export function analyseAngle(imgA, imgB, { debug = false } = {}) {
  const result = { quality: 0, alignment: "poor", transform: null, hints: [], damageIndex: 0, areaPercent: 0, regions: [], flaggedBlocks: 0, totalBlocks: 0 };

  // Same orientation (portrait / landscape) is required.
  const ratioA = imgA.width / imgA.height, ratioB = imgB.width / imgB.height;
  if (Math.abs(ratioA / ratioB - 1) > 0.18) {
    result.hints.push("Hold your phone in the same orientation (portrait or landscape) as the handover photo.");
    result.orientationMismatch = true;
    return result;
  }

  const long = GRID;
  const w = ratioA >= 1 ? long : Math.max(24, Math.round(long * ratioA));
  const h = ratioA >= 1 ? Math.max(24, Math.round(long / ratioA)) : long;
  const A = resample(imgA, w, h);
  const B = resample(imgB, w, h);
  matchColour(A, B);

  // Photos are already averaged down to a small grid, so sensor grain is gone;
  // no extra blur (it would also erase thin scratches).
  const gA = grayOf(A);
  const gB = grayOf(B);
  const lnA = { w, h, d: localNorm(gA, w, h, 5) };
  const lnB = { w, h, d: localNorm(gB, w, h, 5) };

  const { transform, quality } = align(lnA, lnB);
  result.quality = +quality.toFixed(3);
  result.transform = {
    scale: +transform.s.toFixed(3),
    rotationDeg: +(transform.rot / DEG).toFixed(1),
    shiftX: +transform.tx.toFixed(3),
    shiftY: +transform.ty.toFixed(3),
  };
  result.alignment = quality >= 0.5 ? "good" : quality >= 0.3 ? "fair" : "poor";
  result.hints = positionHints(result.transform, result.alignment);
  if (result.alignment === "poor") return result;

  // Warp B (colour planes + gray) onto A.
  const warp = (plane) => {
    const out = new Float32Array(w * h).fill(NaN);
    const src = { w, h, d: plane };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [bx, by] = mapPoint(transform, w, h, x + 0.5 - w / 2, y + 0.5 - h / 2);
        out[y * w + x] = sampleBilinear(src, bx - 0.5, by - 0.5);
      }
    }
    return out;
  };
  const wr = warp(B.r), wg = warp(B.g), wb = warp(B.b);
  const valid = new Uint8Array(w * h);
  const wGray = new Float32Array(w * h);
  for (let i = 0; i < valid.length; i++) {
    valid[i] = Number.isNaN(wr[i]) ? 0 : 1;
    wGray[i] = valid[i] ? 0.299 * wr[i] + 0.587 * wg[i] + 0.114 * wb[i] : gA[i];
  }
  const lnW = localNorm(wGray, w, h, 5);

  const cols = Math.floor(w / BLOCK), rows = Math.floor(h / BLOCK);
  const mx0 = Math.floor(cols * MARGIN + 0.5), mx1 = cols - mx0;
  const my0 = Math.floor(rows * MARGIN + 0.5), my1 = rows - my0;
  const blocks = [];
  for (let by = my0; by < my1; by++) {
    for (let bx = mx0; bx < mx1; bx++) {
      const xs = bx * BLOCK, ys = by * BLOCK;
      let nValid = 0;
      let sumY = 0, rA = 0, gA_ = 0, bA = 0, rB = 0, gB_ = 0, bB = 0;
      for (let y = ys; y < ys + BLOCK; y++) {
        for (let x = xs; x < xs + BLOCK; x++) {
          const i = y * w + x;
          if (!valid[i]) continue;
          nValid++;
          sumY += wGray[i] - gA[i];
          rA += A.r[i]; gA_ += A.g[i]; bA += A.b[i];
          rB += wr[i]; gB_ += wg[i]; bB += wb[i];
        }
      }
      if (nValid < BLOCK * BLOCK * 0.8) continue;

      // Structure: best match over a small residual shift (tolerates alignment
      // error). Two measures: the mean difference, and the share of pixels that
      // changed clearly (a thin scratch barely moves the mean of a block but
      // does change a visible share of its pixels).
      let structure = Infinity, changed = Infinity;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          let sum = 0, n = 0, hits = 0;
          for (let y = ys; y < ys + BLOCK; y++) {
            const yy = Math.min(h - 1, Math.max(0, y + dy));
            for (let x = xs; x < xs + BLOCK; x++) {
              const xx = Math.min(w - 1, Math.max(0, x + dx));
              const diff = Math.abs(lnA.d[y * w + x] - lnW[yy * w + xx]);
              sum += diff;
              if (diff > 1.1) hits++;
              n++;
            }
          }
          structure = Math.min(structure, sum / n);
          changed = Math.min(changed, hits / n);
        }
      }
      blocks.push({
        bx, by, structure, changed,
        colour: colourShift([rA, gA_, bA], [rB, gB_, bB]),
        lum: sumY / nValid,
      });
    }
  }
  result.totalBlocks = blocks.length;
  if (blocks.length < 20) {
    result.alignment = "poor";
    result.hints.push("The photos barely overlap. Retake this one so the whole item is in the frame, like the handover photo.");
    return result;
  }

  // Brightness: compare each block's change with its neighbours' (median of the
  // surrounding 5x5 blocks). A big soft shadow or exposure shift changes whole
  // areas alike and cancels out; a local smudge or dark mark stands out.
  const lumGrid = new Float32Array(cols * rows).fill(NaN);
  for (const b of blocks) lumGrid[b.by * cols + b.bx] = b.lum;
  const localLum = (b) => {
    const vals = [];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (!dx && !dy) continue;
        const nx = b.bx + dx, ny = b.by + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const v = lumGrid[ny * cols + nx];
        if (!Number.isNaN(v)) vals.push(v);
      }
    }
    return vals.length >= 6 ? median(vals) : median(blocks.map((o) => o.lum));
  };
  const scores = new Float32Array(cols * rows);
  let flagged = 0, strengthSum = 0;
  for (const b of blocks) {
    const sStruct = Math.max(clamp01((b.structure - 0.32) / 0.4), clamp01((b.changed - 0.025) / 0.1));
    const sColour = clamp01((b.colour - 5) / 13);
    const sLum = clamp01((Math.abs(b.lum - localLum(b)) - 14) / 22);
    const score = 1 - (1 - sStruct) * (1 - sColour) * (1 - sLum);
    if (score >= 0.3) {
      scores[b.by * cols + b.bx] = score;
      flagged++;
      strengthSum += score;
    }
  }
  if (debug) result.debugBlocks = blocks;
  const total = blocks.length;
  result.flaggedBlocks = flagged;
  result.areaPercent = +((flagged / total) * 100).toFixed(1);
  result.damageIndex = +((strengthSum / total) * 100).toFixed(1);

  // A "change" covering most of the photo is a different scene or lighting, not damage.
  if (flagged / total > 0.55) {
    result.suspicious = true;
    result.alignment = "poor";
    result.hints.push("This photo looks very different from the handover one. Retake it in similar light and from the same angle.");
    return result;
  }

  // Regions, mapped back into the RETURN photo's frame (fractions of width/height).
  result.regions = regionsOf(scores, cols, rows).map((r) => {
    const corners = [
      [r.minC * BLOCK, r.minR * BLOCK],
      [(r.maxC + 1) * BLOCK, r.minR * BLOCK],
      [r.minC * BLOCK, (r.maxR + 1) * BLOCK],
      [(r.maxC + 1) * BLOCK, (r.maxR + 1) * BLOCK],
    ].map(([x, y]) => mapPoint(transform, w, h, x - w / 2, y - h / 2));
    const xs = corners.map((c) => c[0] / w), ys = corners.map((c) => c[1] / h);
    const x = clamp01(Math.min(...xs)), y = clamp01(Math.min(...ys));
    return {
      x: +x.toFixed(3), y: +y.toFixed(3),
      w: +(clamp01(Math.max(...xs)) - x).toFixed(3), h: +(clamp01(Math.max(...ys)) - y).toFixed(3),
      strength: +r.strength.toFixed(2),
    };
  });
  return result;
}

// Turns the estimated camera error into plain instructions.
function positionHints(t, alignment) {
  if (alignment === "poor") {
    return [
      "This photo doesn't match the handover angle. Use the ghost outline, stand where the owner stood and keep the same side of the item facing you.",
    ];
  }
  const hints = [];
  // Item shifted right in the photo -> the camera has to move right to centre it.
  if (t.shiftX > 0.05) hints.push("Move your camera a little to the right.");
  else if (t.shiftX < -0.05) hints.push("Move your camera a little to the left.");
  if (t.shiftY > 0.05) hints.push("Move your camera a little down.");
  else if (t.shiftY < -0.05) hints.push("Move your camera a little up.");
  if (t.scale > 1.07) hints.push("You are a bit too close. Step back.");
  else if (t.scale < 0.93) hints.push("You are a bit too far. Step closer.");
  if (t.rotationDeg > 3) hints.push("Rotate your phone slightly clockwise.");
  else if (t.rotationDeg < -3) hints.push("Rotate your phone slightly counter-clockwise.");
  return hints;
}

// ---------------------------------------------------------------------------
// Combining angles into a deduction
// ---------------------------------------------------------------------------

// damage index -> share of the deposit to deduct (%), piecewise linear.
const CURVE = [
  [0, 0], [0.4, 0], [2, 12], [6, 35], [15, 70], [30, 100],
];

export function deductionPercent(index) {
  if (index >= CURVE[CURVE.length - 1][0]) return CURVE[CURVE.length - 1][1];
  for (let i = 1; i < CURVE.length; i++) {
    const [x1, y1] = CURVE[i];
    if (index <= x1) {
      const [x0, y0] = CURVE[i - 1];
      return y0 + ((index - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return 0;
}

export function severityOf(index) {
  if (index < 0.4) return "NONE";
  if (index < 2) return "MINOR";
  if (index < 6) return "MODERATE";
  if (index < 15) return "MAJOR";
  return "SEVERE";
}

// angles: [{ slot, analysis }]; deposit: number of rupees.
export function summarise(angles, deposit) {
  const usable = angles.filter((a) => a.analysis && a.analysis.alignment !== "poor");
  const retake = angles.filter((a) => !a.analysis || a.analysis.alignment === "poor").map((a) => a.slot);
  const weightOf = (a) => (a.analysis.alignment === "good" ? 1 : 0.6);

  if (usable.length === 0) {
    return { status: "NEEDS_RETAKE", retakeSlots: retake, severity: null, damageIndex: null, deductionPercent: 0, suggestedAmount: 0, range: null, confidence: "LOW" };
  }

  const totalWeight = usable.reduce((s, a) => s + weightOf(a), 0);
  const mean = usable.reduce((s, a) => s + weightOf(a) * a.analysis.damageIndex, 0) / totalWeight;
  const max = Math.max(...usable.map((a) => a.analysis.damageIndex));
  // Damage seen from one side is still real damage, so blend the worst angle in.
  const index = +(0.5 * mean + 0.5 * max).toFixed(1);

  const coverage = usable.reduce((s, a) => s + weightOf(a), 0) / angles.length;
  const confidence = coverage >= 0.85 ? "HIGH" : coverage >= 0.55 ? "MEDIUM" : "LOW";

  const pct = deductionPercent(index);
  const dep = Math.max(0, Number(deposit) || 0);
  const round = (v) => Math.min(dep, Math.max(0, Math.round(v / 10) * 10));
  const suggestedAmount = round((dep * pct) / 100);
  return {
    status: retake.length > 0 ? "PARTIAL" : "COMPLETE",
    retakeSlots: retake,
    severity: severityOf(index),
    damageIndex: index,
    deductionPercent: +pct.toFixed(1),
    suggestedAmount,
    range: { low: round((dep * pct * 0.75) / 100), high: round((dep * Math.min(100, pct * 1.25)) / 100) },
    confidence,
  };
}
