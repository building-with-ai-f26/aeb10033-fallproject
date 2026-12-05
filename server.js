// Scrapbook Kitchen: Build 1 prototype server.
// Run: node server.js   then open http://localhost:3000
// Uses only built-in Node.js modules (Node 22+). No npm install needed.

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { searchRecipe } = require("./search.js");
const { shortTime } = require("./recipe-time.js");
const { safeFetch, BlockedLinkError } = require("./safe-fetch.js");
const { NUTRITION_RULE, NUTRITION_SCHEMA, cleanNutrition } = require("./nutrition.js");
const { SAVE_LIMITS, checkSaves } = require("./save-limits.js");
const { SIGNUPS_PER_HOUR, checkSignup, makeSignupLimiter } = require("./signup-limits.js");
const { APP_DAILY_AI_LIMIT, limitSetting, checkAiReads } = require("./ai-limits.js");

// ---- Settings (secrets come from .env, never from this file) ----
try {
  process.loadEnvFile(path.join(__dirname, ".env"));
} catch {
  // No .env file: the check below explains what to do.
}
const API_KEY = process.env.OPENROUTER_API_KEY;
const MODEL = process.env.OPENROUTER_MODEL || "anthropic/claude-haiku-5.5";
const PORT = Number(process.env.PORT) || 3000;
// Locally only this computer can open the app (127.0.0.1). Render sets HOST=0.0.0.0 so the internet can reach it.
const HOST = process.env.HOST || "127.0.0.1";
// Supabase holds accounts (and soon recipes and photos). The publishable key is meant to be public;
// what protects data is each person's sign-in token plus the lock rules in supabase/schema.sql.
// The dashboard sometimes shows the URL ending in /rest/v1/; only the https://<project>.supabase.co part is needed.
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || "";
// Most AI recipe reads one account can do in 24 hours, so a leaked password can't run up the bill.
const DAILY_AI_LIMIT = Number(process.env.DAILY_AI_LIMIT) || 30;
// Limits shared by everyone. Raise them in Render's Environment tab for busy days like Demo Day,
// then remove them to go back to the defaults (100 AI reads a day, 5 new accounts per hour per network).
const APP_AI_LIMIT = limitSetting(process.env.APP_DAILY_AI_LIMIT, APP_DAILY_AI_LIMIT);
const SIGNUP_LIMIT = limitSetting(process.env.SIGNUPS_PER_HOUR, SIGNUPS_PER_HOUR);
const MAX_UPLOAD_BYTES = 40 * 1024 * 1024; // 40 MB, plenty for ~10 resized screenshots
// Optional analytics. The PostHog project key (phc_...) is public, but it lives in .env so it's set in one place.
const POSTHOG_KEY = process.env.POSTHOG_KEY || "";
const POSTHOG_HOST = process.env.POSTHOG_HOST || "https://us.i.posthog.com";

if (!API_KEY || API_KEY.includes("replace-with-your-key")) {
  console.error("Missing OPENROUTER_API_KEY. Copy .env.example to .env and add your OpenRouter key.");
  process.exit(1);
}
if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY. Add them to .env (see .env.example).");
  process.exit(1);
}

// ---- Storage: recipes, chapters, and photos all live in Supabase
// (see the Database and Photos sections below). Nothing is saved on this computer or on Render.

// ---- Cookbook chapters: every recipe lives in exactly one ----
// Built-in chapters are listed here. Chapters you add in the app are saved in the Supabase "chapters" table.
// The AI and the page both use the combined list.
const BUILT_IN_CHAPTERS = [
  { name: "Breakfast", emoji: "🥞", hint: "breakfast and brunch foods, like pancakes, eggs, muffins, and donuts" },
  { name: "Dinners", emoji: "🍝", hint: "main dishes for lunch or dinner" },
  { name: "Sides", emoji: "🥗", hint: "side dishes, like vegetables, potatoes, and stuffing" },
  { name: "Breads", emoji: "🍞", hint: "breads, rolls, and biscuits" },
  { name: "Desserts", emoji: "🍰", hint: "sweets, like cookies, cakes, pies, and tarts" },
  { name: "Snacks", emoji: "🥨", hint: "snacks and appetizers" },
  { name: "Drinks", emoji: "🥤", hint: "drinks and smoothies" },
];
const STATUSES = ["want_to_try", "favorite", "tried_ok"]; // tried_ok = "Tried, just OK"

