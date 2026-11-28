import { useState } from "react";

const RADII = [5, 10, 25, 50, 100];

// Picks where to look: the browser's location or a typed area.
// `onChange` receives the new place (or null) and returns an error message.
export default function NearbyPicker({ place, onChange }) {
  const [text, setText] = useState("");
  const [radius, setRadius] = useState(25);
  const [error, setError] = useState("");
  const [locating, setLocating] = useState(false);

  async function apply(where) {
    setError("");
    setError((await onChange(where)) || "");
  }

  function handleSubmit(e) {
    e.preventDefault();
    const near = text.trim();
    if (near) apply({ near, radius, label: near });
  }

  function useMyLocation() {
    if (!navigator.geolocation) return setError("This browser can't share a location. Type your area instead.");
    setError("");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        setText("");
        // Three decimals is about 100 m: enough here, and less precise to share.
        apply({ lat: coords.latitude.toFixed(3), lng: coords.longitude.toFixed(3), radius, label: "your location" });
      },
      () => {
        setLocating(false);
        setError("Couldn't get your location. Allow location access, or type your area.");
      },
      { timeout: 10000, maximumAge: 5 * 60 * 1000 }
    );
  }

  function changeRadius(e) {
    const next = Number(e.target.value);
    setRadius(next);
    if (place) apply({ ...place, radius: next });
  }

  function clear() {
    setText("");
    apply(null);
  }

  return (
    <div className="mt-3 border-t border-slate-100 pt-3 text-sm">
      <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2">
        <span className="w-full text-xs text-slate-500 sm:w-auto">📍 Near</span>
        <input className="input min-w-0 flex-1 py-1.5 sm:max-w-xs" placeholder="Area or city, e.g. Mohali"
          aria-label="Area or city" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn-secondary py-1.5">Go</button>
        <button type="button" onClick={useMyLocation} disabled={locating} className="btn-secondary py-1.5">
          {locating ? "Locating..." : "Use my location"}
        </button>
        <select className="input w-auto py-1.5" value={radius} onChange={changeRadius} aria-label="Distance">
          {RADII.map((km) => (
            <option key={km} value={km}>Within {km} km</option>
          ))}
        </select>
        {place && (
          <button type="button" onClick={clear} className="link">Clear location</button>
        )}
      </form>
      {error && <p className="mt-2 text-red-600" role="alert">{error}</p>}
      <p className="mt-2 text-xs text-slate-400">Place search © OpenStreetMap contributors</p>
    </div>
  );
}
