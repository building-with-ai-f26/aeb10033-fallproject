// Rules for creating an account: what counts as a valid email and password, and how many new
// accounts one internet address can make per hour. People on the same Wi-Fi often share an address.
// The counts live in memory, so they reset whenever the server restarts.

const SIGNUPS_PER_HOUR = 5; // the default; Render's SIGNUPS_PER_HOUR setting can change it
const HOUR = 60 * 60 * 1000;
const MAX_ADDRESSES = 5000; // so the list can't grow forever

// Returns "" if fine, or a message saying what to fix.
function checkSignup(email, password) {
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Enter a full email address, like name@example.com.";
  if (password.length < 8) return "Use a password with at least 8 characters.";
  if (Buffer.byteLength(password) > 72) return "That password is too long. Use 72 characters or fewer."; // Supabase's limit
  return "";
}

// take(address) reserves one new account and returns true, or returns false if the address is at
// the limit. giveBack(address) undoes one take, for a sign-up that didn't create an account.
function makeSignupLimiter({ max = SIGNUPS_PER_HOUR, now = Date.now } = {}) {
  const times = new Map(); // address -> when each account was made
  const recent = (address) => (times.get(address) || []).filter((t) => t > now() - HOUR);
  return {
    take(address) {
      const list = recent(address);
      if (list.length >= max) return false;
      times.delete(address); // re-adding moves it to the end, so the oldest addresses are dropped first
      times.set(address, [...list, now()]);
      if (times.size > MAX_ADDRESSES) times.delete(times.keys().next().value);
      return true;
    },
    giveBack(address) {
      const list = recent(address).slice(0, -1);
      if (list.length) times.set(address, list);
      else times.delete(address);
    },
  };
}

module.exports = { SIGNUPS_PER_HOUR, checkSignup, makeSignupLimiter };
