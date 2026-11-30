import { useEffect, useRef, useState } from "react";
import api, { getErrorMessage } from "../api/axios.js";
import { useDirectUpload } from "../hooks/useDirectUpload.js";
import { shrinkImage } from "../utils/photos.js";
import { formatPrice } from "../utils/format.js";
import CameraCapture from "./CameraCapture.jsx";

const rs = (v) => `₹${formatPrice(v)}`;

const SEVERITY = {
  NONE: { label: "No visible damage", cls: "bg-green-100 text-green-800" },
  MINOR: { label: "Minor change", cls: "bg-yellow-100 text-yellow-800" },
  MODERATE: { label: "Moderate damage", cls: "bg-orange-100 text-orange-800" },
  MAJOR: { label: "Major damage", cls: "bg-red-100 text-red-800" },
  SEVERE: { label: "Severe damage", cls: "bg-red-200 text-red-900" },
};
const ALIGNMENT = {
  good: { label: "Well aligned", cls: "text-green-700" },
  fair: { label: "Roughly aligned: retake for a better result", cls: "text-amber-700" },
  poor: { label: "Doesn't match the handover angle: please retake", cls: "text-red-700" },
};

// A photo with the changed areas outlined on it (regions are fractions of the photo).
function MarkedImage({ src, regions = [], alt }) {
  return (
    <div className="relative overflow-hidden rounded">
      <img src={src} alt={alt} className="block w-full" />
      {regions.map((r, i) => (
        <div key={i} className="pointer-events-none absolute rounded-sm border-2 border-red-500 bg-red-500/15"
          style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }} />
      ))}
    </div>
  );
}

// Hidden file input + the visible button that opens it.
function FilePicker({ label, camera = false, onFile, className = "btn btn-sm border" }) {
  const ref = useRef(null);
  return (
    <>
      <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp" {...(camera ? { capture: "environment" } : {})} className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
      <button type="button" className={className} onClick={() => ref.current?.click()}>{label}</button>
    </>
  );
}

// One angle: reference photo, instruction, and the renter's photo with its result.
function AngleCard({ angle, before, picked, returned, canRetake, onOpenCamera, onFile, onClear }) {
  const analysis = returned?.analysis;
  const verdict = analysis ? ALIGNMENT[analysis.alignment] : null;
  return (
    <li className="rounded border p-2 text-sm">
      <p className="font-medium">{angle.slot}. {angle.label}</p>
      <div className="mt-1 grid grid-cols-2 gap-2">
        <div>
          <p className="mb-0.5 text-xs text-slate-500">Handover</p>
          {before ? <img src={before.url} alt={`Handover: ${angle.label}`} className="block w-full rounded" /> : <div className="h-24 rounded bg-slate-100" />}
        </div>
        <div>
          <p className="mb-0.5 text-xs text-slate-500">{picked ? "New photo (not sent yet)" : "Return"}</p>
          {picked ? (
            <img src={picked.preview} alt="New return photo" className="block w-full rounded ring-2 ring-blue-500" />
          ) : returned ? (
            <MarkedImage src={returned.url} regions={analysis && analysis.alignment !== "poor" ? analysis.regions : []} alt={`Return: ${angle.label}`} />
          ) : (
            <div className="flex h-24 items-center justify-center rounded border border-dashed text-xs text-slate-400">No photo yet</div>
          )}
        </div>
      </div>

      {canRetake && !picked && <p className="mt-1 text-xs text-slate-600">💡 {angle.hint}</p>}

      {!picked && verdict && (
        <div className="mt-1 text-xs">
          <p className={`font-medium ${verdict.cls}`}>{verdict.label}</p>
          {analysis.hints.map((h) => <p key={h} className="text-slate-700">→ {h}</p>)}
          {analysis.alignment !== "poor" && analysis.regions.length > 0 && (
            <p className="text-red-700">Changed area{analysis.regions.length > 1 ? "s" : ""} marked in red.</p>
          )}
        </div>
      )}

      {canRetake && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className="btn btn-sm bg-slate-900 text-white" onClick={onOpenCamera}>
            📷 {returned || picked ? "Retake with outline" : "Open camera with outline"}
          </button>
          <FilePicker label="Choose a photo" onFile={onFile} />
          {picked && <button type="button" className="btn btn-sm border" onClick={onClear}>Discard</button>}
        </div>
      )}
    </li>
  );
}