// ---- The AI step: screenshots/text in, structured recipe out ----
// Built fresh for each recipe, so chapters you add are included.
function buildPrompt(chapters) {
  return `You turn photos and screenshots of recipes into a clean, structured recipe. People cook from what you write, so a wrong amount or an invented step is worse than a blank.

The user may send several screenshots of ONE recipe, in order. They often overlap: the same lines can appear at the bottom of one screenshot and the top of the next. Merge them into one recipe and include each ingredient and step only once.

Sources include social media captions, recipe websites, cookbook pages, newspaper clippings, and handwritten recipe cards.

Copying the recipe:
- Ignore everything that is not part of the recipe: ads, phone status bars, app buttons, comments, ratings, hashtags, and calls to action (like "comment for the link").
- Copy quantities and wording faithfully. Do not invent ingredients, amounts, or steps that are not shown. Use an empty string for any field that is not shown (except total_time, below).
- Crossed-out or scribbled-over text was deleted by the writer: leave it out completely (not as an ingredient, not as a step). Margin or sideways notes belong with the line they point to; fold them into that ingredient or step instead of making them a separate step.
- Text cut off by the edge of a photo or page: copy only the words you can see and write [...] where words are missing. Never finish a cut-off sentence or number, even if the ending seems obvious (a cut-off "Preheat the oven to 2" stays "Preheat the oven to 2[...]").
- If the steps use an ingredient that isn't in the ingredient list (like "a little veg oil"), add it to the list in the steps' wording and note it in "uncertain".
- Emoji used in place of words: write the words they stand for (🦐 shrimp, 🍋 lemon, 🏆 cup). Never leave emoji in ingredients or steps.
- Write inch marks as "in" (like "1.5 x 1.5 in"), not with a quote mark. Write temperatures with a degree sign ("180oC" becomes "180°C").
- Write @mentions as plain words: "1 cup @somebrand flour" becomes "1 cup flour (somebrand)".

Structure:
- Keep ingredient sections (like "Sauce" or "Topping") as separate groups. If the parts have no headings but the steps make them clear (a crust and a topping), name the groups for what they make, like "Crust" and "Topping"; never use a word like "Then" as a group name. Use an empty group name if the recipe has only one part. If a sub-recipe is written as a paragraph, make it its own ingredient group and add its method as steps.
- Write steps in order without numbers. If a step continues across screenshots or pages, join it into one step. Storage, make-ahead, and serving suggestions that aren't cooking actions go in notes, not steps.
- total_time: the total time as shown. If it is not shown, estimate it from the steps (including baking, chilling, and rising) and write it like "about 40 min (estimated)".
- notes: tips from the source that are not steps (substitutions, storage, make-ahead). Not a description or summary of the dish. Use "" if none.

Being honest about doubt ("uncertain" is a short checklist the user reads before saving):
- If you can't read a word or number for sure (especially handwriting), give your best reading AND add a note, like "Ingredient 3: '1/3 cup' or '1/2 cup' sugar?". A best reading without a note is a silent guess, and silent guesses are not allowed.
- Also list: anything cut off or hidden, crossed-out lines you left out (in a few words), and ingredients you added from the steps.
- Do NOT list: things you copied as written (spellings, brand names, "Fan" ovens), merging screenshots, fields that aren't shown, an estimated total_time, or how you grouped the ingredients.
- If the images do not contain a recipe, set is_recipe to false and explain why in "uncertain".

Details:
- source_name: the creator, account, website, cookbook, or person actually named as the source (for a website, its name or domain). A chapter name, page header, or page footer is not a source. If no source is named, use "".
- source_url: a complete link to the specific recipe page (starting with http) only if one is fully visible. A bare domain is not a link. Otherwise "".
- tags: 4 to 8 short lowercase tags for search: the meal type (breakfast, lunch, dinner, dessert, snack, side, drink, baking), "meal" for any main dish, the main ingredients or flavors (like chicken or chocolate), and the cuisine if obvious. Add "quick" ONLY if total_time (shown or your estimate) is 30 minutes or less; for 40 minutes, 1 hour, or more, never tag "quick".
- chapter: the ONE cookbook chapter this recipe belongs in most. If the source names its own category (like "Course: Snacks"), use the closest chapter to that. Choose from:
${chapters.map((c) => `  - ${c.name}${c.hint ? `: ${c.hint}` : ""}`).join("\n")}
${NUTRITION_RULE}`;
}

function recipeSchema(chapterList) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["is_recipe", "title", "source_name", "source_url", "servings", "total_time",
      "ingredient_groups", "steps", "tags", "chapter", "notes", "nutrition", "uncertain"],
    properties: {
      is_recipe: { type: "boolean" },
      title: { type: "string" },
      source_name: { type: "string" },
      source_url: { type: "string" },
      servings: { type: "string" },
      total_time: { type: "string" },
      ingredient_groups: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "items"],
          properties: { name: { type: "string" }, items: { type: "array", items: { type: "string" } } },
        },
      },
      steps: { type: "array", items: { type: "string" } },
      tags: { type: "array", items: { type: "string" } },
      chapter: { type: "string", enum: chapterList },
      notes: { type: "string" },
      nutrition: NUTRITION_SCHEMA,
      uncertain: { type: "array", items: { type: "string" } },
    },
  };
}

// ---- Reading a recipe from a website link ----
// An error whose message is safe and useful to show the user (sent as a 400, not a 500).
class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Social media pages need a login and usually keep the recipe in the video.
const SOCIAL_SITES = /(^|\.)(instagram\.com|tiktok\.com|facebook\.com|fb\.watch|youtube\.com|youtu\.be|pinterest\.com|x\.com|twitter\.com|threads\.net)$/i;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;

async function fetchPage(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    throw new UserError("That doesn't look like a link. It should start with https://");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UserError("Only website links (starting with https://) can be read.");
  }
  if (SOCIAL_SITES.test(url.hostname)) {
    throw new UserError("Social media links can't be read yet (they need a login, and the recipe is often in the video). Take screenshots of the post instead.");
  }

  let res;
  try {
    // safeFetch refuses links to private addresses (see safe-fetch.js)
    res = await safeFetch(url, {
      headers: {
        // Some recipe sites turn away requests that don't look like a normal browser.
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
        Accept: "text/html",
      },
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    if (err instanceof BlockedLinkError) throw new UserError(err.message);
    if (err.name === "TimeoutError") throw new UserError("That website took too long to respond. Try again, or use screenshots.");
    throw new UserError("Couldn't reach that website. Check the link, or use screenshots.");
  }
  if (res.status === 404) {
    throw new UserError("That page wasn't found. Check that the link is complete.");
  }
  if (!res.ok) {
    throw new UserError(`This website blocks apps from reading its pages (error ${res.status}). Copy the recipe text from the page, paste it in the text box (keep the link too, so it's saved as the source), and try again.`);
  }
  if (!(res.headers.get("content-type") || "").includes("text/html")) {
    throw new UserError("That link isn't a web page. Paste the link to the recipe's page.");
  }

  // Read the page, but stop at 5 MB so a huge page can't overload the app.
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_PAGE_BYTES) break;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// Most recipe sites include a hidden, machine-readable copy of the recipe (schema.org "Recipe")
// for search engines. If it's there, it's cleaner than the page text: no ads, no life story.
function findStructuredRecipe(html) {
  const blocks = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const [, raw] of blocks) {
    let data;
    try {
      data = JSON.parse(raw.trim());
    } catch {
      continue; // some sites have broken blocks; skip them
    }
    const recipe = findRecipeObject(data);
    if (recipe) return recipe;
  }
  return null;
}

function findRecipeObject(node) {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findRecipeObject(item);
      if (found) return found;
    }
    return null;
  }
  if (node && typeof node === "object") {
    const types = [].concat(node["@type"]);
    if (types.includes("Recipe")) return node;
    if (node["@graph"]) return findRecipeObject(node["@graph"]);
  }
  return null;
}

