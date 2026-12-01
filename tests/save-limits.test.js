// Run: node --test
// Checks the daily save limits (no AI, no saved data needed).
const test = require("node:test");
const assert = require("node:assert/strict");
const { SAVE_LIMITS, checkSaves } = require("../save-limits.js");

const small = { recipe: 2, chapter: 1, photo: 3 };

test("saves under the limit are allowed", () => {
  assert.equal(checkSaves([], { recipe: 1, photo: 3 }, small), "");
  assert.equal(checkSaves(["recipe"], { recipe: 1 }, small), "");
});

test("the save that would pass the limit is refused", () => {
  assert.match(checkSaves(["recipe", "recipe"], { recipe: 1 }, small), /daily limit of 2 recipes.*Try again tomorrow/);
  assert.match(checkSaves(["chapter"], { chapter: 1 }, small), /daily limit of 1 chapters/);
});

test("a batch of photos too big for what's left says how many still fit", () => {
  assert.match(checkSaves(["photo"], { photo: 3 }, small), /You can save 2 more photos today/);
  assert.match(checkSaves(["photo", "photo"], { photo: 2 }, small), /You can save 1 more photo today/);
});

test("each kind is counted on its own", () => {
  // Lots of photos used up doesn't block a chapter.
  assert.equal(checkSaves(["photo", "photo", "photo"], { chapter: 1 }, small), "");
  // A recipe with photos is refused if either one is over.
  assert.match(checkSaves(["photo", "photo", "photo"], { recipe: 1, photo: 1 }, small), /photos/);
});

test("adding nothing is always fine", () => {
  assert.equal(checkSaves(["recipe", "recipe"], { recipe: 0, photo: 0 }, small), "");
});

test("the real limits are well above everyday use", () => {
  assert.deepEqual(SAVE_LIMITS, { recipe: 50, chapter: 20, photo: 150 });
});
