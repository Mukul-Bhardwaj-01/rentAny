# Photo-based damage check (handover vs return)

Estimates how much of the security deposit to deduct by comparing the photos
the owner took at **handover** with the photos the renter takes at **return**.
The estimate is only the *opening figure* of the negotiation: the owner can
use it as the amount of a deposit claim, and the renter can accept it or
dispute it (the existing claim / admin flow is unchanged).

**No trained model and no external API.** It is classical computer vision
written from scratch (`backend/src/utils/damageAnalysis.js`, about 450 lines),
so it needs no training data, costs nothing and works offline.

## Flow

1. Owner (booking CONFIRMED/ACTIVE): *Photos & damage check* → takes 4–8 photos
   in a fixed order (front, back, left, right, top, two corners, close-up).
2. Renter (booking ACTIVE, before the owner marks it returned): takes the same
   angles. The camera shows a blue **outline of the owner's photo** over the live
   view so the shot can be lined up exactly, plus a written instruction per angle.
3. Each return photo is compared with its handover photo straight away. The
   renter immediately sees, per angle, whether it matches and **how to move**
   ("move your camera a little to the right", "step back", "rotate slightly
   clockwise") and can retake only that angle.
4. When every angle is in, a suggested deduction is shown. After the owner marks
   the item returned, the claim form ("Report damage") offers it as a one-click
   starting amount.

## How the comparison works (per angle)

1. **Normalise**: both photos are resampled to 256 px and the second one's
   colour statistics are matched to the first (cancels exposure / white balance).
2. **Align**: find the scale, rotation and shift that make the return photo
   overlap the handover photo. Candidates are scored with normalised
   cross-correlation on *locally contrast-normalised* images (so lighting
   differences don't matter), searched coarse-to-fine over a 4-level pyramid.
   The winning transform is exactly "how far off the camera was", which gives
   the on-screen direction hints. A poor best score = wrong angle → retake.
3. **Compare block by block** (16×16 px) after warping:
   - *structure*: local-contrast difference, allowing a tiny residual shift,
     plus the share of clearly changed pixels (scratches, cracks, dents, missing parts)
   - *colour*: change in colour relative to brightness (stains, burns, paint)
   - *brightness*: a block darkening/lightening compared with its neighbours
     (smudges; large soft shadows cancel out)
4. Changed blocks are grouped into **regions** (drawn in red on the return photo)
   and summed into a **damage index** (share of the item that visibly changed).
5. **Combine angles**: 50 % average + 50 % worst angle (damage on one side is
   still damage), poorly aligned angles are ignored or down-weighted.
   Index → severity → % of the deposit via a piecewise-linear curve, rounded to
   ₹10 and capped at the deposit. A range and a confidence level are also shown.

## Limits (be honest about them)

- Finds *visible* changes: dents, cracks, stains, missing parts and clear
  scratches. Hairline scratches and internal/electrical faults cannot be seen.
- A hard-edged new shadow or very different lighting can look like a change;
  the red boxes let the owner check what was flagged.
- It is deliberately an estimate and a conversation starter, never an automatic
  deduction. Nothing is taken from a deposit without the existing claim flow.
- Thresholds were calibrated on synthetic photos (`backend/tests/damageScenes.js`)
  and should be tuned with real photos if the project continues.

## Tests

`cd backend && node --test tests/damage-analysis.test.js` (no database needed).
