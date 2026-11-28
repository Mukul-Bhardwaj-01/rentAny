import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, createContext, prisma } from "./helpers.js";
import { mailer } from "../src/utils/mailer.js";

let server, api, ctx, sent;
const original = mailer.send;

before(async () => {
  server = await startServer();
  api = server.api;
  ctx = createContext(api, "reset");
});

after(async () => {
  mailer.send = original;
  await ctx.cleanup();
  await server.close();
  await prisma.$disconnect();
});

const forgot = (email) => api("POST", "/auth/forgot-password", { body: { email } });
const reset = (token, password) => api("POST", "/auth/reset-password", { body: { token, password } });
const emailOf = async (user) => (await prisma.user.findUnique({ where: { id: user.id } })).email;
const tokenIn = (mail) => mail.text.match(/token=([0-9a-f]{64})/)[1];
const capture = () => {
  sent = [];
  mailer.send = async (mail) => sent.push(mail);
};

test("the emailed link changes the password once and signs out old sessions", async () => {
  capture();
  const user = await ctx.registerUser("Forgetful");
  const email = await emailOf(user);
  assert.equal((await forgot(email.toUpperCase())).status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, email);
  const token = tokenIn(sent[0]);
  // Only a hash is stored.
  assert.notEqual((await prisma.user.findUnique({ where: { id: user.id } })).resetTokenHash, token);

  assert.equal((await reset(token, "short")).status, 400);
  // Session tokens record whole seconds.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal((await reset(token, "brand new password")).status, 200);
  assert.equal((await reset(token, "another password")).status, 400);

  assert.equal((await api("GET", "/auth/me", { token: user.token })).status, 401);
  const login = await api("POST", "/auth/login", { body: { email, password: "brand new password" } });
  assert.equal(login.status, 200);
  assert.equal((await api("GET", "/auth/me", { token: login.data.token })).status, 200);
});

test("unknown emails get the same answer and nothing is sent", async () => {
  capture();
  const known = await ctx.registerUser("Known");
  const a = await forgot(await emailOf(known));
  const b = await forgot("nobody-here@example.com");
  assert.equal(b.status, 200);
  assert.deepEqual(a.data, b.data);
  assert.equal(sent.length, 1);
});

test("asking repeatedly sends one email", async () => {
  capture();
  const email = await emailOf(await ctx.registerUser("Clicker"));
  await Promise.all([forgot(email), forgot(email), forgot(email)]);
  assert.equal(sent.length, 1);
});

test("an expired or made-up link is refused", async () => {
  capture();
  const user = await ctx.registerUser("Late");
  await forgot(await emailOf(user));
  await prisma.user.update({ where: { id: user.id }, data: { resetTokenExpiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await reset(tokenIn(sent[0]), "brand new password")).status, 400);
  assert.equal((await reset("f".repeat(64), "brand new password")).status, 400);
});

test("a mail failure doesn't reveal anything", async () => {
  mailer.send = async () => { throw new Error("SMTP down"); };
  const email = await emailOf(await ctx.registerUser("Mailfail"));
  assert.equal((await forgot(email)).status, 200);
});
