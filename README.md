# Scrapbook Kitchen

**Your recipe scrapbook, from screenshots, cookbooks, and everything in between.**

Save recipes from screenshots, photos, links, or pasted text. AI turns each one into a clean recipe that you review, save, and can find again later.

- **Try it:** [aeb10033-fallproject.onrender.com](https://aeb10033-fallproject.onrender.com) (create a free account; the first visit can take up to a minute while the server wakes up)
- **Product Page, living PRD, and build log:** [building-with-ai-f26.github.io/aeb10033-fallproject](https://building-with-ai-f26.github.io/aeb10033-fallproject/)
- **Security audit:** [SECURITY.md](./SECURITY.md)

![The Scrapbook Kitchen board: saved recipes grouped into chapters, with a photo on each card](./docs/build2recipelist.png)

*Screenshot from Build 2.*

## Who it's for

Home cooks and bakers who save recipes from social media, websites, cookbooks, and family cards, then can't find them again.

## How it works

1. **Add** screenshots or photos, a recipe website link, or pasted text. (Links to social media posts can't be read; use screenshots.)
2. **Review** the AI's draft. Anything it wasn't sure of is on a "Double-check these" list.
3. **Save** it to a chapter, as "want to try," "favorite," or "tried, just OK."
4. **Find** it later by searching titles, ingredients, tags, and your own notes.
5. **Edit** it after cooking and add your notes.

Nutrition per serving is copied from the source when it's shown. Otherwise it may be estimated by AI, labeled as an estimate, and can be off by 20–30%.

## How good is the AI?

I scored it on 10 test recipes against 4 rules. After I rewrote its instructions, the score went from **57 to 73 out of 80**. Handwriting is still its weakest spot, so review every draft before cooking from it. See [evals](./evals/README.md).

## Privacy and limits

- Each account sees only its own recipes and photos. The database enforces this, and I [tested it with a second account](./SECURITY.md#lock-test-second-account).
- What you add is sent to an AI service (through OpenRouter) to be read.
- Visits are recorded with PostHog. What you type is hidden, but recipes on your screen can show in a recording.
- There's no password reset or delete-my-account button yet, and emails aren't confirmed.
- Daily limits per account: 30 AI reads, 50 recipes, 20 chapters, and 150 photos. The whole app shares 100 AI reads a day.

## Built with

| Part | What |
| --- | --- |
| Page | One HTML file with plain JavaScript ([`public/index.html`](./public/index.html)) |
| Server | Node.js 22+, built-in modules only, no npm packages ([`server.js`](./server.js)), on Render |
| Accounts, database, photos | Supabase, with Row Level Security ([`supabase/schema.sql`](./supabase/schema.sql)) |
| AI | Claude Haiku 5.5 through OpenRouter, about $0.002 per recipe |
| Analytics | PostHog |

## Run it yourself

You need Node.js 22+, an [OpenRouter](https://openrouter.ai) API key, and a free [Supabase](https://supabase.com) project.

1. Get the code:
   ```bash
   git clone https://github.com/building-with-ai-f26/aeb10033-fallproject.git
   cd aeb10033-fallproject
   cp .env.example .env
   ```
2. Open `.env` and fill in `OPENROUTER_API_KEY`, `SUPABASE_URL`, and `SUPABASE_PUBLISHABLE_KEY`. Never commit this file.
3. In Supabase, paste [`supabase/schema.sql`](./supabase/schema.sql) into the SQL Editor and run it. In the sign-in settings, allow new users to sign up and turn off "Confirm email."
4. Start it, then open http://localhost:3000:
   ```bash
   node server.js
   ```

Run the tests with `node --test` (nothing to install). They use no AI and no saved data.

## Where things are

| Path | What's there |
| --- | --- |
| [`docs/`](./docs/) | Product Page: PRD, build log, screenshots |
| [`SECURITY.md`](./SECURITY.md) | What's locked, what was checked, known risks |
| [`evals/`](./evals/) | AI quality tests and scores |
| [`tests/`](./tests/) | Automated tests and the two-account lock test |
| [`AGENTS.md`](./AGENTS.md) | Instructions for AI coding agents, including shipping and rollback |
| [`SPONSOR_MEMO.md`](./SPONSOR_MEMO.md) | Course sponsor memo |
| [`Intent.md`](./Intent.md), [`Plan.md`](./Plan.md), [`journal/`](./journal/) | Optional class drafting files |

## About

Built for Software Engineering with AI at NYU Stern, Fall 2026, with Claude Code.
