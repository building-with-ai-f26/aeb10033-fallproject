// Daily save limits per account, so a leaked password (or a runaway script) can't fill the
// database or photo storage. Like the AI limit: every save adds a row to the daily_saves table,
// and the server counts this account's rows from the last 24 hours before saving more.
// Deleting a recipe doesn't remove its rows, so delete-and-save-again still counts.

const SAVE_LIMITS = { recipe: 50, chapter: 20, photo: 150 };

const NAMES = { recipe: ["recipe", "recipes"], chapter: ["chapter", "chapters"], photo: ["photo", "photos"] };

// recentKinds: the kind of each save in the last 24 hours, like ["recipe", "photo", "photo"].
// adding: what this request wants to save, like { recipe: 1, photo: 3 }.
// Returns "" if it fits, or a message saying which limit it would pass.
function checkSaves(recentKinds, adding, limits = SAVE_LIMITS) {
  for (const [kind, count] of Object.entries(adding)) {
    if (!count) continue;
    if (!(kind in limits)) throw new Error(`Unknown kind of save: ${kind}`);
    const used = recentKinds.filter((k) => k === kind).length;
    if (used + count > limits[kind]) {
      const [one, many] = NAMES[kind];
      const left = Math.max(limits[kind] - used, 0);
      const leftText = left ? ` You can save ${left} more ${left === 1 ? one : many} today.` : " Try again tomorrow.";
      return `You've reached the daily limit of ${limits[kind]} ${many} saved in 24 hours.${leftText}`;
    }
  }
  return "";
}

module.exports = { SAVE_LIMITS, checkSaves };
