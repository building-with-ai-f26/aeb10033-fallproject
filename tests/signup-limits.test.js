// Run: node --test
// Checks the sign-up rules (no accounts are made, no internet needed).
const test = require("node:test");
const assert = require("node:assert/strict");
const { SIGNUPS_PER_HOUR, checkSignup, makeSignupLimiter } = require("../signup-limits.js");

test("a normal email and an 8-character password are fine", () => {
  assert.equal(checkSignup("cook@example.com", "12345678"), "");
});

test("bad emails are refused", () => {
  for (const email of ["", "cook", "cook@", "cook@example", "a b@example.com", `${"a".repeat(250)}@example.com`]) {
    assert.match(checkSignup(email, "12345678"), /email address/);
  }
});

test("short and too-long passwords are refused", () => {
  assert.match(checkSignup("cook@example.com", "1234567"), /at least 8/);
  assert.equal(checkSignup("cook@example.com", "a".repeat(72)), "");
  assert.match(checkSignup("cook@example.com", "a".repeat(73)), /too long/);
});

test("an address is stopped at the limit, and other addresses aren't", () => {
  const limiter = makeSignupLimiter({ max: 2 });
  assert.equal(limiter.take("1.1.1.1"), true);
  assert.equal(limiter.take("1.1.1.1"), true);
  assert.equal(limiter.take("1.1.1.1"), false);
  assert.equal(limiter.take("2.2.2.2"), true);
});

test("the limit frees up after an hour", () => {
  let time = 0;
  const limiter = makeSignupLimiter({ max: 1, now: () => time });
  assert.equal(limiter.take("1.1.1.1"), true);
  time = 59 * 60 * 1000;
  assert.equal(limiter.take("1.1.1.1"), false);
  time = 60 * 60 * 1000;
  assert.equal(limiter.take("1.1.1.1"), true);
});

test("a sign-up that failed doesn't use up the limit", () => {
  const limiter = makeSignupLimiter({ max: 1 });
  limiter.take("1.1.1.1");
  limiter.giveBack("1.1.1.1");
  assert.equal(limiter.take("1.1.1.1"), true);
});

test("the default limit is 5 an hour", () => {
  assert.equal(SIGNUPS_PER_HOUR, 5);
});