function Summary({ data }) {
  const s = data.summary;
  if (!s) return null;
  if (s.status === "NEEDS_RETAKE") {
    return <p className="alert-error">None of the return photos matched the handover angles well enough to compare. Please retake the photos marked above.</p>;
  }
  const sev = SEVERITY[s.severity];
  return (
    <div className="rounded border bg-slate-50 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded px-2 py-0.5 text-xs font-semibold ${sev.cls}`}>{sev.label}</span>
        <span className="text-xs text-slate-500">Confidence: {s.confidence.toLowerCase()} · damage score {s.damageIndex}</span>
      </div>
      {Number(data.securityDeposit) > 0 ? (
        <p className="mt-2">
          Suggested deduction from the deposit: <b>{rs(s.suggestedAmount)}</b>{" "}
          <span className="text-slate-500">of {rs(data.securityDeposit)}</span>
          {s.suggestedAmount > 0 && <span className="text-xs text-slate-500"> (likely between {rs(s.range.low)} and {rs(s.range.high)})</span>}
        </p>
      ) : (
        <p className="mt-2 text-slate-600">This booking has no security deposit, so there is nothing to deduct.</p>
      )}
      {s.status === "PARTIAL" && (
        <p className="mt-1 text-xs text-amber-700">Angle{s.retakeSlots.length > 1 ? "s" : ""} {s.retakeSlots.join(", ")} couldn't be compared, so this estimate may be low. Retake {s.retakeSlots.length > 1 ? "them" : "it"} if you can.</p>
      )}
      <p className="mt-2 text-xs text-slate-500">
        This is an automatic estimate from comparing the photos (no one has judged it yet). It is meant as a fair starting point for the owner and renter to discuss, not a final decision. {data.role === "owner"
          ? "You can use it as the amount when you raise a claim; the renter can accept it or dispute it."
          : "The owner may start a claim from it; you can accept it or dispute it."}
      </p>
    </div>
  );
}

