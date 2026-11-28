import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, createContext, prisma } from "./helpers.js";

let server, api, ctx;

before(async () => {
  process.env.LISTING_COOLDOWN_SECONDS = "300";
  server = await startServer();
  api = server.api;
  ctx = createContext(api, "cooldown");
});

after(async () => {
  await ctx.cleanup();
  await server.close();
  await prisma.$disconnect();
});

function post(user) {
  const form = new FormData();
  const fields = { title: "Cooldown item", description: "Automated test item, please ignore", category: "Electronics", pricePerHour: "10", location: "Chandigarh" };
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  form.append("image", new Blob([png], { type: "image/png" }), "item.png");
  return api("POST", "/items", { token: user.token, form });
}

// Pretend the user's last submission was this many seconds ago.
async function age(user, seconds) {
  await prisma.user.update({
    where: { id: user.id },
    data: { lastListingAttemptAt: new Date(Date.now() - seconds * 1000) },
  });
}

test("a second listing within 5 minutes is refused, then allowed", async () => {
  const user = await ctx.registerUser("Once");
  assert.equal((await post(user)).status, 201);

  const blocked = await post(user);
  assert.equal(blocked.status, 429);
  assert.match(blocked.data.message, /try again in/);

  await age(user, 290);
  assert.equal((await post(user)).status, 429);
  await age(user, 301);
  assert.equal((await post(user)).status, 201);
});

test("the limit is per user", async () => {
  const a = await ctx.registerUser("First");
  const b = await ctx.registerUser("Second");
  assert.equal((await post(a)).status, 201);
  assert.equal((await post(b)).status, 201);
});

test("deleting a listing does not reset the limit", async () => {
  const user = await ctx.registerUser("Deleter");
  const first = await post(user);
  assert.equal((await api("DELETE", `/items/${first.data.id}`, { token: user.token })).status, 200);
  assert.equal((await post(user)).status, 429);
});

test("simultaneous requests create only one listing", async () => {
  const user = await ctx.registerUser("Racer");
  const results = await Promise.all([post(user), post(user), post(user), post(user)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 429, 429, 429]);
  assert.equal(await prisma.item.count({ where: { ownerId: user.id } }), 1);
});
