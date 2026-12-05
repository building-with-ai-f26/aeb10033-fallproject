// Run: node --test
// Checks the daily AI limits, per account and app-wide (no AI, no saved data needed).
const test = require("node:test");
const assert = require("node:assert/strict");
const { APP_DAILY_AI_LIMIT, limitSetting, checkAiReads } = require("../ai-limits.js");

const limits = { accountLimit: 3, appLimit: 10 };

test("reads under both limits are allowed, including the last one", () => {
  assert.equal(checkAiReads({ mine: 0, everyone: 0, ...limits }), "");
  assert.equal(checkAiReads({ mine: 2, everyone: 9, ...limits }), "");
});

test("an account at its own limit is refused", () => {
  assert.match(checkAiReads({ mine: 3, everyone: 3, ...limits }), /You've read 3 recipes/);
});

test("a brand-new account is refused once the whole app is at its limit", () => {
  assert.match(checkAiReads({ mine: 0, everyone: 10, ...limits }), /shared by everyone/);
});

test("a missing count stops the read instead of letting it through", () => {
  for (const everyone of [undefined, null, "5", NaN]) {
    assert.throws(() => checkAiReads({ mine: 0, everyone, ...limits }), /Couldn't count/);
  }
});

test("limit settings use the number given, or the default if it isn't a positive whole number", () => {
  assert.equal(limitSetting("300", 100), 300);
  assert.equal(limitSetting(" 40 ", 5), 40);
  for (const value of [undefined, "", "abc", "0", "-5", "2.5", "1e3", "40 people"]) {
    assert.equal(limitSetting(value, 100), 100, `"${value}" should fall back`);
  }
});

test("the default app-wide limit is 100", () => {
  assert.equal(APP_DAILY_AI_LIMIT, 100);
  assert.equal(checkAiReads({ mine: 0, everyone: 99, accountLimit: 30 }), "");
  assert.notEqual(checkAiReads({ mine: 0, everyone: 100, accountLimit: 30 }), "");
});