// Fallback when a page has no structured recipe: its visible text, without code and menus.
function pageText(html) {
  return html
    .replace(/<(script|style|noscript|svg|nav|footer|aside|iframe|form)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
    .slice(0, 40000); // about 10,000 tokens, roughly $0.001
}

// Returns the text to send to the AI, plus the web address of the recipe's photo (if the page has one).
async function readRecipeLink(link) {
  const html = await fetchPage(link);
  const site = new URL(link).hostname.replace(/^www\./, "");
  const structured = findStructuredRecipe(html);
  const photoUrl = findPhotoUrl(html, structured, link);
  if (structured) {
    console.log(`[link] ${site}: found the recipe's structured data${photoUrl ? " and a photo" : ""}`);
    const keep = ["name", "author", "description", "recipeYield", "prepTime", "cookTime", "totalTime",
      "recipeIngredient", "recipeInstructions", "recipeCategory", "recipeCuisine", "keywords", "nutrition"];
    const trimmed = Object.fromEntries(keep.filter((k) => structured[k] !== undefined).map((k) => [k, structured[k]]));
    return {
      text: `Recipe from the website ${site} (structured recipe data from the page; times may be written like PT1H30M, which means 1 hr 30 min):\n\n${JSON.stringify(trimmed, null, 1)}`,
      photoUrl,
    };
  }
  console.log(`[link] ${site}: no structured data, using the page text${photoUrl ? " (found a photo)" : ""}`);
  return {
    text: `Text of a recipe web page from ${site} (ignore menus, ads, comments, and the story before the recipe):\n\n${pageText(html)}`,
    photoUrl,
  };
}

// ---- Cover photos from recipe websites ----
// The recipe's own photo is usually in its structured data ("image"). If not, most pages
// name a preview photo for social media sharing: <meta property="og:image" content="...">.
function findPhotoUrl(html, structured, pageLink) {
  let candidate = firstImageUrl(structured?.image);
  if (!candidate) {
    for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
      if (/(property|name)=["'](og:image|og:image:url|twitter:image)["']/i.test(tag)) {
        candidate = (tag.match(/content=["']([^"']+)["']/i)?.[1] || "").replace(/&amp;/g, "&");
        if (candidate) break;
      }
    }
  }
  if (!candidate) return "";
  try {
    const url = new URL(candidate, pageLink); // some pages use a path like /photo.jpg
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

// "image" can be a link, a list of links, or an object (or list of objects) with a "url".
function firstImageUrl(image) {
  if (!image) return "";
  if (typeof image === "string") return image;
  if (Array.isArray(image)) return firstImageUrl(image[0]);
  return typeof image.url === "string" ? image.url : "";
}

const PHOTO_TYPES = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "image/avif": ".avif" };
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

// Download a recipe photo into your photo folder and return its file name, or "" if that didn't work.
// A missing photo never stops a recipe from saving; the card just keeps its emoji cover.
async function downloadPhoto(user, photoUrl, recipeId) {
  try {
    const url = new URL(photoUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    const res = await safeFetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36" },
      signal: AbortSignal.timeout(15000),
    });
    const type = (res.headers.get("content-type") || "").split(";")[0].trim();
    const ext = PHOTO_TYPES[type];
    if (!res.ok || !ext) {
      console.log(`[photo] skipped ${url.hostname} (status ${res.status}, type ${res.headers.get("content-type")})`);
      return "";
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_PHOTO_BYTES) {
        console.log(`[photo] skipped ${url.hostname} (larger than 10 MB)`);
        return "";
      }
      chunks.push(chunk);
    }
    const name = coverFileName(recipeId, ext);
    await savePhoto(user, name, Buffer.concat(chunks), type);
    console.log(`[photo] saved ${name} (${Math.round(size / 1024)} KB)`);
    return name;
  } catch (err) {
    console.log(`[photo] couldn't download the photo: ${err.message}`);
    return "";
  }
}

// Turns a pasted link and/or pasted text into the text the AI reads.
// Used by /api/extract and by the evals (evals/run.js), so both read recipes the same way.
async function buildExtractText({ link = "", text = "", hasImages = false }) {
  const parts = [];
  let photoUrl = "";
  if (link) {
    try {
      const page = await readRecipeLink(link);
      parts.push(page.text);
      photoUrl = page.photoUrl;
    } catch (err) {
      // If the site blocks us but you also gave screenshots or text, use those and keep the link as the source.
      if (!(err instanceof UserError) || (!text && !hasImages)) throw err;
      console.log(`[link] couldn't read the page, using your text/screenshots instead: ${err.message}`);
    }
  }
  if (text) parts.push(`Recipe text pasted by the user:\n\n${text}`);
  return { text: parts.join("\n\n---\n\n"), photoUrl };
}

// One AI call through OpenRouter that must reply with JSON in the given shape.
// Returns { data, usage }. If the reply has no JSON or broken JSON, it throws the friendly
// message and keeps the reply on err.raw for the evals (never sent to the page or logged).
async function callAI({ model, system, content, name, schema, maxTokens, label, failMessage }) {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature: 0,
      messages: [
        { role: "system", content: system },
        { role: "user", content },
      ],
      response_format: { type: "json_schema", json_schema: { name, strict: true, schema } },
      usage: { include: true }, // ask OpenRouter to report the cost of this call
    }),
  });

  const body = await res.json();
  if (!res.ok) throw new Error(`OpenRouter error ${res.status}: ${body.error?.message || JSON.stringify(body)}`);

  const raw = body.choices?.[0]?.message?.content || "";
  const finish = body.choices?.[0]?.finish_reason;
  const fail = (why) => {
    console.log(`[${label}] ${why} (finish: ${finish}, ${raw.length} characters)`); // not the text itself: logs stay free of recipe content
    const err = new Error(failMessage);
    err.raw = { finish_reason: finish, text: raw.slice(0, 4000) };
    return err;
  };
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1) throw fail("no JSON in the AI reply");
  let data;
  try {
    data = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw fail("the AI reply wasn't valid JSON");
  }

  const usage = {
    model: body.model || model,
    input_tokens: body.usage?.prompt_tokens,
    output_tokens: body.usage?.completion_tokens,
    cost_usd: body.usage?.cost,
  };
  return { data, usage };
}

