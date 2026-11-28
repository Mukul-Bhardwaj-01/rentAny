// Straight-line (great circle) distance in kilometres, by the haversine formula.
const EARTH_RADIUS_KM = 6371;
const rad = (deg) => (deg * Math.PI) / 180;

export function distanceKm(a, b) {
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// The items within `radius` km of `origin`, nearest first, each with its
// distance. Items without coordinates are left out.
export function nearby(items, origin, radius) {
  return items
    .filter((i) => i.latitude !== null && i.longitude !== null)
    .map((i) => ({ item: i, km: distanceKm(origin, i) }))
    .filter(({ km }) => km <= radius)
    .sort((a, b) => a.km - b.km)
    .map(({ item, km }) => ({ ...item, distanceKm: Math.round(km * 10) / 10 }));
}
