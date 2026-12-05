# Security Audit: Scrapbook Kitchen

**Build 3 · Beginner lane · audited November 18, 2026**
**Live app:** https://aeb10033-fallproject.onrender.com
**Hosting:** Render (free web service) · **Database, sign-in, photos:** Supabase (free) · **AI:** OpenRouter

## What needs protecting

| What | Why it matters |
|---|---|
| Each person's recipes, chapters, and photos | Personal. Photos can include family handwriting and kitchens. One account must never see another's. |
| The OpenRouter API key | Anyone who can use it spends my money. |
| The Supabase project | Holds every account's data. |

## How the app is locked

- **Email + password accounts.** Anyone can create one (open since Build 5; invite-only before that). The server allows 5 new accounts per hour per internet address and needs a password of at least 8 characters ([`signup-limits.js`](signup-limits.js)).
- **Every request needs a sign-in**, except the page itself (which shows the sign-in card) and `/health` (which only says `{"ok":true}`).
- **Sign-in tokens live in cookies** the page's JavaScript can't read (`HttpOnly`), only sent over https on the live site (`Secure`), and not sent with other sites' forms (`SameSite=Lax`).
- **Row Level Security in the database.** Every row in `recipes`, `chapters`, and `ai_reads` has a `user_id`, and Supabase only returns or changes rows where it matches the signed-in person ([`supabase/schema.sql`](supabase/schema.sql)). The server sends each person's own token with every database call, so this lock applies even if the app's code had a bug.
- **Private photo bucket, one folder per account.** A storage rule only allows `photos/<your user id>/…`.
- **No all-powerful key anywhere.** The app never uses Supabase's secret (`service_role`) key; only the publishable key, which is meant to be public.

## What I checked

