import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startServer, createContext, prisma } from "./helpers.js";
import { geocoder, clearGeocodeCache } from "../src/utils/geocoder.js";
import { distanceKm } from "../src/utils/distance.js";

const PLACES = {
  "sector 17, chandigarh": { lat: "30.7410", lon: "76.7790" },
  mohali: { lat: "30.7046", lon: "76.7179" },
  delhi: { lat: "28.6139", lon: "77.2090" },
};

let server, api, ctx, asked, ids;
const original = geocoder.search;
const fakeSearch = async (query) => {
  asked.push(query);
  const hit = PLACES[query.toLowerCase()];
  return hit ? [hit] : [];
};

before(async () => {
  server = await startServer();
  api = server.api;
  ctx = createContext(api, "nearby");
});

beforeEach(() => {
  asked = [];
  clearGeocodeCache();
  geocoder.search = fakeSearch;
});

after(async () => {
  geocoder.search = original;
  await ctx.cleanup();
  await server.close();
  await prisma.$disconnect();
});

const row = (id) => prisma.item.findUnique({ where: { id } });
const near = async (query) => {
  const res = await api("GET", `/items?${query}`);
  return { ...res, mine: Array.isArray(res.data) ? res.data.filter((i) => ids.includes(i.id)) : [] };
};

test("distance is measured in kilometres", () => {
  const km = distanceKm({ latitude: 30.741, longitude: 76.779 }, { latitude: 28.6139, longitude: 77.209 });
  assert.ok(km > 235 && km < 245, String(km));
});

test("listings get coordinates and are returned nearest first within the radius", async () => {
  const owner = await ctx.registerUser("Owner");
  ids = [];
  for (const location of ["Delhi", "Mohali", "Room 4, Sector 17, Chandigarh", "Nowhere at all"]) {
    const item = await ctx.createItem(owner, { location });
    ids.push(item.id);
  }
  const [delhi, mohali, chandigarh, nowhere] = ids;
  assert.equal((await row(chandigarh)).latitude, 30.741);
  assert.equal((await row(nowhere)).latitude, null);

  const around = await near("near=Sector%2017,%20Chandigarh&radius=25");
  assert.equal(around.status, 200);
  assert.deepEqual(around.mine.map((i) => i.id), [chandigarh, mohali]);
  assert.equal(around.mine[0].distanceKm, 0);
  assert.ok(around.mine[1].distanceKm > 5 && around.mine[1].distanceKm < 10);

  const far = await near("lat=30.7410&lng=76.7790&radius=500");
  assert.deepEqual(far.mine.map((i) => i.id), [chandigarh, mohali, delhi]);

  // Without a place, everything is listed as before.
  const all = await near("");
  assert.equal(all.mine.length, 4);
  assert.equal(all.mine[0].distanceKm, undefined);

  // Moving a listing updates its coordinates.
  const moved = await api("PATCH", `/items/${delhi}`, { token: owner.token, body: { location: "Mohali" } });
  assert.equal(moved.status, 200);
  assert.equal((await row(delhi)).latitude, 30.7046);
});

test("unknown places and bad numbers are refused", async () => {
  assert.equal((await api("GET", "/items?near=Atlantis")).status, 400);
  assert.equal((await api("GET", "/items?lat=30")).status, 400);
  assert.equal((await api("GET", "/items?lat=abc&lng=76")).status, 400);
  assert.equal((await api("GET", "/items?lat=95&lng=76")).status, 400);
  assert.equal((await api("GET", "/items?near=Mohali&radius=0")).status, 400);
});

test("repeat lookups come from the cache", async () => {
  await api("GET", "/items?near=Mohali");
  await api("GET", "/items?near=mohali");
  assert.deepEqual(asked, ["Mohali"]);
});

test("a geocoder outage doesn't block listing, and search says so", async () => {
  geocoder.search = async () => { throw new Error("down"); };
  const owner = await ctx.registerUser("Outage");
  const item = await ctx.createItem(owner, { location: "Mohali" });
  assert.equal((await row(item.id)).latitude, null);
  assert.equal((await api("GET", "/items?near=Mohali")).status, 503);
});
