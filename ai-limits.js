// Daily AI limits: one per account, and one for the whole app. Without the app-wide limit,
// someone could get around the account limit by making many accounts.
// Both count reads from the last 24 hours in the ai_reads table (see supabase/schema.sql).

const APP_DAILY_AI_LIMIT = 100; // the default; Render's APP_DAILY_AI_LIMIT setting can change it

// Turns a limit setting from .env or Render into a whole number. If it's missing or isn't a
// positive whole number (like "abc", "0", or "2.5"), the default is used instead.
function limitSetting(value, fallback) {
  const text = String(value ?? "").trim();
  return /^[1-9]\d*$/.test(text) ? Number(text) : fallback;
}

// mine: this account's reads. everyone: all accounts' reads together.
// Returns "" if one more read is allowed, or a message saying why not.
function checkAiReads({ mine, everyone, accountLimit, appLimit = APP_DAILY_AI_LIMIT }) {
  if (!Number.isInteger(mine) || !Number.isInteger(everyone)) throw new Error("Couldn't count the AI reads."); // refuse rather than guess
  if (mine >= accountLimit) {
    return `You've read ${accountLimit} recipes with AI in the last 24 hours, the daily limit. Try again tomorrow.`;
  }
  if (everyone >= appLimit) {
    return "Scrapbook Kitchen has reached its AI limit for today, shared by everyone using it. Your saved recipes still work. Try reading a new one tomorrow.";
  }
  return "";
}

module.exports = { APP_DAILY_AI_LIMIT, limitSetting, checkAiReads };
