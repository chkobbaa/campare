import express from "express";
import * as cheerio from "cheerio";

const app = express();
const PORT = process.env.PORT || 5173;
const VERSUS = "https://versus.com";
const IMAGE_ROOT = "https://images.versus.io/objects";

const cache = new Map();

app.use(express.static("public"));

app.get("/api/download-image", async (req, res) => {
  const imageUrl = String(req.query.url || "");

  try {
    const url = new URL(imageUrl);
    if (!["live.staticflickr.com", "images.versus.io"].includes(url.hostname)) {
      return res.status(400).json({ error: "Unsupported image host." });
    }

    const response = await fetch(url, { headers: politeHeaders() });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);

    const filename = url.pathname.split("/").pop() || "camera-sample.jpg";
    res.setHeader("Content-Type", response.headers.get("content-type") || "image/jpeg");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

    const buffer = Buffer.from(await response.arrayBuffer());
    res.send(buffer);
  } catch (error) {
    res.status(502).json({ error: "Could not download image.", detail: error.message });
  }
});

app.get("/api/suggest", async (req, res) => {
  const q = String(req.query.q || "").trim();
  const category = cleanCategory(req.query.category);
  if (q.length < 2) return res.json([]);

  try {
    const url = new URL("/api/search/", VERSUS);
    url.searchParams.set("q", q);
    url.searchParams.set("lang", "en");
    url.searchParams.set("category", category);

    const data = await cached(url.toString(), () => fetchJson(url));
    const suggestions = data
      .filter((item) => isCategoryItem(item, category))
      .slice(0, 12)
      .map((item) => normalizeVersusItem(item, category));

    res.json(suggestions);
  } catch (error) {
    res.status(502).json({ error: "Could not reach Versus search.", detail: error.message });
  }
});

app.get("/api/compare", async (req, res) => {
  const leftSlug = String(req.query.left || "").trim();
  const rightSlug = String(req.query.right || "").trim();
  const mode = cleanMode(req.query.mode);
  const category = mode === "lens" ? "camera_lens" : cleanCategory(req.query.category);

  if (!leftSlug || !rightSlug) {
    return res.status(400).json({ error: "Both slugs are required." });
  }

  try {
    const [left, right] = mode === "kit"
      ? await Promise.all([
          resolveCameraKit(leftSlug, String(req.query.leftLens || "")),
          resolveCameraKit(rightSlug, String(req.query.rightLens || ""))
        ])
      : await Promise.all([lookupItem(leftSlug, category), lookupItem(rightSlug, category)]);
    const pageOrder = [left.slug, right.slug].sort();
    const comparisonSlug = pageOrder.join("-vs-");
    const comparisonUrl = `${VERSUS}/en/${comparisonSlug}`;
    const html = await cached(comparisonUrl, async () => fetchText(comparisonUrl));
    const parsed = parseComparison(html, comparisonUrl, left, right, pageOrder);
    const [leftSamples, rightSamples] = await Promise.all([
      flickrSamples(left.name),
      flickrSamples(right.name)
    ]);

    const compatibility = mode === "kit"
      ? [
          compatibilityWarning(left.baseCamera || left, left.selectedLens),
          compatibilityWarning(right.baseCamera || right, right.selectedLens)
        ]
      : [];

    res.json({
      source: {
        versus: comparisonUrl,
        autocompleteEndpoint: `${VERSUS}/api/search/?q={query}&lang=en&category=${category}`,
        samples: "Flickr public feed"
      },
      mode,
      cameras: [
        { ...left, samples: leftSamples },
        { ...right, samples: rightSamples }
      ],
      compatibility,
      comparison: parsed,
      verdict: buildVerdict(left, right, parsed)
    });
  } catch (error) {
    res.status(502).json({ error: "Could not build comparison.", detail: error.message });
  }
});

