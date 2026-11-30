// Tests for the photo-comparison damage estimate (utils/damageAnalysis.js).
// Pure computation on synthetic photos: no database, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { decodeJpeg, analyseAngle, summarise, deductionPercent, severityOf } from "../src/utils/damageAnalysis.js";
import { photo, scratch, stain, crack, missingPart } from "./damageScenes.js";

const before = decodeJpeg(photo({ seed: 1 }));
const compare = (opts) => analyseAngle(before, decodeJpeg(photo(opts)));

test("the same item, re-lit and photographed slightly off, shows no damage", () => {
  for (const opts of [
    { seed: 2 },
    { seed: 3, brightness: 1.25, tint: [1.06, 1, 0.92] },
    { seed: 4, scale: 1.06, dx: 22, dy: -14 },
    { seed: 5, scale: 0.92, rotDeg: 4, dx: -18, dy: 10, noise: 10 },
    // a soft shadow falling across the right side (gradient over ~200 px)
    { seed: 6, damage: [(x, y, c) => { const k = 1 - 0.3 * Math.min(1, Math.max(0, (x - 300) / 200)); return [c[0] * k, c[1] * k, c[2] * k]; }] },
  ]) {
    const r = compare(opts);
    assert.notEqual(r.alignment, "poor");
    assert.ok(r.damageIndex < 0.4, `expected no damage, got index ${r.damageIndex} for ${JSON.stringify(opts)}`);
  }
});

test("scratches, cracks, stains and missing parts are found, bigger damage scores higher", () => {
  const small = compare({ seed: 7, damage: [stain(300, 290, 40)] });
  const big = compare({ seed: 8, damage: [stain(280, 250, 70), crack(160, 120, 480, 360), missingPart(380, 120, 480, 220)] });
  assert.ok(small.damageIndex > 0.4 && small.regions.length >= 1);
  assert.ok(big.damageIndex > small.damageIndex * 2);
  assert.ok(compare({ seed: 9, damage: [scratch(220, 240, 330, 215)] }).damageIndex > 0.4);
  // regions are fractions of the return photo
  for (const r of big.regions) assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1.001 && r.y + r.h <= 1.001);
});

test("damage is still found when the camera angle is a bit off", () => {
  const r = compare({ seed: 10, scale: 1.05, dx: 15, rotDeg: -3, brightness: 1.15, damage: [stain(300, 290, 40)] });
  assert.equal(r.alignment, "good");
  assert.ok(r.damageIndex > 0.4);
});

test("a photo from the wrong angle is refused with a retake hint", () => {
  const r = compare({ seed: 11, scale: 0.5, dx: 120, dy: 90 });
  assert.equal(r.alignment, "poor");
  assert.ok(r.hints.length > 0);
});

test("camera position hints point the right way", () => {
  assert.match(compare({ seed: 12, dx: 40 }).hints.join(" "), /right/); // item sits right of where it should -> move right
  assert.match(compare({ seed: 13, dx: -40 }).hints.join(" "), /left/);
  assert.match(compare({ seed: 14, scale: 1.12 }).hints.join(" "), /Step back/);
  assert.match(compare({ seed: 15, scale: 0.88 }).hints.join(" "), /closer/);
});

test("deduction is monotonic, capped at the deposit, and zero for no damage", () => {
  let last = -1;
  for (let i = 0; i <= 60; i += 1.5) {
    const p = deductionPercent(i);
    assert.ok(p >= last && p <= 100);
    last = p;
  }
  assert.equal(deductionPercent(0), 0);
  assert.equal(deductionPercent(500), 100);
  assert.equal(severityOf(0), "NONE");
  assert.equal(severityOf(30), "SEVERE");

  const angles = [{ slot: 1, analysis: { alignment: "good", damageIndex: 0 } }, { slot: 2, analysis: { alignment: "good", damageIndex: 0.1 } }];
  assert.equal(summarise(angles, 5000).suggestedAmount, 0);

  const severe = [{ slot: 1, analysis: { alignment: "good", damageIndex: 80 } }];
  const s = summarise(severe, 1234);
  assert.ok(s.suggestedAmount <= 1234 && s.range.high <= 1234);
  assert.equal(summarise(severe, 0).suggestedAmount, 0);
});

test("with no usable angle the summary asks for retakes instead of guessing", () => {
  const s = summarise([{ slot: 1, analysis: { alignment: "poor" } }, { slot: 2, analysis: null }], 1000);
  assert.equal(s.status, "NEEDS_RETAKE");
  assert.deepEqual(s.retakeSlots, [1, 2]);
  assert.equal(s.suggestedAmount, 0);
});