// Photos & damage check for one booking: the owner photographs the item at
// handover, the renter photographs the same angles at return, and the
// comparison suggests how much to deduct from the deposit.
export default function InspectionPanel({ bookingId, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState({}); // slot -> { file, preview }
  const [cameraSlot, setCameraSlot] = useState(null);
  const [replacing, setReplacing] = useState(false);
  const { statuses, uploadFiles, reset } = useDirectUpload();
  const pickedRef = useRef(picked);
  pickedRef.current = picked;

  async function load() {
    try {
      setData((await api.get(`/bookings/${bookingId}/inspection`)).data);
    } catch (err) {
      setError(getErrorMessage(err, "Could not load the photos"));
    }
  }
  useEffect(() => { load(); }, [bookingId]);
  useEffect(() => () => Object.values(pickedRef.current).forEach((p) => URL.revokeObjectURL(p.preview)), []);

  function setPhoto(slot, file) {
    setError("");
    setPicked((prev) => {
      if (prev[slot]) URL.revokeObjectURL(prev[slot].preview);
      return { ...prev, [slot]: { file, preview: URL.createObjectURL(file) } };
    });
  }
  async function onFile(slot, raw) {
    try {
      setPhoto(slot, await shrinkImage(raw));
    } catch (err) {
      setError(err.message);
    }
  }
  function clearPhoto(slot) {
    setPicked((prev) => {
      if (prev[slot]) URL.revokeObjectURL(prev[slot].preview);
      const next = { ...prev };
      delete next[slot];
      return next;
    });
  }
  function finish(newData) {
    Object.values(picked).forEach((p) => URL.revokeObjectURL(p.preview));
    setPicked({});
    setReplacing(false);
    reset();
    setData(newData);
    onChanged?.();
  }

  // Uploads the chosen photos to Cloudinary, then tells our server about them.
  async function send(path, makeBody) {
    const slots = Object.keys(picked).map(Number).sort((a, b) => a - b);
    setBusy(true);
    setError("");
    try {
      const up = await uploadFiles(slots.map((s) => picked[s].file), null);
      if (!up.ok) return setError(up.error);
      const res = await api.post(`/bookings/${bookingId}/inspection/${path}`, makeBody(slots, up.publicIds));
      finish(res.data);
    } catch (err) {
      setError(getErrorMessage(err, "Could not save the photos"));
    } finally {
      setBusy(false);
    }
  }
  const sendHandover = () => send("handover", (slots, ids) => ({ publicIds: ids }));
  const sendReturn = () => send("return", (slots, ids) => ({ photos: slots.map((slot, i) => ({ slot, publicId: ids[i] })) }));

  if (!data) return <p className="mt-2 text-sm text-slate-500">{error || "Loading photos…"}</p>;

  const { angles, handover, returned, role } = data;
  const pickedSlots = Object.keys(picked).map(Number);
  const uploading = [...statuses.values()].some((s) => s.status === "uploading");
  const handoverBySlot = new Map(handover.map((p) => [p.slot, p]));
  const returnedBySlot = new Map(returned.map((p) => [p.slot, p]));
  const showHandoverForm = data.canUploadHandover && (handover.length === 0 || replacing);

  // Owner's form needs 4+ photos filling slots 1..N with no gaps.
  const filled = pickedSlots.length;
  const contiguous = pickedSlots.every((s) => s <= filled);
  const handoverReady = filled >= data.limits.min && contiguous;

  return (
    <div className="mt-3 space-y-3 border-t pt-3 text-sm">
      <p className="font-semibold">Photos &amp; damage check</p>
      {error && <p className="alert-error">{error}</p>}

      {cameraSlot && (
        <CameraCapture
          referenceUrl={handoverBySlot.get(cameraSlot).url}
          title={`${cameraSlot}. ${angles[cameraSlot - 1].label}`}
          hint={angles[cameraSlot - 1].hint}
          onClose={() => setCameraSlot(null)}
          onCapture={(file) => { setPhoto(cameraSlot, file); setCameraSlot(null); }}
        />
      )}

      {/* ---------- Owner: handover photos ---------- */}
      {showHandoverForm && (
        <div className="space-y-2">
          <p className="text-slate-700">
            Take {data.limits.min} to {data.limits.max} photos of the item <b>right before you hand it over</b>, one per angle, in this order.
            The renter will have to take the same photos when returning it, and any difference is compared to estimate damage.
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {angles.map((a) => (
              <li key={a.slot} className="rounded border p-2">
                <p className="font-medium">{a.slot}. {a.label}{a.slot <= data.limits.min && <span className="text-red-600"> *</span>}</p>
                <p className="text-xs text-slate-500">{a.hint}</p>
                {picked[a.slot] && <img src={picked[a.slot].preview} alt={a.label} className="mt-1 block w-full rounded" />}
                <div className="mt-1 flex gap-2">
                  <FilePicker camera label={picked[a.slot] ? "Retake" : "📷 Take / choose photo"} onFile={(f) => onFile(a.slot, f)} />
                  {picked[a.slot] && <button type="button" className="btn btn-sm border" onClick={() => clearPhoto(a.slot)}>Remove</button>}
                </div>
              </li>
            ))}
          </ul>
          {filled > 0 && !contiguous && <p className="text-xs text-red-600">Fill the angles in order without skipping one (1, 2, 3, …).</p>}
          <div className="flex items-center gap-2">
            <button disabled={!handoverReady || busy} onClick={sendHandover} className="btn btn-sm bg-slate-900 text-white disabled:opacity-50">
              {busy ? (uploading ? "Uploading…" : "Saving…") : `Save ${filled} handover photo${filled === 1 ? "" : "s"}`}
            </button>
            {replacing && <button className="btn btn-sm border" onClick={() => { setReplacing(false); setPicked({}); }}>Cancel</button>}
            {!handoverReady && <span className="text-xs text-slate-500">At least {data.limits.min} photos (angles marked *)</span>}
          </div>
        </div>
      )}

      {/* ---------- Handover photos exist ---------- */}
      {handover.length === 0 && !showHandoverForm && (
        <p className="text-slate-600">
          {role === "owner"
            ? "No handover photos were added for this booking."
            : "The owner hasn't added handover photos for this booking, so there is nothing to compare your return photos with."}
        </p>
      )}

      {handover.length > 0 && !showHandoverForm && (
        <>
          {role === "owner" && data.bookingStatus === "ACTIVE" && returned.length === 0 && (
            <p className="rounded bg-blue-50 p-2 text-blue-900">
              Waiting for the renter's return photos. Ask them to take them before you mark the item as returned; after that they can't be added.
            </p>
          )}
          {role === "renter" && data.canUploadReturn && (
            <div className="rounded bg-blue-50 p-2 text-blue-900">
              <p className="font-medium">Returning the item? Take the same photos again.</p>
              <ul className="mt-1 list-disc pl-5 text-xs">{data.tips.map((t) => <li key={t}>{t}</li>)}</ul>
            </div>
          )}

          <ul className="grid gap-2 sm:grid-cols-2">
            {handover.map((h) => (
              <AngleCard
                key={h.slot}
                angle={angles[h.slot - 1]}
                before={h}
                picked={picked[h.slot]}
                returned={returnedBySlot.get(h.slot)}
                canRetake={data.canUploadReturn}
                onOpenCamera={() => setCameraSlot(h.slot)}
                onFile={(f) => onFile(h.slot, f)}
                onClear={() => clearPhoto(h.slot)}
              />
            ))}
          </ul>

          {data.canUploadReturn && (
            <div className="flex flex-wrap items-center gap-2">
              <button disabled={pickedSlots.length === 0 || busy} onClick={sendReturn} className="btn btn-sm bg-slate-900 text-white disabled:opacity-50">
                {busy ? (uploading ? "Uploading…" : "Comparing photos…") : `Upload & check ${pickedSlots.length || ""} photo${pickedSlots.length === 1 ? "" : "s"}`}
              </button>
              {data.missingSlots.length > 0 && <span className="text-xs text-slate-600">Still needed: angle{data.missingSlots.length > 1 ? "s" : ""} {data.missingSlots.join(", ")}</span>}
              {data.missingSlots.length === 0 && pickedSlots.length === 0 && <span className="text-xs text-slate-600">You can retake any angle until the owner marks the item returned.</span>}
            </div>
          )}

          {data.summary && <Summary data={data} />}
          {role === "owner" && data.summary && data.bookingStatus === "COMPLETED" && data.claimDraft && (
            <p className="text-xs text-slate-600">To use this, open “Payment &amp; deposit” → “Report damage / late return”. The amount is ready to fill in.</p>
          )}

          {data.canUploadHandover && returned.length === 0 && (
            <button className="text-xs text-blue-600" onClick={() => { setReplacing(true); setPicked({}); }}>Replace the handover photos</button>
          )}
        </>
      )}
    </div>
  );
}