app.get("/api/alternatives", async (req, res) => {
  const itemSlug = String(req.query.item || "").trim();
  const lensSlug = String(req.query.lens || "").trim();
  const category = cleanCategory(req.query.category);
  const budget = cleanMoney(req.query.budget);
  const currentPrice = cleanMoney(req.query.price);
  const minScore = Number(req.query.minScore || 0);
  const mount = String(req.query.mount || "").trim();

  if (!itemSlug) {
    return res.status(400).json({ error: "Pick a camera or lens first." });
  }

  try {
    const item = await lookupItem(itemSlug, category);
    const lens = lensSlug ? await lookupItem(lensSlug, "camera_lens") : null;
    const pool = await alternativePool(item, category, lens);
    const baselinePrice = currentPrice || estimatePrice(item, category, lens);
    const enriched = pool
      .filter((candidate) => candidate.slug !== item.slug)
      .map((candidate) => rankAlternative(candidate, { item, lens, category, budget, baselinePrice }))
      .filter((candidate) => candidate.score >= minScore)
      .filter((candidate) => !mount || candidate.mount.toLowerCase().includes(mount.toLowerCase()))
      .slice(0, 24);

    res.json({
      item,
      lens,
      assumptions: {
        price: "Estimated from product class, Versus score, release date, and lens/kit naming. Add your own price or budget for better value ranking.",
        specs: "Based on Versus catalog points and nearby product suggestions."
      },
      groups: {
        specs: topBy(enriched, "specRank"),
        price: topBy(enriched, "priceRank"),
        both: topBy(enriched, "blendRank")
      }
    });
  } catch (error) {
    res.status(502).json({ error: "Could not build alternatives.", detail: error.message });
  }
});

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Camera compare site running at http://localhost:${PORT}`);
  });
}

export default app;

async function resolveCameraKit(bodySlug, lensSlug) {
  const body = await lookupItem(bodySlug, "camera");
  if (!lensSlug) return body;

  const lens = await lookupItem(lensSlug, "camera_lens");
  const query = `${body.name} ${lens.name.replace(/\b(Canon|Nikon|Sony|Fujifilm|Panasonic|Olympus|Sigma|Tamron|Leica|Pentax)\b/gi, "")}`;
  const url = new URL("/api/search/", VERSUS);
  url.searchParams.set("q", query);
  url.searchParams.set("lang", "en");
  url.searchParams.set("category", "camera");

  const data = await cached(url.toString(), () => fetchJson(url));
  const kit = data.find((item) => item.name_url.includes(body.slug) && item.name.includes("+")) ||
    data.find((item) => item.categories?.includes("camera") && item.name.includes("+")) ||
    data[0];
  const normalized = kit ? normalizeVersusItem(kit) : body;

  return {
    ...normalized,
    baseCamera: body,
    selectedLens: lens,
    kitResolved: Boolean(kit && normalized.slug !== body.slug)
  };
}

async function lookupItem(slug, category = "camera") {
  const q = slug.replaceAll("-", " ");
  const url = new URL("/api/search/", VERSUS);
  url.searchParams.set("q", q);
  url.searchParams.set("lang", "en");
  url.searchParams.set("category", category);

  const data = await cached(url.toString(), () => fetchJson(url));
  const categoryItems = data.filter((item) => isCategoryItem(item, category));
  const exact = categoryItems.find((item) => item.name_url === slug) || categoryItems[0];
  if (!exact) throw new Error(`Item not found: ${slug}`);
  return normalizeVersusItem(exact, category);
}

function normalizeVersusItem(item, requestedCategory = null) {
  const category = requestedCategory || item.categories?.[0] || "camera";
  return {
    name: item.name,
    slug: item.name_url,
    category,
    url: `${VERSUS}${item.url || `/en/${item.name_url}`}`,
    score: item.pts || null,
    releaseDate: formatReleaseDate(item.release_date),
    image: imageFromPath(item.image),
    mount: inferMount(item.name, category),
    suggestions: (item.suggestions || []).slice(0, 6).map((suggestion) => ({
      name: suggestion.name,
      slug: suggestion.name_url,
      image: imageFromPath(suggestion.img)
    }))
  };
}

function isCategoryItem(item, category) {
  return Array.isArray(item.categories) && item.categories.includes(category);
}

async function alternativePool(item, category, lens) {
  const seen = new Map();
  const add = (candidate) => {
    if (!candidate || candidate.slug === item.slug || seen.has(candidate.slug)) return;
    seen.set(candidate.slug, candidate);
  };

  item.suggestions.forEach((suggestion) => add({
    ...suggestion,
    category,
    score: null,
    releaseDate: "Unknown",
    mount: inferMount(suggestion.name, category),
    suggestions: []
  }));

  const queries = alternativeQueries(item.name, lens?.name);
  const searches = await Promise.all(queries.map((query) => searchItems(query, category).catch(() => [])));
  searches.flat().forEach(add);

  const detailed = await Promise.all(
    Array.from(seen.values())
      .slice(0, 20)
      .map((candidate) => lookupItem(candidate.slug, category).catch(() => candidate))
  );

  return detailed.filter((candidate) => candidate.score || candidate.name);
}

