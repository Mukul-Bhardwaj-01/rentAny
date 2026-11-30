import { useEffect, useRef, useState } from "react";
import { edgeOutline, shrinkImage } from "../utils/photos.js";

// Full-screen camera with the handover photo laid over the live view, so the
// renter can line the item up exactly the way the owner photographed it.
// What you see in the frame is exactly what is captured (same crop/aspect).
//   referenceUrl : the owner's handover photo
//   title / hint : the angle's name and instruction
//   onCapture(file), onClose()
export default function CameraCapture({ referenceUrl, title, hint, onCapture, onClose }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [aspect, setAspect] = useState(3 / 4); // taken from the reference photo
  const [outline, setOutline] = useState(null);
  const [mode, setMode] = useState("outline"); // outline | photo
  const [opacity, setOpacity] = useState(0.55);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("This browser can't open the camera here (it needs https). Use \"Choose a photo\" instead.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1920 } },
          audio: false,
        });
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setReady(true);
      } catch {
        setError("Camera access was blocked or no camera was found. Use \"Choose a photo\" instead.");
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    const img = new Image();
    img.onload = () => img.naturalWidth && setAspect(img.naturalWidth / img.naturalHeight);
    img.src = referenceUrl;
    edgeOutline(referenceUrl).then((url) => {
      setOutline(url);
      if (!url) setMode("photo"); // can't draw outlines: fall back to a faded photo
    });
  }, [referenceUrl]);

  async function capture() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    // Crop the video to the frame's aspect ratio, as displayed (object-cover).
    const vw = video.videoWidth, vh = video.videoHeight;
    let sw = vw, sh = vh;
    if (vw / vh > aspect) sw = vh * aspect;
    else sh = vw / aspect;
    const sx = (vw - sw) / 2, sy = (vh - sh) / 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(sw);
    canvas.height = Math.round(sh);
    canvas.getContext("2d").drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) return setError("Could not take the photo. Please try again.");
    onCapture(await shrinkImage(blob));
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div className="flex items-start justify-between gap-3 p-3">
        <div className="min-w-0">
          <p className="font-semibold">{title}</p>
          <p className="text-xs text-slate-300">{hint}</p>
        </div>
        <button onClick={onClose} className="shrink-0 rounded border border-white/40 px-3 py-1 text-sm">Close</button>
      </div>

      <div className="flex flex-1 items-center justify-center overflow-hidden px-3">
        {error ? (
          <p className="max-w-sm rounded bg-white/10 p-4 text-center text-sm">{error}</p>
        ) : (
          <div className="relative overflow-hidden rounded-lg" style={{ aspectRatio: aspect, width: `min(100%, ${(65 * aspect).toFixed(2)}vh)` }}>
            <video ref={videoRef} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
            {ready && mode === "outline" && outline && <img src={outline} alt="" className="pointer-events-none absolute inset-0 h-full w-full object-fill" />}
            {ready && mode === "photo" && <img src={referenceUrl} alt="" style={{ opacity }} className="pointer-events-none absolute inset-0 h-full w-full object-cover" />}
            {!ready && <p className="absolute inset-0 flex items-center justify-center text-sm text-slate-300">Starting camera…</p>}
          </div>
        )}
      </div>

      <div className="space-y-3 p-3">
        <p className="text-center text-xs text-slate-300">
          Line the item up with the {mode === "outline" ? "blue outline" : "faded photo"} before you press the button.
        </p>
        <div className="flex items-center justify-center gap-3 text-xs">
          {outline && (
            <button onClick={() => setMode(mode === "outline" ? "photo" : "outline")} className="rounded border border-white/40 px-3 py-1">
              Show {mode === "outline" ? "faded photo" : "outline"}
            </button>
          )}
          {mode === "photo" && (
            <label className="flex items-center gap-2">
              See-through
              <input type="range" min="0.15" max="0.85" step="0.05" value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} />
            </label>
          )}
        </div>
        <div className="flex justify-center">
          <button disabled={!ready} onClick={capture} aria-label="Take photo"
            className="h-16 w-16 rounded-full border-4 border-white bg-white/90 disabled:opacity-40" />
        </div>
      </div>
    </div>
  );
}