| # | Check | How | Result |
|---|---|---|---|
| 1 | Secrets never committed | Searched all git history for OpenRouter keys (`sk-or-v1-…`), Supabase secret keys, old-style Supabase keys, PostHog personal keys (`phx_…`), and `service_role`; checked `.env` was never committed and is git-ignored | ✅ 0 matches. Only the PostHog `phc_` project key appears (public by design). |
| 2 | Keys on the live site | Keys are set as Render environment variables, not in code. On Nov 19 I downloaded the live page and searched it for `sb_secret_`, `service_role`, `sk-or-`, `sk-ant-`, `sk-proj-`, `sk_live_`, `phx_`, and old-style Supabase keys (`eyJhbGci…`); the page loads no scripts from other sites except PostHog | ✅ 0 matches. Only the public PostHog `phc_` key is on the page. |
| 3 | Signed-out requests refused | Called recipes, photos, chapters, and the AI with no sign-in and with a fake sign-in cookie, locally and on the live site | ✅ all 401 "Please sign in." |
| 4 | Public key alone can't reach data | With only the publishable key: read `recipes`, `chapters`, `ai_reads`; add a recipe; list photos | ✅ empty lists; adding refused ("new row violates row-level security") |
| 5 | Nobody can create an account (Build 3 only: sign-up was opened on purpose in Build 5) | Tried to sign up a new account with the publishable key | ✅ refused ("Signups not allowed") |
| 6 | **Second account is locked out** | [Lock test](#lock-test-second-account) below, through the live app and directly against Supabase | ✅ 8 of 8 attempts refused |
| 7 | AI spending | Each account gets 30 AI reads per 24 hours (`DAILY_AI_LIMIT`); the model is fixed by the server; asked OpenRouter for the key's own limit | ✅ the key has a **$10 credit limit** (about $0.09 used), so even a leaked key can't spend more |
| 8 | Links can't reach private addresses (SSRF) | Automated tests in [`tests/safe-fetch.test.js`](tests/safe-fetch.test.js); pasted `http://localhost:3000` as a recipe link in the app | ✅ localhost, `127.0.0.1`, `[::1]`, `169.254.169.254`, hex and number tricks, `file://` all refused; the app said "That link points to a private address, so it can't be read." Real recipe sites still load. |
| 9 | Photo paths can't escape the folder | Photo names must be letters, numbers, `-`, `_`, `.`; tried `/images/..%2F..%2F.env` | ✅ refused |
| 10 | Recipe text can't run code on the page (XSS) | Read every place the page inserts HTML | ✅ recipe and AI text goes through `esc()` before it's shown |
| 11 | Upload sizes | Requests over 40 MB, photo downloads over 10 MB, pages over 5 MB are cut off | ✅ |
| 12 | Logs | Server logs never include emails, passwords, tokens, or recipe text from sign-in | ✅ (recipe titles are logged) |
| 13 | Dependencies (`npm audit`) | The app uses only Node.js built-in modules: no `package.json`, no `node_modules`, no npm packages | ✅ nothing to audit. Keeping Node up to date (`NODE_VERSION=22` on Render) is the only dependency. |
| 14 | Manual database backup | `node scripts/backup-export.js` signs in as me and copies my recipes, chapters, and photos to `data/backups/` (git-ignored). It only reads from Supabase | ✅ Nov 19: 29 recipes, 2 chapters, 57 photos (15 MB). I checked that every photo the recipes use is in the backup and no file is empty. |
| 15 | **Daily save limit per account** (added Nov 30 after Build 3 feedback) | Each account can save 50 recipes, 20 chapters, and 150 photos per 24 hours ([`save-limits.js`](save-limits.js)). Every save adds a row to `daily_saves`, which has no delete rule, so deleting and saving again still counts. Automated tests in [`tests/save-limits.test.js`](tests/save-limits.test.js). Then on Nov 30 I ran a test copy of the app with the limits lowered (1 chapter, 0 recipes, 0 photos) and used the second account: added a chapter, tried a second chapter, tried to save a recipe. Also tried reading and adding `daily_saves` rows with only the public key | ✅ first chapter saved; second chapter refused (429, "You've reached the daily limit of 1 chapters saved in 24 hours. Try again tomorrow."); recipe refused (429, same message for recipes) and nothing was saved. Public key alone: empty list, adding refused by Row Level Security. 6 of 6 automated tests pass. |
| 16 | **Keys and spending rechecked** (Dec 3, before launch) | Searched the text of all git history (59 commits) for the same kinds of keys and for my actual OpenRouter key; searched the live app and the Product Page; asked OpenRouter for the key's limit | ✅ 0 matches for keys; `.env` was never committed. The $10 limit is still set, with $0.17 used. |

## What I found and fixed

| Found | Risk | Fix |
|---|---|---|
| **No sign-in at all** (Build 2 ran only on my laptop) | On a public URL, anyone could read and change every recipe and spend my AI money | Invite-only Supabase sign-in on every route ([PR #13](https://github.com/building-with-ai-f26/aeb10033-fallproject/pull/13)) |
| **Recipes and photos saved as files on the server** | Render's free plan wipes files on every restart, and files can't be locked per account | Moved recipes and chapters into Supabase with Row Level Security ([PR #14](https://github.com/building-with-ai-f26/aeb10033-fallproject/pull/14)) and photos into a private bucket ([PR #15](https://github.com/building-with-ai-f26/aeb10033-fallproject/pull/15)) |
| **A cached photo showed to the second account.** Found by my own lock test: I copied a photo's address, signed in as the second account, and the photo still loaded | The server and Supabase were refusing correctly, but the browser showed its saved copy. On a shared computer, the next person could see my photos | Photos are cached only for the same sign-in (`Vary: Cookie`), and signing out clears the browser's saved photos (`Clear-Site-Data`). Retested in a private window and after switching accounts: refused ([PR #15](https://github.com/building-with-ai-f26/aeb10033-fallproject/pull/15)) |
| **Reading a link could reach private addresses (SSRF)** | Pasting `http://169.254.169.254/…` or `http://localhost/…` would make the server read its own private network | [`safe-fetch.js`](safe-fetch.js) looks up each link's address and refuses private ones, checking again at every redirect. Used for reading pages and downloading cover photos |
| **A request could choose the AI model** | Someone signed in could ask for the most expensive model on my key | The server always uses the model set in `.env` |
| **No protective headers** | Another site could show the app inside a frame and trick clicks | Added `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` |
| **The OpenRouter key would have been usable by anyone** | Before sign-in, a public URL meant anyone could run AI reads | Sign-in plus the per-account daily limit |
| **The AI limit was only per account** | Someone with many accounts could use 30 reads on each | An app-wide limit of 100 AI reads per 24 hours ([`ai-limits.js`](ai-limits.js)). A database function returns only the total count, never whose reads they were. Automated tests in [`tests/ai-limits.test.js`](tests/ai-limits.test.js) |
| **No limit on saving** (from Build 3 feedback) | A leaked password or a runaway script could fill the database and photo storage | A daily limit per account on recipes, chapters, and photos, refused before anything is saved (check 15) |

## What is left (known risks I'm accepting for now)

- **Sign-in attempts are only limited by Supabase's built-in rate limits.** There's no lockout after many wrong passwords. All sign-ins reach Supabase from my server's address, so those limits are probably shared by everyone using the app: a busy moment, or someone misusing the form, could make others wait.
- **Emails aren't confirmed.** Someone can sign up with a fake email, or with an email that isn't theirs. Supabase's built-in email only reaches my own project team, so confirming would need a paid or outside email service.
- **No password reset and no delete-my-account button.** I can do both by hand in Supabase.
- **The sign-up limit can be passed.** It lives in memory, so it resets when Render restarts, and someone could use many networks or call Supabase directly if they learned the publishable key. The app-wide AI limit (100 a day by default) still holds down spending through the app.
- **Limits can be raised for busy days.** `APP_DAILY_AI_LIMIT` and `SIGNUPS_PER_HOUR` are Render settings, so a higher Demo Day limit stays until I remove it. Settings that aren't positive whole numbers fall back to the defaults. The $10 key limit caps spending no matter what.
- **Sign-up says when an email already has an account.** That helps people who forgot, but lets someone check whether an email is registered.
- **Storage is shared.** Supabase's free 1 GB covers every account, so many accounts could fill it despite the daily save limits.
- **Session recordings can show recipes.** PostHog hides what people type and their email, but recipes on screen can appear. The sign-in card says so.
- **No CSRF token.** The app relies on `SameSite=Lax` cookies and JSON request bodies, which stop other websites' forms from making changes. Good enough for this app; a token would be stronger.
- **No Content-Security-Policy.** The page uses inline scripts and PostHog's loader, so a strict policy needs more work.
- **SSRF check has a small timing gap (DNS rebinding).** The address is checked, then fetched; a hostile website could change its address between the two. Hard to pull off, and the server holds no private services besides itself.
- **The AI limits can be passed slightly by requests sent at the same moment**, because the server counts first and records second. Someone could also use up the app-wide limit on purpose, so nobody could read new recipes until it frees up. The OpenRouter key's $10 credit limit caps spending either way.
- **Backups are manual.** Supabase's free plan has no automatic backups or point-in-time restore. I run `node scripts/backup-export.js` before risky changes; nothing runs it on a schedule yet.
- **The save limit counts saves, not size.** 150 photos a day could still use a lot of storage. Photos are resized to JPEG in the browser first, uploads are capped at 40 MB per request, and Supabase's free plan caps storage at 1 GB either way. A save that fails partway still counts against the limit.
- **Free-plan pauses.** Render sleeps after ~15 minutes idle (the first visit takes 30–60 seconds), and Supabase pauses a free project after about a week with no activity.
- **Error messages can include Supabase's error text** (for example "Database error (400): …"). They don't contain keys or other people's data.
- **Editing the same recipe in two tabs at the same moment**: the last save wins.

## Lock test (second account)

**Setup:** two real accounts. A is mine (24+ recipes with photos). B is a second, invited test account with no recipes.

**How to run:** `node tests/lock-check.js` ([script](tests/lock-check.js)). It signs in as A to pick one recipe and one photo, then signs in as B and tries to read, change, and open them, through the live app and directly against Supabase with B's own sign-in. It changes nothing while the locks hold.

**Results (November 18, 2026):**

**8 of 8 attempts refused. The lock holds.**

| Account B tries to… | Through | Result |
|---|---|---|
| See A's recipe in its recipe list | Live app | ✅ Refused: B sees 0 recipes |
| Change A's recipe | Live app | ✅ Refused: 404 Not found |
| Open A's photo | Live app | ✅ Refused: 404 Not found |
| Read A's recipe | Supabase directly | ✅ Refused: 0 rows |
| Change A's recipe | Supabase directly | ✅ Refused: 0 rows changed |
| Add a recipe into A's account | Supabase directly | ✅ Refused: 403 |
| Open A's photo | Supabase Storage directly | ✅ Refused: 400 |
| List A's photo folder | Supabase Storage directly | ✅ Refused: 0 files |

The direct Supabase attempts skip my app entirely, so they show the database's own lock rules hold even if my server code had a bug.

**Run again after opening sign-up (December 3, 2026):** this time B was an account created through the live app's own "Create an account" form, not one I invited. The lock test passed again: every attempt was refused.

**Earlier manual checks (November 18, 2026):**
- Signed in as B in the browser: the board shows **0 recipes**.
- Opened one of A's photo addresses while signed in as B: `{"error":"Not found"}`. (The first try showed a cached copy; fixed as described above.)

![Lock test: account B refused](docs/build3-lock-test.png)