async function searchItems(query, category) {
  const url = new URL("/api/search/", VERSUS);
  url.searchParams.set("q", query);
  url.searchParams.set("lang", "en");
  url.searchParams.set("category", category);

  const data = await cached(url.toString(), () => fetchJson(url));
  return data
    .filter((item) => isCategoryItem(item, category))
    .slice(0, 10)
    .map((item) => normalizeVersusItem(item, category));
}

function alternativeQueries(itemName, lensName) {
  const clean = `${itemName} ${lensName || ""}`
    .replace(/\+.*/, "")
    .replace(/[^\w\s.-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const brand = clean[0] || itemName.split(/\s+/)[0];
  const focal = `${itemName} ${lensName || ""}`.match(/\b\d{2,3}(?:-\d{2,3})?mm\b/i)?.[0] || "";
  return [...new Set([
    itemName,
    `${brand} ${focal}`.trim(),
    brand,
    lensName || ""
  ].filter((query) => query.length > 1))];
}

function rankAlternative(candidate, context) {
  const estimatedPrice = estimatePrice(candidate, context.category, null);
  const specRank = Number(candidate.score || 0);
  const target = context.budget || context.baselinePrice;
  const priceRank = target
    ? Math.max(0, 100 - Math.abs(estimatedPrice - target) / Math.max(target, 1) * 100)
    : Math.max(0, 100 - estimatedPrice / 80);
  const blendRank = specRank * 0.7 + priceRank * 18;
  const delta = context.item.score ? specRank - context.item.score : 0;

  return {
    ...candidate,
    estimatedPrice,
    specRank,
    priceRank,
    blendRank,
    specDelta: delta,
    reason: alternativeReason(candidate, context.item, estimatedPrice, target, delta)
  };
}

function topBy(items, key) {
  return [...items]
    .sort((a, b) => b[key] - a[key])
    .slice(0, 6);
}

function estimatePrice(item, category, lens) {
  const score = Number(item.score || 1600);
  const year = Number(String(item.releaseDate || "").slice(0, 4)) || 2020;
  const freshness = Math.max(0, year - 2016);
  const name = item.name.toLowerCase();
  let base = category === "camera_lens" ? 220 : 520;

  if (category === "camera_lens") {
    if (name.includes(" f/1.2") || name.includes(" f1.2")) base += 1200;
    if (name.includes(" f/1.4") || name.includes(" f1.4")) base += 650;
    if (name.includes(" f/2.8") || name.includes(" f2.8")) base += 500;
    if (name.includes(" l ") || name.includes(" gm") || name.includes(" s ")) base += 420;
  } else {
    if (name.includes("+")) base += 350;
    if (name.includes("mark iii") || name.includes(" ii")) base += 450;
    if (name.includes("r5") || name.includes("z8") || name.includes("a7r")) base += 1200;
    if (name.includes("r6") || name.includes("z6") || name.includes("a7")) base += 650;
  }

  if (lens) base += estimatePrice(lens, "camera_lens", null) * 0.65;
  return Math.round((base + score * 0.42 + freshness * 65) / 25) * 25;
}

function alternativeReason(candidate, item, price, target, delta) {
  const scoreText = delta > 0 ? `${delta} more Versus points` : delta < 0 ? `${Math.abs(delta)} fewer Versus points` : "similar Versus score";
  const priceText = target ? `estimated near $${formatDollars(price)} against your $${formatDollars(target)} target` : `estimated around $${formatDollars(price)}`;
  return `${scoreText}; ${priceText}.`;
}

function compatibilityWarning(camera, lens) {
  if (!camera || !lens) return null;
  const cameraMount = inferMount(camera.name, "camera");
  const lensMount = inferMount(lens.name, "camera_lens");
  if (!cameraMount || !lensMount) return {
    level: "notice",
    text: `Mount could not be confidently inferred for ${camera.name} and ${lens.name}.`
  };
  if (mountsCompatible(cameraMount, lensMount)) return {
    level: "ok",
    text: `${lensMount} lens looks compatible with ${cameraMount} body.`
  };
  return {
    level: "warn",
    text: `${lensMount} lens may not mount directly on ${cameraMount} body. Check adapters and autofocus support.`
  };
}

function inferMount(name, category) {
  const value = name.toLowerCase();
  const rules = [
    [/canon rf|eos r(?!ebel)|eos rp|eos r\d/i, "Canon RF"],
    [/canon ef\b|canon eos-?1|eos 5d|eos 6d|eos 7d/i, "Canon EF"],
    [/canon ef-s|rebel|kiss|canon ef-s/i, "Canon EF-S"],
    [/sony fe|alpha 7|a7|a9|a1/i, "Sony FE"],
    [/sony e\b|a6\d{3}|a5\d{3}|nex/i, "Sony E"],
    [/nikon z|nikkor z/i, "Nikon Z"],
    [/nikon f|af-s|af-p|d\d{3,4}/i, "Nikon F"],
    [/fujifilm x|fujinon x|x-t|x-h|x-s|x-pro/i, "Fujifilm X"],
    [/micro four thirds|olympus|om system|panasonic lumix g/i, "Micro Four Thirds"],
    [/leica l|panasonic s|sigma fp/i, "L-Mount"]
  ];
  const match = rules.find(([pattern]) => pattern.test(value));
  if (match) return match[1];
  return category === "camera_lens" ? "Unknown lens mount" : "Unknown camera mount";
}

function mountsCompatible(cameraMount, lensMount) {
  if (cameraMount === lensMount) return true;
  if (cameraMount === "Sony FE" && lensMount === "Sony E") return true;
  if (cameraMount === "Sony E" && lensMount === "Sony FE") return true;
  if (cameraMount === "Canon EF" && lensMount === "Canon EF-S") return false;
  return false;
}

function cleanMoney(value) {
  const amount = Number(String(value || "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function formatDollars(value) {
  return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function imageFromPath(path) {
  if (!path) return "";
  const trimmed = path.startsWith("/") ? path.slice(1) : path;
  return `${IMAGE_ROOT}/${trimmed}`;
}

function formatReleaseDate(dateNumber) {
  const raw = String(dateNumber || "");
  if (!/^\d{8}$/.test(raw)) return "Unknown";
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

function parseComparison(html, comparisonUrl, left, right, pageOrder) {
  const $ = cheerio.load(html);
  const pageSideFor = {
    first: pageOrder[0] === left.slug ? "left" : "right",
    second: pageOrder[1] === left.slug ? "left" : "right"
  };
  const description =
    $('meta[property="og:description"]').attr("content") ||
    $('meta[name="description"]').attr("content") ||
    "";
  const title = $("title").first().text().replace(" | Versus", "").trim();
  const pageScores = $('[data-cy="mouchoScoreContainer"]')
    .map((_, el) => Number($(el).text().replace(/[^0-9.]/g, "")))
    .get()
    .filter(Boolean)
    .slice(0, 2);
  const scores = reorderPair(pageScores, pageSideFor);

  const advantages = extractAdvantages($, pageSideFor, { left, right });
  const practical = practicalRows(left, right, advantages, scores);

  return {
    title,
    description,
    url: comparisonUrl,
    scores,
    advantages,
    practical
  };
}

function extractAdvantages($, pageSideFor, cameras) {
  const sections = $(".tldr")
    .map((sectionIndex, section) => {
      const pageWinnerSide = sectionIndex === 0 ? pageSideFor.first : pageSideFor.second;
      const pageOtherSide = pageWinnerSide === "left" ? "right" : "left";
      return $(section)
        .find("li")
        .map((_, li) => {
          const rawLabel = compactText($(li).find("span").first().text().replace("?", ""));
          const value = compactText($(li).find("em.value").first().text());
          const otherValue = compactText($(li).find("em.otherValue").first().text());
          const values = {
            [pageWinnerSide]: value || "Yes",
            [pageOtherSide]: otherValue || "No"
          };
          const winnerName = cameras[pageWinnerSide].name;

          return {
            label: metricLabel(rawLabel),
            detail: rawLabel,
            left: values.left,
            right: values.right,
            winner: pageWinnerSide,
            note: `${winnerName} leads here on Versus.`
          };
        })
        .get();
    })
    .get();

  const seen = new Set();
  return sections.filter((row) => {
    const key = `${row.label}|${row.left}|${row.right}`;
    if (!row.label || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function practicalRows(left, right, advantages, scores) {
  const rows = [
    {
      label: "Versus score",
      left: scores[0] ? `${scores[0]} points` : `${left.score || "N/A"} pts`,
      right: scores[1] ? `${scores[1]} points` : `${right.score || "N/A"} pts`,
      winner: scoreWinner(scores[0], scores[1]),
      note: "Higher score usually means stronger overall spec balance."
    },
    {
      label: "Release freshness",
      left: left.releaseDate,
      right: right.releaseDate,
      winner: newerDateWinner(left.releaseDate, right.releaseDate),
      note: "Newer products often bring better autofocus, coatings, motors, codecs, or support."
    },
    {
      label: "Research path",
      left: "Specs, scoring, sample images, similar rivals",
      right: "Specs, scoring, sample images, similar rivals",
      note: "Everything stays in one comparison view so you can scan instead of tab-hop."
    }
  ];

  return [...rows, ...advantages.slice(0, 16)];
}

function reorderPair(values, pageSideFor) {
  const output = [];
  output[pageSideFor.first === "left" ? 0 : 1] = values[0];
  output[pageSideFor.second === "left" ? 0 : 1] = values[1];
  return output;
}

function scoreWinner(leftScore, rightScore) {
  if (!leftScore || !rightScore || leftScore === rightScore) return "tie";
  return leftScore > rightScore ? "left" : "right";
}

function newerDateWinner(leftDate, rightDate) {
  const leftTime = Date.parse(leftDate);
  const rightTime = Date.parse(rightDate);
  if (!Number.isFinite(leftTime) || !Number.isFinite(rightTime) || leftTime === rightTime) return "tie";
  return leftTime > rightTime ? "left" : "right";
}

function metricLabel(label) {
  const lower = label.toLowerCase();
  const mappings = [
    ["focus point", "Autofocus points"],
    ["video recording quality", "Main camera video"],
    ["continuous drive mode", "Continuous shooting"],
    ["hdr mode", "Built-in HDR"],
    ["maximum iso", "Maximum ISO"],
    ["movie recording bitrate", "Movie bitrate"],
    ["panoramas", "In-camera panoramas"],
    ["megapixels", "Megapixels"],
    ["battery life", "Battery life"],
    ["dxomark sensor", "DxOMark sensor score"],
    ["stereo microphone", "Stereo microphone"],
    ["bsi sensor", "BSI sensor"],
    ["body volume", "Body volume"],
    ["flash x-sync", "Flash sync"],
    ["microphone", "Microphones"],
    ["battery power", "Battery capacity"]
  ];
  const match = mappings.find(([needle]) => lower.includes(needle));
  if (match) return match[1];
  return label.replace(/^\d+(?:\.\d+)?%?\s+(?:x\s+)?(?:more|less|higher|lower|longer|faster|better)\s+/i, "");
}

function buildVerdict(left, right, comparison) {
  const [leftScore, rightScore] = comparison.scores;
  const scoreA = leftScore || left.score || 0;
  const scoreB = rightScore || right.score || 0;
  const winner = scoreA === scoreB ? null : scoreA > scoreB ? left : right;
  const gap = Math.abs(scoreA - scoreB);

  if (!winner) {
    return "These two look closely matched on the available Versus scoring. Use the sample images and specs below to choose by shooting style.";
  }

  return `${winner.name} has the stronger available Versus score by ${gap} point${gap === 1 ? "" : "s"}. Check the practical rows before deciding, especially handling, image quality, video, weight, and lens-kit differences.`;
}

async function flickrSamples(cameraName) {
  const tags = cameraName
    .replace(/\+.*$/, "")
    .replace(/[^\w\s-]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1)
    .slice(0, 5)
    .join(",");

  const url = new URL("https://www.flickr.com/services/feeds/photos_public.gne");
  url.searchParams.set("format", "json");
  url.searchParams.set("nojsoncallback", "1");
  url.searchParams.set("tagmode", "all");
  url.searchParams.set("tags", tags);

  const data = await cached(url.toString(), () => fetchJson(url), 10 * 60 * 1000).catch(() => ({ items: [] }));
  return (data.items || []).slice(0, 6).map((item) => ({
    title: item.title || "Flickr sample",
    image: item.media?.m || "",
    link: item.link,
    author: item.author?.replace(/^nobody@flickr.com \("/, "").replace(/"\)$/, "") || "Flickr"
  }));
}

async function cached(key, loader, ttl = 5 * 60 * 1000) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.time < ttl) return hit.value;
  const value = await loader();
  cache.set(key, { value, time: Date.now() });
  return value;
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: politeHeaders() });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json();
}

async function fetchText(url) {
  const response = await fetch(url, { headers: politeHeaders() });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.text();
}

function politeHeaders() {
  return {
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
    accept: "application/json,text/html,text/plain,*/*",
    "accept-language": "en-US,en;q=0.9",
    referer: "https://versus.com/en"
  };
}

function compactText(text) {
  return text.replace(/\s+/g, " ").trim();
}

function cleanCategory(category) {
  return category === "camera_lens" ? "camera_lens" : "camera";
}

function cleanMode(mode) {
  if (mode === "lens" || mode === "kit") return mode;
  return "body";
}
