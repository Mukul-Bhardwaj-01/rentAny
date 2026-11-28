import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, createContext, notificationsFor, prisma, APPROVE } from "./helpers.js";
import { moderationClient, hasAiGeneratorLabel } from "../src/utils/moderation.js";

let server, api, ctx;
const original = { ...moderationClient };
const verdict = (patch) => JSON.stringify({ ...JSON.parse(APPROVE), ...patch });

before(async () => {
  server = await startServer();
  api = server.api;
  ctx = createContext(api, "moderation");
});

after(async () => {
  Object.assign(moderationClient, original);
  await ctx.cleanup();
  await server.close();
  await prisma.$disconnect();
});

const fields = { title: "Party speaker", description: "Automated test item, please ignore", category: "Electronics", pricePerHour: "10", location: "Chandigarh" };
function post(user) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  form.append("image", new Blob([png], { type: "image/png" }), "item.png");
  return api("POST", "/items", { token: user.token, form });
}
const count = (user) => prisma.item.count({ where: { ownerId: user.id } });

// Runs fn with the 5-minute limit switched on.
async function withCooldown(fn) {
  process.env.LISTING_COOLDOWN_SECONDS = "300";
  try {
    await fn();
  } finally {
    process.env.LISTING_COOLDOWN_SECONDS = "0";
  }
}

test("the AI sees the details and the photo, and an approved listing is published", async () => {
  const user = await ctx.registerUser("Good");
  let seen;
  moderationClient.complete = async (messages) => ((seen = messages), APPROVE);
  assert.equal((await post(user)).status, 201);
  const [text, image] = seen[1].content;
  assert.match(text.text, /Party speaker/);
  assert.equal(image.type, "image_url");
  assert.equal(await count(user), 1);
});

test("illegal, mismatched and AI-generated listings are refused with a notification", async () => {
  const cases = [
    [{ prohibited: true, reason: "Weapons are not allowed." }, /Weapons are not allowed/],
    [{ matches: false, reason: "The photo shows a chair." }, /shows a chair/],
    [{ ai_generated: true }, /AI-generated/],
  ];
  for (const [patch, expected] of cases) {
    const user = await ctx.registerUser(`Bad${Object.keys(patch)[0]}`);
    moderationClient.complete = async () => verdict(patch);
    const r = await post(user);
    assert.equal(r.status, 422);
    assert.match(r.data.message, expected);
    assert.equal(await count(user), 0);
    const [note] = await notificationsFor(user.id);
    assert.equal(note.type, "LISTING_REJECTED");
    assert.match(note.message, expected);
  }
});

test("a rejected submission still starts the 5-minute wait", async () => {
  const user = await ctx.registerUser("Retry");
  await withCooldown(async () => {
    moderationClient.complete = async () => verdict({ prohibited: true });
    assert.equal((await post(user)).status, 422);
    moderationClient.complete = async () => APPROVE;
    assert.equal((await post(user)).status, 429);
  });
});

test("if the review fails nothing is published, and the user needn't wait", async () => {
  const user = await ctx.registerUser("Outage");
  await withCooldown(async () => {
    const failures = [
      async () => { throw new Error("rate limit"); },
      async () => "not json",
      async () => JSON.stringify({ prohibited: false }),
    ];
    for (const fail of failures) {
      moderationClient.complete = fail;
      assert.equal((await post(user)).status, 503);
    }
    assert.equal(await count(user), 0);
    assert.equal((await notificationsFor(user.id)).length, 0);
    moderationClient.complete = async () => APPROVE;
    assert.equal((await post(user)).status, 201);
  });
});

test("a file labelled as AI-made is refused without asking the model", async () => {
  const user = await ctx.registerUser("Label");
  let asked = false;
  moderationClient.complete = async () => ((asked = true), APPROVE);
  moderationClient.fetchImage = async () => Buffer.from("...digitalsourcetype/trainedAlgorithmicMedia...");
  const r = await post(user);
  moderationClient.fetchImage = async () => Buffer.from("a photo");
  assert.equal(r.status, 422);
  assert.equal(asked, false);
  assert.equal(hasAiGeneratorLabel(Buffer.from("an ordinary camera photo")), false);
});

test("edits are reviewed; price changes are not; the last photo can't be removed", async () => {
  const user = await ctx.registerUser("Editor");
  moderationClient.complete = async () => APPROVE;
  const item = (await post(user)).data;
  const patch = (body) => api("PATCH", `/items/${item.id}`, { token: user.token, body });

  moderationClient.complete = async () => verdict({ prohibited: true, reason: "Not allowed." });
  assert.equal((await patch({ title: "Something forbidden" })).status, 422);
  assert.equal((await prisma.item.findUnique({ where: { id: item.id } })).title, "Party speaker");
  assert.equal((await patch({ pricePerHour: "25", title: "Party speaker" })).status, 200);

  const r = await api("DELETE", `/items/${item.id}/media/${item.media[0].id}`, { token: user.token });
  assert.equal(r.status, 409);
});

test("every fitting category is saved, unknown ones dropped, and each can be browsed", async () => {
  const user = await ctx.registerUser("Sorter");
  moderationClient.complete = async () => verdict({ categories: ["events & party", "Electronics", "Made Up"] });
  const item = (await post(user)).data;
  assert.deepEqual(item.categories, ["Events & Party", "Electronics"]);
  assert.equal(item.category, "Events & Party");
  for (const category of item.categories) {
    const list = (await api("GET", `/items?category=${encodeURIComponent(category)}`)).data;
    assert.ok(list.some((i) => i.id === item.id), category);
  }

  // New wording means new categories.
  moderationClient.complete = async () => verdict({ categories: ["Furniture"] });
  const r = await api("PATCH", `/items/${item.id}`, { token: user.token, body: { title: "Folding chair" } });
  assert.deepEqual(r.data.categories, ["Furniture"]);
});

test("an approval with no valid category publishes nothing", async () => {
  const user = await ctx.registerUser("NoCategory");
  moderationClient.complete = async () => verdict({ categories: ["Spaceships"] });
  assert.equal((await post(user)).status, 503);
  assert.equal(await count(user), 0);
});