async function extractRecipe({ images, text, model, chapters }) {
  const content = [];
  if (text.trim()) content.push({ type: "text", text });
  if (images.length) content.push({ type: "text", text: `Extract the recipe from these ${images.length} screenshot(s), in order.` });
  for (const url of images) content.push({ type: "image_url", image_url: { url } });

  const { data: recipe, usage } = await callAI({
    model, system: buildPrompt(chapters), content, name: "recipe",
    // Room for the AI's hidden working (it counts toward max_tokens) plus the recipe itself.
    // Hard inputs like emoji recipes ran out at 4000 ("finish: length").
    schema: recipeSchema(chapters.map((c) => c.name)), maxTokens: 8000, label: "extract",
    failMessage: "The AI did not return a recipe. Try again or use clearer screenshots.",
  });
  console.log(`[extract] ${images.length} image(s) | ${usage.input_tokens} in / ${usage.output_tokens} out tokens | $${usage.cost_usd ?? "?"} | ${usage.model}`);
  return { recipe, usage };
}

// Nutrition for a recipe that's already saved (used by scripts/add-nutrition.js).
// Reads only the recipe's text, not its photos. Returns { nutrition (cleaned, or null), usage }.
async function estimateNutrition(recipe, model = MODEL) {
  const text = [
    `Title: ${recipe.title}`,
    `Servings: ${recipe.servings || "(not shown)"}`,
    "Ingredients:",
    ...(recipe.ingredient_groups || []).flatMap((g) => [g.name ? `${g.name}:` : "", ...g.items.map((i) => `- ${i}`)]).filter(Boolean),
    "Steps:",
    ...(recipe.steps || []).map((step, i) => `${i + 1}. ${step}`),
    recipe.notes ? `Notes from the source: ${recipe.notes}` : "",
  ].filter(Boolean).join("\n");
  const { data, usage } = await callAI({
    model,
    system: `You work out nutrition for a saved recipe. Reply with nutrition only.\n${NUTRITION_RULE}`,
    content: [{ type: "text", text }],
    // The AI works out the math before it answers, and that counts toward max_tokens:
    // 300 ran out before any answer ("finish: length, 0 characters"), so give it room.
    name: "nutrition", schema: NUTRITION_SCHEMA, maxTokens: 2000, label: "nutrition",
    failMessage: "The AI didn't return a nutrition estimate.",
  });
  return { nutrition: cleanNutrition(data), usage };
}

// Keep only the fields we expect, so edited recipes are always saved in the same shape.
// chapterNames = this person's chapters; anything else becomes "" (Unsorted).
function cleanRecipe(r, chapterNames) {
  const str = (v) => (typeof v === "string" ? v.trim() : "");
  const list = (v) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
  return {
    title: str(r.title),
    source_name: str(r.source_name),
    source_url: str(r.source_url),
    servings: str(r.servings),
    total_time: str(r.total_time),
    ingredient_groups: (Array.isArray(r.ingredient_groups) ? r.ingredient_groups : [])
      .map((g) => ({ name: str(g?.name), items: list(g?.items) }))
      .filter((g) => g.items.length),
    steps: list(r.steps),
    tags: list(r.tags).map((t) => t.toLowerCase()),
    chapter: chapterNames.includes(r.chapter) ? r.chapter : "", // "" shows as Unsorted
    notes: str(r.notes),
    my_notes: str(r.my_notes), // your own notes after cooking it, like what you changed
    nutrition: cleanNutrition(r.nutrition), // per serving, or null; see nutrition.js
  };
}

// The parts of a saved recipe you can change with "Edit recipe". Photos, cover, status, and
// chapter have their own controls, so an edit never touches them.
const EDITABLE = ["title", "source_name", "source_url", "servings", "total_time",
  "ingredient_groups", "steps", "tags", "notes", "my_notes", "nutrition"];

// ---- Small HTTP helpers ----
function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

