// Helpers for the handover / return photo check.

// Phone photos are often over the 5 MB upload limit. Downscale to at most
// `maxSide` pixels and re-encode as JPEG (also applies the EXIF rotation).
export async function shrinkImage(blob, maxSide = 1600, quality = 0.85) {
  let source;
  let width;
  let height;
  try {
    source = await createImageBitmap(blob, { imageOrientation: "from-image" });
    ({ width, height } = source);
  } catch {
    const url = URL.createObjectURL(blob);
    try {
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("That file could not be read as an image"));
        img.src = url;
      });
      width = source.naturalWidth;
      height = source.naturalHeight;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  const out = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!out) throw new Error("That image could not be processed");
  return new File([out], `photo-${Date.now()}.jpg`, { type: "image/jpeg" });
}

// Turns a photo into a see-through "outline" (Sobel edges in cyan on a
// transparent background) to lay over the live camera view. Resolves to a
// data URL, or null if the browser won't let us read the pixels.
export function edgeOutline(url, maxSide = 480) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(8, Math.round(img.naturalWidth * scale));
        const h = Math.max(8, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        const src = ctx.getImageData(0, 0, w, h).data;
        const gray = new Float32Array(w * h);
        for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * src[i * 4] + 0.587 * src[i * 4 + 1] + 0.114 * src[i * 4 + 2];
        const out = ctx.createImageData(w, h);
        for (let y = 1; y < h - 1; y++) {
          for (let x = 1; x < w - 1; x++) {
            const i = y * w + x;
            const gx = gray[i - w + 1] + 2 * gray[i + 1] + gray[i + w + 1] - gray[i - w - 1] - 2 * gray[i - 1] - gray[i + w - 1];
            const gy = gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1] - gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1];
            const mag = Math.min(255, Math.hypot(gx, gy) / 3);
            const o = i * 4;
            out.data[o] = 0; out.data[o + 1] = 235; out.data[o + 2] = 255;
            out.data[o + 3] = mag > 40 ? Math.min(255, mag * 2.2) : 0;
          }
        }
        ctx.putImageData(out, 0, 0);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(null); // canvas "tainted" by a cross-origin image
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
