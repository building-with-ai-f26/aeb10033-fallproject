// Daily AI limits: one per account, and one for the whole app. Without the app-wide limit,
// someone could get around the account limit by making many accounts.
// Both count reads from the last 24 hours in the ai_reads table (see supabase/schema.sql).

const APP_DAILY_AI_LIMIT = 100;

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

module.exports = { APP_DAILY_AI_LIMIT, checkAiReads };
