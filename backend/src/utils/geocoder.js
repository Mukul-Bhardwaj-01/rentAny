// Turns a typed place ("Sector 17, Chandigarh") into coordinates using
// OpenStreetMap's free Nominatim service. Its usage policy asks for at most one
// request a second, an identifying User-Agent and caching:
// https://operations.osmfoundation.org/policies/nominatim/
const GAP_MS = 1100;
const MAX_WAITING = 10;
const MAX_CACHED = 500;
const MAX_ATTEMPTS = 3;

// Kept in one object so tests can replace it. Resolves to Nominatim's results.
export const geocoder = {
  gapMs: GAP_MS,
  async search(query) {
    const url = new URL(process.env.GEOCODER_URL || "https://nominatim.openstreetmap.org/search");
    url.search = new URLSearchParams({
      q: query,
      format: "json",
      limit: "1",
      countrycodes: process.env.GEOCODER_COUNTRY || "in",
    });
    const res = await fetch(url, {
      headers: { "User-Agent": "rentAny-student-project/1.0 (https://github.com/Mukul-Bhardwaj-01/rentAny)" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Geocoder answered ${res.status}`);
    return res.json();
  },
};

const cache = new Map();
let queue = Promise.resolve();
let waiting = 0;

// One request at a time, spaced out.
function throttled(query) {
  if (waiting >= MAX_WAITING) return Promise.reject(new Error("Too many location lookups"));
  waiting += 1;
  const result = queue.then(() => geocoder.search(query));
  queue = result
    .catch(() => {})
    .then(() => new Promise((resolve) => setTimeout(resolve, geocoder.gapMs)))
    .then(() => {
      waiting -= 1;
    });
  return result;
}

async function lookUp(query) {
  const key = query.toLowerCase();
  if (cache.has(key)) return cache.get(key);
  const [hit] = await throttled(query);
  const point = hit ? { latitude: Number(hit.lat), longitude: Number(hit.lon) } : null;
  const valid = point && Number.isFinite(point.latitude) && Number.isFinite(point.longitude) ? point : null;
  if (cache.size >= MAX_CACHED) cache.clear();
  cache.set(key, valid);
  return valid;
}

// Coordinates of a place, or null if it isn't known. Detailed addresses often
// aren't, so the leading parts are dropped one by one ("Room 4, Sector 17,
// Chandigarh" -> "Sector 17, Chandigarh"). Throws if the service fails.
export async function locate(place) {
  const parts = place.split(",").map((p) => p.trim()).filter(Boolean);
  for (let i = 0; i < Math.min(parts.length, MAX_ATTEMPTS); i += 1) {
    const query = parts.slice(i).join(", ");
    // The whole country is too vague to count as a match.
    if (i > 0 && query.toLowerCase() === "india") break;
    const point = await lookUp(query);
    if (point) return point;
  }
  return null;
}

// For saving a listing: a failed lookup must never stop it being published.
export async function coordinatesFor(place) {
  try {
    return (await locate(place)) ?? { latitude: null, longitude: null };
  } catch (err) {
    console.error("Could not look up a listing's location:", err.message);
    return { latitude: null, longitude: null };
  }
}

export function clearGeocodeCache() {
  cache.clear();
}