async function readJson(req, maxBytes = MAX_UPLOAD_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Upload too large. Try fewer screenshots.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

const JPEG_PREFIX = "data:image/jpeg;base64,";
function isJpegDataUrl(v) {
  return typeof v === "string" && v.startsWith(JPEG_PREFIX);
}

// ---- A recipe's photos ----
// "images" are its screenshots. "cover" is the picture on its board card: a separate cover photo
// (from the website or uploaded), or one of its screenshots. If cover is "", the card uses the
// first screenshot. no_cover: true means show the colorful emoji card instead.
async function saveJpeg(user, dataUrl, name) {
  return savePhoto(user, name, Buffer.from(dataUrl.slice(JPEG_PREFIX.length), "base64"), "image/jpeg");
}

// A new name each time, so the browser doesn't keep showing an old cover it remembered.
function coverFileName(recipeId, ext) {
  return `${recipeId}-cover-${Date.now().toString(36)}${ext}`;
}

// Delete the recipe's separate cover photo file (never one of its screenshots).
async function deleteCoverFile(user, recipe) {
  if (recipe.cover && !recipe.images.includes(recipe.cover)) await deletePhoto(user, recipe.cover);
}

// ---- Routes ----
// ---- Supabase: plain fetch calls to its web API (no npm package needed) ----
// token = the signed-in person's access token. Supabase checks it and applies the lock rules.
async function supabase(apiPath, { method = "GET", token, body, headers = {} } = {}) {
  const res = await fetch(SUPABASE_URL + apiPath, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { ok: res.ok, status: res.status, data };
}

// ---- Sign-in: tokens live in cookies the page's JavaScript can't read (HttpOnly) ----
// sk_access proves who you are for about an hour; sk_refresh gets a new one for up to 30 days.
const REFRESH_SECONDS = 60 * 60 * 24 * 30;

function readCookies(req) {
  const cookies = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) cookies[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return cookies;
}

// Secure = only sent over https. Render serves https; your Mac (http://localhost) doesn't.
function cookie(req, name, value, maxAge) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

function setSessionCookies(req, res, session) {
  res.setHeader("Set-Cookie", [
    cookie(req, "sk_access", session.access_token, session.expires_in || 3600),
    cookie(req, "sk_refresh", session.refresh_token, REFRESH_SECONDS),
  ]);
}

function clearSessionCookies(req, res) {
  res.setHeader("Set-Cookie", [cookie(req, "sk_access", "", 0), cookie(req, "sk_refresh", "", 0)]);
}

// Sign-in and sign-up are open to strangers, so their requests are kept small.
const SIGN_IN_BYTES = 10 * 1024;
const signupLimiter = makeSignupLimiter({ max: SIGNUP_LIMIT });

// The visitor's internet address. On Render, Cloudflare sets this header itself, so visitors can't fake it.
function visitorAddress(req) {
  return req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "unknown";
}

// Create an account, then sign in right away (no confirmation email).
async function signUp(req, res) {
  const body = await readJson(req, SIGN_IN_BYTES);
  const email = String(body.email || "").trim();
  const password = String(body.password || "");
  const problem = checkSignup(email, password);
  if (problem) return sendJson(res, 400, { error: problem });

  const address = visitorAddress(req);
  if (!signupLimiter.take(address)) {
    return sendJson(res, 429, { error: "Too many new accounts from this network. Try again in an hour." });
  }
  let created = false;
  try {
    const r = await supabase("/auth/v1/signup", { method: "POST", body: { email, password } });
    created = r.ok;
    if (!r.ok) {
      const code = r.data?.error_code || "";
      console.log(`[sign-up] refused (${r.status} ${code})`); // never log the email or password
      // Supabase's built-in email is nearly used up: "Confirm email" is probably on (it should be off).
      if (code === "over_email_send_rate_limit") return sendJson(res, 503, { error: "New accounts aren't ready yet. Please try again later." });
      if (r.status === 429) return sendJson(res, 429, { error: "Lots of people are signing up right now. Wait a few minutes and try again." });
      if (code === "user_already_exists" || code === "email_exists") return sendJson(res, 409, { error: "That email already has an account. Sign in instead." });
      if (code === "signup_disabled") return sendJson(res, 403, { error: "New accounts are turned off right now." });
      if (code === "weak_password") return sendJson(res, 400, { error: "That password is too easy to guess. Try a longer one." });
      return sendJson(res, 400, { error: "Couldn't create that account. Check the email and try again." });
    }
    // If "Confirm email" is on in Supabase, there's no session yet, so there's nothing to sign in with.
    if (!r.data?.access_token) {
      console.log("[sign-up] no session came back: turn off Confirm email in Supabase");
      return sendJson(res, 503, { error: "New accounts aren't ready yet. Please try again later." });
    }
    setSessionCookies(req, res, r.data);
    return sendJson(res, 200, { email: r.data.user.email });
  } finally {
    if (!created) signupLimiter.giveBack(address);
  }
}

// Asking Supabase "who is this?" on every click would be slow, so remember answers for a minute.
const knownTokens = new Map(); // access token -> { user, until }
function remember(user) {
  if (knownTokens.size > 500) knownTokens.clear();
  knownTokens.set(user.token, { user, until: Date.now() + 60_000 });
  return user;
}

// Who is making this request? Returns { id, email, token }, or null if not signed in.
async function currentUser(req, res) {
  const { sk_access: access, sk_refresh: refresh } = readCookies(req);
  if (access) {
    const known = knownTokens.get(access);
    if (known && known.until > Date.now()) return known.user;
    const r = await supabase("/auth/v1/user", { token: access });
    if (r.ok) return remember({ id: r.data.id, email: r.data.email, token: access });
  }
  if (refresh) {
    // The hour is up: trade the refresh token for a fresh pair, so you stay signed in.
    const r = await supabase("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: refresh } });
    if (r.ok) {
      setSessionCookies(req, res, r.data);
      return remember({ id: r.data.user.id, email: r.data.user.email, token: r.data.access_token });
    }
  }
  return null;
}

// ---- Database: each person's recipes and chapters ----
// Every call sends the person's own token, so Supabase's lock rules only ever show or change
// their rows. Even if this code asked for someone else's recipe, the database would refuse.
async function db(user, apiPath, options = {}) {
  const r = await supabase(`/rest/v1/${apiPath}`, { ...options, token: user.token });
  if (!r.ok) throw new Error(`Database error (${r.status}): ${r.data?.message || "unknown"}`);
  return r.data;
}

// Each recipe row holds the whole recipe as JSON in "data", the same shape data/recipes.json used.
async function loadRecipes(user) {
  const rows = await db(user, "recipes?select=data");
  return rows.map((row) => row.data);
}

async function addRecipe(user, recipe) {
  await db(user, "recipes", { method: "POST", body: { id: recipe.id, data: recipe }, headers: { Prefer: "return=minimal" } });
}

// Load one recipe, change it, and save it back. Throws a 404 if it doesn't exist or isn't yours.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function changeRecipe(user, id, change) {
  if (!UUID.test(id)) throw new UserError("Recipe not found.", 404);
  const rows = await db(user, `recipes?select=data&id=eq.${id}`);
  if (!rows.length) throw new UserError("Recipe not found.", 404);
  const recipe = rows[0].data;
  await change(recipe);
  await db(user, `recipes?id=eq.${id}`, { method: "PATCH", body: { data: recipe }, headers: { Prefer: "return=minimal" } });
  return recipe;
}

// ---- Photos: a private Supabase Storage bucket, one folder per person ----
// Each photo is saved as photos/<user id>/<file name>. The storage lock rule in supabase/schema.sql
// only lets you read or change files in your own folder.
const PHOTO_NAME = /^[\w.-]+$/; // file names we create look like <recipe id>-1.jpg
function photoUrl(user, name) {
  if (!PHOTO_NAME.test(name)) throw new UserError("Not a photo name.", 404);
  return `${SUPABASE_URL}/storage/v1/object/photos/${user.id}/${name}`;
}

function storageHeaders(user, extra = {}) {
  return { apikey: SUPABASE_KEY, Authorization: `Bearer ${user.token}`, ...extra };
}

async function savePhoto(user, name, bytes, type) {
  const res = await fetch(photoUrl(user, name), {
    method: "POST",
    headers: storageHeaders(user, { "Content-Type": type }),
    body: bytes,
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Couldn't save the photo (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return name;
}

// Deleting is best-effort: a leftover file is harmless, so it never stops the change you made.
async function deletePhoto(user, name) {
  const res = await fetch(photoUrl(user, name), { method: "DELETE", headers: storageHeaders(user) }).catch((err) => err);
  if (!res.ok) console.log(`[photo] couldn't delete ${name} (${res.status || res.message})`);
}

// Built-in chapters plus the ones this person added, oldest first.
async function allChapters(user) {
  const custom = await db(user, "chapters?select=name,emoji&order=created_at");
  return [...BUILT_IN_CHAPTERS, ...custom];
}

async function chapterNames(user) {
  return (await allChapters(user)).map((c) => c.name);
}

// Count the AI reads in the last 24 hours, by this account and by everyone; refuse past either
// limit, otherwise record one more. Limits are DAILY_AI_LIMIT and ai-limits.js.
async function useAiRead(user) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const recent = await supabase(`/rest/v1/ai_reads?select=id&created_at=gte.${encodeURIComponent(since)}&limit=${DAILY_AI_LIMIT}`, { token: user.token });
  if (!recent.ok) throw new Error(`Couldn't check the daily AI limit (${recent.status}).`);
  // The database's lock rules hide other accounts' rows, so it only tells us the total.
  const total = await supabase("/rest/v1/rpc/app_ai_reads_today", { method: "POST", token: user.token, body: {} });
  if (!total.ok) throw new Error(`Couldn't check the app's daily AI limit (${total.status}).`);
  const message = checkAiReads({ mine: recent.data.length, everyone: total.data, accountLimit: DAILY_AI_LIMIT, appLimit: APP_AI_LIMIT });
  if (message) throw new UserError(message, 429);
  const added = await supabase("/rest/v1/ai_reads", { method: "POST", token: user.token, body: {}, headers: { Prefer: "return=minimal" } });
  if (!added.ok) throw new Error(`Couldn't record the AI read (${added.status}).`);
}

// Daily save limit, like the AI one: count this account's saves in the last 24 hours,
// refuse if this request would pass a limit (nothing is saved), otherwise record them.
// adding is like { recipe: 1, photo: 3 }. Limits are in save-limits.js.
async function useSaves(user, adding) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const most = Object.values(SAVE_LIMITS).reduce((a, b) => a + b, 0);
  const recent = await supabase(`/rest/v1/daily_saves?select=kind&created_at=gte.${encodeURIComponent(since)}&limit=${most}`, { token: user.token });
  if (!recent.ok) throw new Error(`Couldn't check the daily save limit (${recent.status}).`);
  const message = checkSaves(recent.data.map((row) => row.kind), adding);
  if (message) throw new UserError(message, 429);
  const rows = Object.entries(adding).flatMap(([kind, count]) => Array.from({ length: count }, () => ({ kind })));
  if (!rows.length) return;
  const added = await supabase("/rest/v1/daily_saves", { method: "POST", token: user.token, body: rows, headers: { Prefer: "return=minimal" } });
  if (!added.ok) throw new Error(`Couldn't record the save (${added.status}).`);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  // Standard protections on every response: don't guess file types (nosniff), don't let other
  // sites show this app inside a frame (stops "clickjacking"), and don't send our URLs to other sites.
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  try {
    // Render checks this to know the app is running (no passcode, no data)
    if (req.method === "GET" && url.pathname === "/health") return sendJson(res, 200, { ok: true });

    // Sign in with email + password.
    if (req.method === "POST" && url.pathname === "/api/login") {
      const { email = "", password = "" } = await readJson(req, SIGN_IN_BYTES);
      const r = await supabase("/auth/v1/token?grant_type=password", {
        method: "POST",
        body: { email: String(email).trim(), password: String(password) },
      });
      if (!r.ok) {
        console.log(`[sign-in] refused (${r.status})`); // never log the email or password
        const status = r.status === 429 ? 429 : 401;
        return sendJson(res, status, { error: status === 429 ? "Too many tries. Wait a few minutes and try again." : "Wrong email or password." });
      }
      setSessionCookies(req, res, r.data);
      return sendJson(res, 200, { email: r.data.user.email });
    }

    // Create an account (anyone can)
    if (req.method === "POST" && url.pathname === "/api/signup") return await signUp(req, res);

    if (req.method === "POST" && url.pathname === "/api/logout") {
      const { sk_access: access } = readCookies(req);
      if (access) {
        knownTokens.delete(access);
        await supabase("/auth/v1/logout", { method: "POST", token: access }).catch(() => {}); // ends the session at Supabase too
      }
      clearSessionCookies(req, res);
      // Tell the browser to forget saved photos, so the next person on this computer can't see them
      res.setHeader("Clear-Site-Data", '"cache"');
      return sendJson(res, 200, { ok: true });
    }

    // Everything below needs a signed-in person, except the page itself (it shows the sign-in form).
    const isPage = req.method === "GET" && url.pathname === "/";
    const user = isPage ? null : await currentUser(req, res);
    if (!isPage && !user) return sendJson(res, 401, { error: "Please sign in." });

    if (req.method === "GET" && url.pathname === "/api/me") return sendJson(res, 200, { email: user.email });

    // The page itself, with the PostHog key and host from .env filled in
    if (req.method === "GET" && url.pathname === "/") {
      const page = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8")
        .replace('"__POSTHOG_KEY__"', JSON.stringify(POSTHOG_KEY))
        .replace('"__POSTHOG_HOST__"', JSON.stringify(POSTHOG_HOST));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(page);
    }

    // Your photos, fetched from your own folder in Supabase Storage with your sign-in.
    // (The page's <img> tags send the sign-in cookie, so the page didn't need to change.)
    if (req.method === "GET" && url.pathname.startsWith("/images/")) {
      const name = decodeURIComponent(url.pathname.slice("/images/".length));
      const photo = await fetch(photoUrl(user, name).replace("/object/photos/", "/object/authenticated/photos/"), {
        headers: storageHeaders(user),
        signal: AbortSignal.timeout(30000),
      });
      if (!photo.ok) return sendJson(res, 404, { error: "Not found" });
      res.writeHead(200, {
        "Content-Type": photo.headers.get("content-type") || "image/jpeg",
        // The browser keeps the photo for a day (photos never change under the same name), but only
        // for this sign-in: "Vary: Cookie" makes it ask again when a different account is signed in.
        "Cache-Control": "private, max-age=86400",
        Vary: "Cookie",
      });
      return res.end(Buffer.from(await photo.arrayBuffer()));
    }

    // Link/screenshots/text -> AI -> recipe draft for review (nothing is saved yet)
    if (req.method === "POST" && url.pathname === "/api/extract") {
      // The AI model is always the one set in .env (MODEL); a request can't pick a pricier one.
      const { images = [], text = "", link = "" } = await readJson(req);
      const pasted = String(text).trim();
      const recipeLink = String(link).trim();
      if (!images.every(isJpegDataUrl)) return sendJson(res, 400, { error: "Images must be JPEG data URLs." });
      if (!images.length && !pasted && !recipeLink) {
        return sendJson(res, 400, { error: "Add a recipe link, a screenshot, or some recipe text." });
      }

      const input = await buildExtractText({ link: recipeLink, text: pasted, hasImages: images.length > 0 });
      const photoUrl = input.photoUrl;
      await useAiRead(user);
      const chapters = await allChapters(user);
      const result = await extractRecipe({ images, text: input.text, model: MODEL, chapters });
      if (recipeLink) result.recipe.source_url = recipeLink; // the link you pasted is the source
      return sendJson(res, 200, { ...result, photo_url: photoUrl }); // the photo is downloaded only if you save
    }

    // List and search saved recipes
    if (req.method === "GET" && url.pathname === "/api/recipes") {
      const q = url.searchParams.get("q") || "";
      const status = url.searchParams.get("status") || "";
      // match is "best" (title, tags, chapter, or source) or "also" (only in ingredients or notes)
      const results = (await loadRecipes(user))
        .filter((r) => !status || r.status === status)
        .map((r) => ({ ...r, match: searchRecipe(r, q), short_time: shortTime(r.total_time) }))
        .filter((r) => r.match)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return sendJson(res, 200, results);
    }

    // Save a reviewed recipe and its original screenshots
    if (req.method === "POST" && url.pathname === "/api/recipes") {
      // Cover choice: cover_image (a photo you picked), photo_url (the website's photo),
      // no_cover (emoji card), or none of these (first screenshot).
      const { recipe = {}, images = [], photo_url = "", cover_image = "", no_cover = false } = await readJson(req);
      const clean = cleanRecipe(recipe, await chapterNames(user));
      if (!clean.title) return sendJson(res, 400, { error: "A recipe needs a title." });
      if (!images.every(isJpegDataUrl)) return sendJson(res, 400, { error: "Images must be JPEG data URLs." });
      if (cover_image && !isJpegDataUrl(cover_image)) return sendJson(res, 400, { error: "The cover photo must be a JPEG data URL." });
      const coverPhotos = cover_image || (photo_url && !no_cover) ? 1 : 0;
      await useSaves(user, { recipe: 1, photo: images.length + coverPhotos });

      const id = crypto.randomUUID();
      const imageFiles = await Promise.all(images.map((dataUrl, i) => saveJpeg(user, dataUrl, `${id}-${i + 1}.jpg`)));
      let cover = "";
      if (cover_image) cover = await saveJpeg(user, cover_image, coverFileName(id, ".jpg"));
      else if (photo_url && !no_cover) cover = await downloadPhoto(user, String(photo_url), id);

      const saved = {
        id,
        ...clean,
        status: STATUSES.includes(recipe.status) ? recipe.status : "want_to_try",
        images: imageFiles,
        cover,
        no_cover: Boolean(no_cover) && !cover_image,
        created_at: new Date().toISOString(),
      };
      await addRecipe(user, saved);
      console.log(`[save] "${saved.title}" (${saved.status}, ${imageFiles.length} image(s)${saved.cover ? ", cover photo" : ""})`);
      return sendJson(res, 201, saved);
    }

    // The chapter list, so the page shows the same chapters the AI uses
    if (req.method === "GET" && url.pathname === "/api/chapters") {
      return sendJson(res, 200, (await allChapters(user)).map(({ name, emoji }) => ({ name, emoji })));
    }

    // Add your own chapter (like Soups). Returns the updated chapter list.
    if (req.method === "POST" && url.pathname === "/api/chapters") {
      const { name = "", emoji = "" } = await readJson(req);
      const cleanName = String(name).trim().replace(/\s+/g, " ");
      if (!cleanName || cleanName.length > 30) return sendJson(res, 400, { error: "A chapter name needs 1 to 30 characters." });
      if ((await chapterNames(user)).some((n) => n.toLowerCase() === cleanName.toLowerCase())) {
        return sendJson(res, 400, { error: `You already have a "${cleanName}" chapter.` });
      }
      await useSaves(user, { chapter: 1 });
      // Keep just the first emoji (or character) typed; default to a notebook.
      const firstSymbol = [...new Intl.Segmenter().segment(String(emoji).trim())][0]?.segment;
      await db(user, "chapters", { method: "POST", body: { name: cleanName, emoji: firstSymbol || "📒" }, headers: { Prefer: "return=minimal" } });
      console.log(`[chapter] added "${cleanName}"`);
      return sendJson(res, 201, (await allChapters(user)).map(({ name: n, emoji: e }) => ({ name: n, emoji: e })));
    }

    // Move a saved recipe to another chapter, change its status, fix its total time,
    // or save an edit ({ edits: { title, ingredient_groups, steps, my_notes, ... } }).
    const recipeRoute = url.pathname.match(/^\/api\/recipes\/([\w-]+)$/);
    if (req.method === "PATCH" && recipeRoute) {
      const { chapter, status, total_time, edits } = await readJson(req);
      if (edits !== undefined) {
        if (!edits || typeof edits !== "object") return sendJson(res, 400, { error: "Edits must be a recipe." });
        const clean = cleanRecipe(edits, []); // same tidying as a new recipe
        if (!clean.title) return sendJson(res, 400, { error: "A recipe needs a title." });
        const edited = await changeRecipe(user, recipeRoute[1], (r) => {
          for (const field of EDITABLE) r[field] = clean[field];
          r.edited_at = new Date().toISOString();
        });
        console.log(`[edit] "${edited.title}"`);
        return sendJson(res, 200, edited);
      }
      if (chapter !== undefined && !(await chapterNames(user)).includes(chapter)) return sendJson(res, 400, { error: "Unknown chapter." });
      if (status !== undefined && !STATUSES.includes(status)) return sendJson(res, 400, { error: "Unknown status." });
      if (total_time !== undefined && (typeof total_time !== "string" || total_time.length > 40)) {
        return sendJson(res, 400, { error: "The time must be text, 40 characters or less." });
      }
      const updated = await changeRecipe(user, recipeRoute[1], (r) => {
        if (chapter !== undefined) r.chapter = chapter;
        if (status !== undefined) r.status = status;
        if (total_time !== undefined) r.total_time = total_time.trim();
      });
      console.log(`[update] "${updated.title}" -> ${updated.chapter || "Unsorted"}, ${updated.status}`);
      return sendJson(res, 200, updated);
    }

    // Change a saved recipe's cover. Send ONE of:
    //   { image: "<JPEG data URL>" }  a photo you picked (add cropped: true if it's a crop of one of its photos)
    //   { screenshot: "<file name>" } one of its screenshots
    //   { photo_url: "https://..." }  a photo on the web
    //   { none: true }                no cover (the emoji card)
    const coverRoute = url.pathname.match(/^\/api\/recipes\/([\w-]+)\/cover$/);
    if (req.method === "PUT" && coverRoute) {
      const { image, screenshot, photo_url, none, cropped } = await readJson(req);
      if (image !== undefined && !isJpegDataUrl(image)) return sendJson(res, 400, { error: "The cover photo must be a JPEG data URL." });
      if (image !== undefined || photo_url !== undefined) await useSaves(user, { photo: 1 }); // a new photo file
      let newCover = "";
      if (image !== undefined) {
        // checked above; it's saved below
      } else if (photo_url !== undefined) {
        newCover = await downloadPhoto(user, String(photo_url), coverRoute[1]);
        if (!newCover) return sendJson(res, 400, { error: "Couldn't download that photo." });
      } else if (screenshot === undefined && none !== true) {
        return sendJson(res, 400, { error: "Send an image, a screenshot, a photo_url, or none: true." });
      }

      const updated = await changeRecipe(user, coverRoute[1], async (r) => {
        if (screenshot !== undefined && !r.images.includes(screenshot)) throw new UserError("That screenshot isn't part of this recipe.");
        if (image !== undefined) newCover = await saveJpeg(user, image, coverFileName(r.id, ".jpg"));
        if (screenshot !== undefined) newCover = screenshot;
        // The old separate cover photo: a crop is just replaced (its original is still in the row);
        // anything else is kept as a regular photo (only ✕ deletes photos).
        if (r.cover && !r.images.includes(r.cover)) {
          if (r.cover_cropped) await deleteCoverFile(user, r);
          else r.images.unshift(r.cover);
        }
        r.cover = newCover;
        r.cover_cropped = image !== undefined && cropped === true;
        r.no_cover = none === true;
      });
      console.log(`[cover] "${updated.title}" -> ${updated.no_cover ? "emoji card" : updated.cover}`);
      return sendJson(res, 200, updated);
    }

    // Remove a saved recipe's separate cover photo; the cover goes back to its first screenshot
    if (req.method === "DELETE" && coverRoute) {
      const updated = await changeRecipe(user, coverRoute[1], async (r) => {
        await deleteCoverFile(user, r);
        r.cover = "";
        r.cover_cropped = false;
        r.no_cover = false;
      });
      console.log(`[cover] "${updated.title}" -> removed the cover photo`);
      return sendJson(res, 200, updated);
    }

    // Add photos or screenshots to a saved recipe (attached as-is; the AI doesn't re-read them).
    // If the recipe was showing its emoji card, the first new photo becomes the cover.
    const shotsRoute = url.pathname.match(/^\/api\/recipes\/([\w-]+)\/screenshots$/);
    if (req.method === "POST" && shotsRoute) {
      const { images = [] } = await readJson(req);
      if (!images.length || !images.every(isJpegDataUrl)) return sendJson(res, 400, { error: "Add at least one JPEG photo." });
      await useSaves(user, { photo: images.length });
      const updated = await changeRecipe(user, shotsRoute[1], async (r) => {
        const added = await Promise.all(images.map((dataUrl) => saveJpeg(user, dataUrl, `${r.id}-${crypto.randomUUID().slice(0, 8)}.jpg`)));
        if (r.no_cover) {
          r.cover = added[0];
          r.no_cover = false;
        }
        r.images.push(...added);
      });
      console.log(`[screenshots] "${updated.title}" +${images.length} (now ${updated.images.length})`);
      return sendJson(res, 201, updated);
    }

    // Remove one screenshot from a saved recipe
    const shotRoute = url.pathname.match(/^\/api\/recipes\/([\w-]+)\/screenshots\/([\w.-]+)$/);
    if (req.method === "DELETE" && shotRoute) {
      const file = shotRoute[2];
      const updated = await changeRecipe(user, shotRoute[1], async (r) => {
        if (!r.images.includes(file)) throw new UserError("That screenshot isn't part of this recipe.", 404);
        r.images = r.images.filter((f) => f !== file);
        if (r.cover === file) r.cover = ""; // it was the cover: fall back to the next screenshot
        await deletePhoto(user, file);
      });
      console.log(`[screenshots] "${updated.title}" removed ${file} (now ${updated.images.length})`);
      return sendJson(res, 200, updated);
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    if (err instanceof UserError) {
      console.log(`[note] ${err.message}`);
    } else {
      console.error(err);
    }
    sendJson(res, err.status || 500, { error: err.message });
  }
});

// Start the web server only when run as `node server.js`. The evals load this file
// to reuse the AI step without starting a server.
if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Scrapbook Kitchen running at http://localhost:${PORT} (model: ${MODEL}, analytics: ${POSTHOG_KEY ? "on" : "off"}, daily AI limit: ${DAILY_AI_LIMIT} per account and ${APP_AI_LIMIT} for the app, daily save limits: ${SAVE_LIMITS.recipe} recipes, ${SAVE_LIMITS.chapter} chapters, ${SAVE_LIMITS.photo} photos, new accounts: ${SIGNUP_LIMIT} per hour per network)`);
  });
}

module.exports = { buildExtractText, extractRecipe, estimateNutrition, BUILT_IN_CHAPTERS, MODEL };
