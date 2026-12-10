# Sponsor Memo: Scrapbook Kitchen

**Product:** Scrapbook Kitchen, a personal recipe saver ([live app](https://aeb10033-fallproject.onrender.com))  
**Builder:** Arden Bochner  
**Date:** December 2026

## My call: Continue, as a personal tool

I'm going to keep Scrapbook Kitchen running because I use it myself. It does the job I built it for: I screenshot a recipe from social media, a website, or a cookbook, and the AI turns it into a clean recipe I can find later. I'm not asking to grow it into a business. I want to keep it working for me and a few family members, and keep improving it when something bugs me.

**The honest evidence:**
- **Outside use is small.** From Dec 7 to now, PostHog shows 12 visitors, 14 sessions, about 3.5 minutes per session, and a 71% bounce rate. Most Demo Day visitors looked and left. Before that, a family member signed up and saved a recipe on their phone without my help, and my sister, who cooks every day, checked the AI's drafts and approved them.
- **My pod won best pod at Demo Day.** I think that was the skit more than my product, so I'm not counting it as proof that people want the app.
- **The AI is good enough on the model I already use.** On my 10-case evals, Claude Haiku 5.5 went from 57/80 to 73/80 after I improved the instructions.

## What I realistically need

Not "more AI." The model already reads screenshots well. What's left is ordinary work:
1. **Handwritten cards.** This is my weakest case (4/8): the AI still keeps a crossed-out step and misreads old handwriting. The fix is clearer instructions plus a few more handwritten test cases. If it still fails, the app should say "please check this one" instead of guessing.
2. **Small fixes from my own cooking.** Nutrition gets skipped when servings aren't listed, and a few warnings are noise.
3. **Keeping it awake.** The free hosting sleeps after 15 minutes, so the first visit is slow. Free Supabase pauses a project after a week without use. Using it every week takes care of that.

## Costs

**Fixed costs (paid however many people use it):**

| Item | Cost | Notes |
| :--- | :--- | :--- |
| Hosting (Render free plan) | $0 | Slow first load. $7/month removes that if it starts to bother me. |
| Database and photos (Supabase free plan) | $0 | 500 MB database, 1 GB photos: years of my recipes. |
| Claude Pro (coding agent) | ~$22/month | Only in months I build. I'd likely keep it anyway. |
| Domain | $0 | Not needed. The onrender.com address is fine for personal use. |

**Variable cost:** about **$0.002 per recipe read** on Claude Haiku 5.5, the model my evals passed. Searching, browsing, and editing cost nothing. Saving 30 recipes a month costs about **$0.06**. Even 100 people doing that would cost about $6 a month. My OpenRouter key has a $10 limit, and each account can only run so many AI reads a day, so a mistake can't run up a bill.

**What it cost to build (6 weeks):** about $26.75 (mostly my share of the Claude plan, under $1 of AI reads) and about 16 hours.

## Expertise and introductions

- **Expertise:** a home cook to keep testing. My sister already does this. A dietitian would only matter if the nutrition numbers were shown to other people as advice. For my own use they're labeled as estimates.
- **Introductions:** none needed for personal use. If I ever wanted to grow it, I'd want to talk to a cookbook author or recipe creator about what they'd accept. People saving their recipes is a copyright question I'd need to understand first.

## Next 30 days

1. Add 3 handwritten cards to the evals, fix the crossed-out-line problem, and rerun the evals (under $0.05).
2. Use it for every new recipe I save this month and log what annoys me.
3. Turn off sign-up for new strangers, or keep the hourly and daily limits, since it's now a personal tool.
