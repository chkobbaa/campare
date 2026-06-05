const inputs = {
  left: document.querySelector("#leftInput"),
  right: document.querySelector("#rightInput"),
  leftLens: document.querySelector("#leftLensInput"),
  rightLens: document.querySelector("#rightLensInput"),
  recItem: document.querySelector("#recItemInput"),
  recLens: document.querySelector("#recLensInput")
};

const menus = {
  left: document.querySelector("#leftMenu"),
  right: document.querySelector("#rightMenu"),
  leftLens: document.querySelector("#leftLensMenu"),
  rightLens: document.querySelector("#rightLensMenu"),
  recItem: document.querySelector("#recItemMenu"),
  recLens: document.querySelector("#recLensMenu")
};

const selected = { left: null, right: null, leftLens: null, rightLens: null, recItem: null, recLens: null };
const compareBtn = document.querySelector("#compareBtn");
const form = document.querySelector("#compareForm");
const statusBox = document.querySelector("#status");
const results = document.querySelector("#results");
const modeButtons = document.querySelectorAll("[data-mode]");
const lensFields = document.querySelectorAll(".lens-field, .lens-spacer");
const recTypeInput = document.querySelector("#recTypeInput");
const recommendForm = document.querySelector("#recommendForm");
const recommendBtn = document.querySelector("#recommendBtn");
const recommendStatus = document.querySelector("#recommendStatus");
const recommendations = document.querySelector("#recommendations");
const addShortlistBtn = document.querySelector("#addShortlistBtn");
const copyLinkBtn = document.querySelector("#copyLinkBtn");
const shortlistBox = document.querySelector("#shortlist");
const priceInputs = {
  left: document.querySelector("#leftPriceInput"),
  right: document.querySelector("#rightPriceInput")
};
const shortlist = readShortlist();
const pickers = {};
let activeLightbox = null;
let currentData = null;
let sampleState = { side: 0, index: 0 };
let compareMode = "body";

for (const field of ["left", "right", "leftLens", "rightLens", "recItem", "recLens"]) {
  if (!inputs[field] || !menus[field]) continue;
  inputs[field].addEventListener("input", debounce(() => suggest(field), 220));
  inputs[field].addEventListener("focus", () => {
    if (inputs[field].value.trim()) {
      if (menus[field].children.length) menus[field].classList.add("open");
      return;
    }
    renderPickerStart(field);
  });
}

modeButtons.forEach((button) => {
  button.addEventListener("click", () => setCompareMode(button.dataset.mode));
});

document.addEventListener("click", (event) => {
  const clickedInsideCombo = event.composedPath().some((node) => node?.classList?.contains("combo"));
  if (!clickedInsideCombo) {
    Object.values(menus).forEach((menu) => menu?.classList.remove("open"));
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && activeLightbox) closeLightbox();
  if (!activeLightbox) return;
  if (event.key === "ArrowRight") showLightboxOffset(1);
  if (event.key === "ArrowLeft") showLightboxOffset(-1);
  if (event.key === "+" || event.key === "=") zoomLightbox(0.2);
  if (event.key === "-") zoomLightbox(-0.2);
});

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selected.left || !selected.right) return;
  await compare();
});

recommendForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  await recommendAlternatives();
});

recTypeInput?.addEventListener("change", () => {
  const isKit = recTypeInput.value === "kit";
  document.querySelector(".rec-lens-field")?.classList.toggle("hidden", !isKit);
  selected.recItem = null;
  selected.recLens = null;
  if (inputs.recItem) inputs.recItem.value = "";
  if (inputs.recLens) inputs.recLens.value = "";
  updateRecommendState();
});

addShortlistBtn?.addEventListener("click", addSelectedToShortlist);
copyLinkBtn?.addEventListener("click", copyComparisonLink);

for (const input of Object.values(priceInputs)) {
  if (!input) continue;
  input.addEventListener("input", () => {
    updateUseCaseScore();
    updateCompareState();
  });
}

if (form) setCompareMode("body");
if (shortlistBox) renderShortlist();
if (form) loadSharedComparison();

function setCompareMode(mode) {
  if (!form) return;
  compareMode = mode;
  modeButtons.forEach((button) => button.classList.toggle("active", button.dataset.mode === mode));
  lensFields.forEach((field) => field.classList.toggle("hidden", mode !== "kit"));

  const leftLabel = document.querySelector('label[for="leftInput"]');
  const rightLabel = document.querySelector('label[for="rightInput"]');
  if (leftLabel) leftLabel.textContent = mode === "lens" ? "Lens A" : "Camera A";
  if (rightLabel) rightLabel.textContent = mode === "lens" ? "Lens B" : "Camera B";
  inputs.left.placeholder = mode === "lens" ? "Canon RF 50mm f/1.8 STM" : "Canon EOS R5";
  inputs.right.placeholder = mode === "lens" ? "Sony FE 50mm f/1.8" : "Sony a7R V";

  for (const key of ["left", "right", "leftLens", "rightLens"]) selected[key] = null;
  for (const key of ["left", "right", "leftLens", "rightLens"]) inputs[key].value = "";
  for (const menu of Object.values(menus)) {
    if (!menu) continue;
    menu.innerHTML = "";
    menu.classList.remove("open");
  }
  updateCompareState();
}

async function suggest(field) {
  const query = inputs[field].value.trim();
  selected[field] = selected[field]?.name === query ? selected[field] : null;
  updateCompareState();
  updateRecommendState();

  if (query.length < 2) {
    renderPickerStart(field);
    return;
  }

  menus[field].innerHTML = `<div class="menu-state">Searching Versus...</div>`;
  menus[field].classList.add("open");

  try {
    const category = suggestionCategory(field);
    const response = await fetch(`/api/suggest?q=${encodeURIComponent(query)}&category=${category}`);
    const items = await response.json();
    renderMenu(field, items);
  } catch {
    menus[field].innerHTML = `<div class="menu-state">Search failed. Try again.</div>`;
  }
}

function suggestionCategory(field) {
  if (field === "recItem") return recTypeInput?.value === "camera_lens" ? "camera_lens" : "camera";
  if (field === "recLens") return "camera_lens";
  if (field.includes("Lens") || compareMode === "lens") return "camera_lens";
  return "camera";
}

function renderMenu(field, items) {
  if (!items.length) {
    menus[field].innerHTML = `<div class="menu-state">No matches.</div>`;
    return;
  }

  menus[field].innerHTML = menuItemsHtml(items);
  wireMenuItems(field, items);
}

function renderPickerStart(field) {
  const category = suggestionCategory(field);
  const guide = guideData(category);
  pickers[field] = { category, brand: null, series: null };
  menus[field].innerHTML = `
    ${pickerModeHeader("standard")}
    <div class="picker-panel">
      <div class="picker-title">
        <strong>Guided pick</strong>
        <span>Choose a brand, then a family, then a model.</span>
      </div>
      <div class="picker-grid">
        ${guide.map((brand) => pickerButton("brand", brand.brand, brand.brand)).join("")}
      </div>
    </div>
  `;
  menus[field].classList.add("open");
  wirePicker(field);
}

function renderPickerSeries(field, brandName) {
  const category = suggestionCategory(field);
  const brand = guideData(category).find((item) => item.brand === brandName);
  if (!brand) return renderPickerStart(field);
  pickers[field] = { category, brand: brandName, series: null };
  menus[field].innerHTML = `
    ${pickerModeHeader("guided")}
    <div class="picker-panel">
      <div class="picker-crumbs">
        ${pickerButton("reset", "All brands", "All brands")}
        ${pickerButton("brand", brand.brand, brand.brand, true)}
      </div>
      <div class="picker-title">
        <strong>${escapeHtml(brand.brand)} families</strong>
        <span>These cover the major current and older lines.</span>
      </div>
      <div class="picker-grid series-grid">
        ${brand.series.map((series) => pickerButton("series", series.label, series.query)).join("")}
      </div>
    </div>
  `;
  menus[field].classList.add("open");
  wirePicker(field);
}

async function renderPickerModels(field, seriesQuery, seriesLabel) {
  const category = suggestionCategory(field);
  pickers[field] = { ...pickers[field], series: seriesLabel };
  menus[field].innerHTML = `
    ${pickerModeHeader("guided")}
    <div class="picker-panel">
      <div class="picker-crumbs">
        ${pickerButton("reset", "All brands", "All brands")}
        ${pickerButton("brand", pickers[field]?.brand || "", pickers[field]?.brand || "", true)}
        ${pickerButton("series", seriesLabel, seriesQuery, true)}
      </div>
      <div class="menu-state">Loading ${escapeHtml(seriesLabel)} models...</div>
    </div>
  `;
  menus[field].classList.add("open");

  try {
    const response = await fetch(`/api/suggest?q=${encodeURIComponent(seriesQuery)}&category=${category}`);
    const items = await response.json();
    menus[field].innerHTML = `
      ${pickerModeHeader("guided")}
      <div class="picker-panel">
        <div class="picker-crumbs">
          ${pickerButton("reset", "All brands", "All brands")}
          ${pickerButton("brand", pickers[field]?.brand || "", pickers[field]?.brand || "", true)}
          ${pickerButton("series", seriesLabel, seriesQuery, true)}
        </div>
        <div class="picker-title">
          <strong>${escapeHtml(seriesLabel)} models</strong>
          <span>Pick one, or keep typing to search normally.</span>
        </div>
      </div>
      ${items.length ? menuItemsHtml(items) : `<div class="menu-state">No models found. Try typing the exact model.</div>`}
    `;
    wirePicker(field);
    wireMenuItems(field, items);
  } catch {
    menus[field].innerHTML = `<div class="menu-state">Could not load this model family.</div>`;
  }
}

function pickerModeHeader(active) {
  return `
    <div class="picker-mode" role="tablist" aria-label="Input method">
      <button type="button" class="${active === "standard" ? "active" : ""}" data-picker-standard>Type search</button>
      <button type="button" class="${active === "guided" ? "active" : ""}" data-picker-guided>Guided pick</button>
    </div>
  `;
}

function pickerButton(type, label, value, active = false) {
  return `
    <button type="button" class="picker-chip ${active ? "active" : ""}" data-picker-${type}="${escapeHtml(value)}">
      ${escapeHtml(label)}
    </button>
  `;
}

function wirePicker(field) {
  menus[field].querySelector("[data-picker-standard]")?.addEventListener("click", () => {
    menus[field].innerHTML = `<div class="menu-state">Start typing a model name to search Versus.</div>`;
  });
  menus[field].querySelector("[data-picker-guided]")?.addEventListener("click", () => renderPickerStart(field));
  menus[field].querySelectorAll("[data-picker-brand]").forEach((button) => {
    button.addEventListener("click", () => renderPickerSeries(field, button.dataset.pickerBrand));
  });
  menus[field].querySelectorAll("[data-picker-series]").forEach((button) => {
    button.addEventListener("click", () => renderPickerModels(field, button.dataset.pickerSeries, button.textContent.trim()));
  });
  menus[field].querySelector("[data-picker-reset]")?.addEventListener("click", () => renderPickerStart(field));
}

function menuItemsHtml(items) {
  return items
    .map(
      (item) => `
        <button class="menu-item" type="button" data-slug="${item.slug}">
          <img src="${item.image}" alt="" loading="lazy" />
          <span>
            <strong>${escapeHtml(item.name)}</strong>
            <small>${itemTypeLabel(item.category)} - ${item.releaseDate} - ${item.score || "N/A"} pts</small>
          </span>
        </button>
      `
    )
    .join("");
}

function wireMenuItems(field, items) {
  menus[field].querySelectorAll(".menu-item").forEach((button, index) => {
    button.addEventListener("click", () => {
      selected[field] = items[index];
      inputs[field].value = items[index].name;
      menus[field].classList.remove("open");
      updateCompareState();
      updateRecommendState();
    });
  });
}

function guideData(category) {
  if (category === "camera_lens") {
    return [
      {
        brand: "Canon",
        series: [
          ["RF mirrorless", "Canon RF lens"],
          ["RF-S APS-C", "Canon RF-S lens"],
          ["EF DSLR", "Canon EF lens"],
          ["EF-S APS-C", "Canon EF-S lens"],
          ["L series", "Canon L lens"],
          ["Macro", "Canon macro lens"],
          ["Prime", "Canon 50mm lens"],
          ["Zoom", "Canon 24-105mm lens"],
          ["Telephoto", "Canon 70-200mm lens"]
        ]
      },
      {
        brand: "Nikon",
        series: [
          ["Z mirrorless", "Nikon Z lens"],
          ["Nikkor Z S-Line", "Nikkor Z S lens"],
          ["F mount", "Nikon F lens"],
          ["AF-S", "Nikon AF-S lens"],
          ["DX", "Nikon DX lens"],
          ["Macro", "Nikon Micro lens"],
          ["Prime", "Nikon 50mm lens"],
          ["Zoom", "Nikon 24-70mm lens"],
          ["Telephoto", "Nikon 70-200mm lens"]
        ]
      },
      {
        brand: "Sony",
        series: [
          ["FE full-frame", "Sony FE lens"],
          ["E APS-C", "Sony E lens"],
          ["G Master", "Sony GM lens"],
          ["G series", "Sony G lens"],
          ["Zeiss", "Sony Zeiss lens"],
          ["Macro", "Sony macro lens"],
          ["Prime", "Sony 50mm lens"],
          ["Zoom", "Sony 24-105mm lens"],
          ["Telephoto", "Sony 70-200mm lens"]
        ]
      },
      {
        brand: "Fujifilm",
        series: [
          ["XF", "Fujifilm XF lens"],
          ["XC", "Fujifilm XC lens"],
          ["GF medium format", "Fujifilm GF lens"],
          ["R WR", "Fujifilm WR lens"],
          ["Macro", "Fujifilm macro lens"],
          ["Prime", "Fujifilm 35mm lens"],
          ["Zoom", "Fujifilm 16-55mm lens"],
          ["Telephoto", "Fujifilm 50-140mm lens"]
        ]
      }
    ].map(normalizeGuide);
  }

  return [
    {
      brand: "Canon",
      series: [
        ["EOS R mirrorless", "Canon EOS R"],
        ["EOS M mirrorless", "Canon EOS M"],
        ["Rebel / EOS entry DSLR", "Canon EOS Rebel"],
        ["EOS 1D pro DSLR", "Canon EOS 1D"],
        ["EOS 5D full-frame DSLR", "Canon EOS 5D"],
        ["EOS 6D full-frame DSLR", "Canon EOS 6D"],
        ["EOS 7D APS-C DSLR", "Canon EOS 7D"],
        ["EOS two-digit DSLR", "Canon EOS 90D"],
        ["EOS three/four-digit DSLR", "Canon EOS 250D"],
        ["PowerShot compact", "Canon PowerShot"],
        ["IXUS compact", "Canon IXUS"]
      ]
    },
    {
      brand: "Nikon",
      series: [
        ["Z mirrorless", "Nikon Z"],
        ["D3xxx entry DSLR", "Nikon D3"],
        ["D5xxx enthusiast DSLR", "Nikon D5"],
        ["D7xxx advanced DSLR", "Nikon D7"],
        ["D500 APS-C pro DSLR", "Nikon D500"],
        ["D6xx full-frame DSLR", "Nikon D6"],
        ["D7xx full-frame DSLR", "Nikon D7"],
        ["D8xx high-res DSLR", "Nikon D8"],
        ["D single-digit pro DSLR", "Nikon D6"],
        ["Coolpix compact/bridge", "Nikon Coolpix"],
        ["Nikon 1 mirrorless", "Nikon 1"]
      ]
    },
    {
      brand: "Sony",
      series: [
        ["Alpha a7 full-frame", "Sony Alpha 7"],
        ["Alpha a7R high-res", "Sony a7R"],
        ["Alpha a7S video", "Sony a7S"],
        ["Alpha a9 sports", "Sony Alpha 9"],
        ["Alpha a1 flagship", "Sony Alpha 1"],
        ["A6xxx APS-C", "Sony A6"],
        ["A5xxx APS-C", "Sony A5"],
        ["ZV creator", "Sony ZV"],
        ["FX cinema", "Sony FX"],
        ["RX compact", "Sony RX"],
        ["NEX mirrorless", "Sony NEX"]
      ]
    },
    {
      brand: "Fujifilm",
      series: [
        ["X-T", "Fujifilm X-T"],
        ["X-H", "Fujifilm X-H"],
        ["X-S", "Fujifilm X-S"],
        ["X-Pro", "Fujifilm X-Pro"],
        ["X-E", "Fujifilm X-E"],
        ["X-A", "Fujifilm X-A"],
        ["X100 compact", "Fujifilm X100"],
        ["GFX medium format", "Fujifilm GFX"],
        ["FinePix compact", "Fujifilm FinePix"]
      ]
    }
  ].map(normalizeGuide);
}

function normalizeGuide(brand) {
  return {
    brand: brand.brand,
    series: brand.series.map(([label, query]) => ({ label, query }))
  };
}

async function compare() {
  if (!results) return;
  setStatus("Gathering Versus data and sample images...");
  results.classList.add("hidden");

  try {
    const params = new URLSearchParams({
      left: selected.left.slug,
      right: selected.right.slug,
      mode: compareMode,
      category: compareMode === "lens" ? "camera_lens" : "camera"
    });
    if (compareMode === "kit") {
      if (selected.leftLens) params.set("leftLens", selected.leftLens.slug);
      if (selected.rightLens) params.set("rightLens", selected.rightLens.slug);
    }
    const response = await fetch(`/api/compare?${params}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || data.error);
    renderResults(data);
    updateShareUrl(params);
    setStatus("");
  } catch (error) {
    setStatus(error.message || "Comparison failed.");
  }
}

function renderResults(data) {
  currentData = data;
  sampleState = { side: 0, index: 0 };
  const [left, right] = data.cameras;
  document.querySelector("#comparisonTitle").textContent =
    data.comparison.title || `${left.name} vs ${right.name}`;
  document.querySelector("#comparisonDescription").textContent = data.comparison.description;
  document.querySelector("#versusLink").href = data.source.versus;
  document.querySelector("#versusLink").textContent = "Open source page";
  document.querySelector("#verdict").textContent = data.verdict;

  document.querySelector("#comparisonBoard").innerHTML = comparisonBoard(data);
  document.querySelector("#rivals").innerHTML = data.cameras.map(rivalBlock).join("");
  renderUseCaseTools();
  renderCompatibility(data.compatibility || []);
  renderSampleDock();

  results.classList.remove("hidden");
  results.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function recommendAlternatives() {
  if (!selected.recItem || !recommendations) return;
  recommendations.classList.add("hidden");
  setRecommendStatus("Finding nearby alternatives...");

  try {
    const params = new URLSearchParams({
      item: selected.recItem.slug,
      category: recTypeInput?.value === "camera_lens" ? "camera_lens" : "camera",
      budget: document.querySelector("#budgetInput")?.value || "",
      minScore: document.querySelector("#minScoreInput")?.value || "",
      mount: document.querySelector("#mountInput")?.value || ""
    });
    if (recTypeInput?.value === "kit" && selected.recLens) params.set("lens", selected.recLens.slug);
    const response = await fetch(`/api/alternatives?${params}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || data.error);
    renderRecommendations(data);
    setRecommendStatus("");
  } catch (error) {
    setRecommendStatus(error.message || "Could not find alternatives.");
  }
}

function renderRecommendations(data) {
  const groups = [
    ["Specs", data.groups.specs, "Highest Versus catalog score first."],
    ["Price", data.groups.price, "Closest to your budget or estimated lower cost."],
    ["Both", data.groups.both, "Blends spec score with estimated value."]
  ];
  recommendations.innerHTML = `
    <div class="assumption-note">${escapeHtml(data.assumptions.price)}</div>
    <div class="recommendation-grid">
      ${groups.map(([title, items, note]) => recommendationGroup(title, items, note)).join("")}
    </div>
  `;
  recommendations.classList.remove("hidden");
}

function recommendationGroup(title, items, note) {
  return `
    <section class="recommend-group">
      <div class="group-head">
        <h3>${title}</h3>
        <p>${escapeHtml(note)}</p>
      </div>
      <div class="alt-list">
        ${items.length ? items.map(alternativeCard).join("") : `<p class="muted">No matching alternatives found.</p>`}
      </div>
    </section>
  `;
}

function alternativeCard(item) {
  return `
    <a class="alt-card" href="${item.url}" target="_blank" rel="noreferrer">
      <img src="${item.image}" alt="" loading="lazy" />
      <span>
        <strong>${escapeHtml(item.name)}</strong>
        <small>${escapeHtml(item.mount || "Unknown mount")} - ${item.score || "N/A"} pts - est. $${formatNumber(item.estimatedPrice)}</small>
        <em>${escapeHtml(item.reason || "")}</em>
      </span>
    </a>
  `;
}

function comparisonBoard(data) {
  const [left, right] = data.cameras;
  return `
    <div class="duel-cameras">
      ${cameraHero(left, 0, data.comparison.scores[0], data.mode)}
      ${cameraHero(right, 1, data.comparison.scores[1], data.mode)}
    </div>
    <div class="duel-rows">
      ${data.comparison.practical.map((row) => duelRow(row)).join("")}
    </div>
  `;
}

function cameraHero(camera, index, comparisonScore, mode) {
  const score = comparisonScore || camera.score || "N/A";
  const side = index === 0 ? "left" : "right";
  const itemLabel = mode === "lens" ? "Lens" : mode === "kit" ? "Kit" : "Camera";
  const kitNote = camera.selectedLens
    ? `<p class="kit-note">${camera.kitResolved ? "Matched Versus kit" : "Using camera body fallback"}: ${escapeHtml(camera.selectedLens.name)}</p>`
    : "";
  return `
    <article class="camera-hero ${side}">
      <div class="card-top">
        <span>${itemLabel} ${index + 1}</span>
        <a href="${camera.url}" target="_blank" rel="noreferrer">Versus</a>
      </div>
      <div class="score-orb ${side}" aria-label="Versus score ${score}">
        <strong>${score}</strong>
        <span>points</span>
      </div>
      <div class="camera-visual">
        <img src="${camera.image}" alt="${escapeHtml(camera.name)}" />
      </div>
      <h3>${escapeHtml(camera.name)}</h3>
      ${kitNote}
      <dl>
        <div><dt>Catalog points</dt><dd>${camera.score || "N/A"}</dd></div>
        <div><dt>Release</dt><dd>${camera.releaseDate}</dd></div>
      </dl>
    </article>
  `;
}

function renderUseCaseTools() {
  if (!currentData) return;
  const controls = document.querySelector("#useCaseControls");
  if (!controls) return;
  controls.innerHTML = ["portrait", "video", "travel", "action", "value"]
    .map((name) => `
      <label class="use-slider">
        <span>${name}</span>
        <input type="range" min="0" max="5" value="${name === "value" ? 2 : 3}" data-use-case="${name}" />
      </label>
    `)
    .join("");
  controls.querySelectorAll("input").forEach((input) => input.addEventListener("input", updateUseCaseScore));
  updateUseCaseScore();
}

function updateUseCaseScore() {
  if (!currentData) return;
  const weights = Object.fromEntries(
    [...document.querySelectorAll("[data-use-case]")].map((input) => [input.dataset.useCase, Number(input.value)])
  );
  const scores = scoreUseCases(currentData, weights);
  const [left, right] = currentData.cameras;
  const winner = scores.left === scores.right ? "Tie" : scores.left > scores.right ? left.name : right.name;
  const result = document.querySelector("#useCaseResult");
  if (!result) return;
  result.innerHTML = `
    <div><strong>${escapeHtml(left.name)}</strong><span>${Math.round(scores.left)} fit points</span></div>
    <div><strong>${escapeHtml(right.name)}</strong><span>${Math.round(scores.right)} fit points</span></div>
    <p>${escapeHtml(winner)} ${winner === "Tie" ? "for this weighting." : "fits this weighting best."}</p>
  `;
}

function scoreUseCases(data, weights) {
  const totals = { left: 0, right: 0 };
  const keywordWeights = {
    portrait: ["megapixels", "sensor", "iso", "dynamic", "lens", "aperture"],
    video: ["video", "movie", "bitrate", "microphone", "hdr"],
    travel: ["weight", "volume", "battery", "size"],
    action: ["autofocus", "focus", "continuous", "burst", "shutter"],
    value: ["versus score", "release freshness"]
  };

  for (const row of data.comparison.practical) {
    const text = `${row.label} ${row.detail || ""}`.toLowerCase();
    const rowWeight = Object.entries(keywordWeights).reduce((sum, [key, words]) => {
      return sum + (words.some((word) => text.includes(word)) ? weights[key] || 0 : 0);
    }, 0);
    if (!rowWeight) continue;
    if (row.winner === "left") totals.left += rowWeight * 10;
    if (row.winner === "right") totals.right += rowWeight * 10;
    if (row.winner === "tie") {
      totals.left += rowWeight * 5;
      totals.right += rowWeight * 5;
    }
  }

  const leftPrice = Number(priceInputs.left?.value || 0);
  const rightPrice = Number(priceInputs.right?.value || 0);
  if (weights.value && leftPrice && rightPrice) {
    if (leftPrice < rightPrice) totals.left += weights.value * 18;
    if (rightPrice < leftPrice) totals.right += weights.value * 18;
  }
  return totals;
}

function renderCompatibility(notes) {
  const box = document.querySelector("#compatibilityNotes");
  if (!box) return;
  const filtered = notes.filter(Boolean);
  box.innerHTML = filtered.length
    ? filtered.map((note) => `<p class="compat-${note.level}">${escapeHtml(note.text)}</p>`).join("")
    : "";
}

function duelRow(row) {
  const winner = row.winner || "none";
  const detail = row.detail ? `<span class="row-detail">${escapeHtml(row.detail)}</span>` : "";
  return `
    <div class="board-row winner-${winner}">
      <div class="board-value left-value">${escapeHtml(row.left || "N/A")}</div>
      <div class="board-criterion">
        <strong>${escapeHtml(row.label)}</strong>
        ${detail}
        <small>${escapeHtml(row.note || "")}</small>
      </div>
      <div class="board-value right-value">${escapeHtml(row.right || "N/A")}</div>
    </div>
  `;
}

function rivalBlock(camera) {
  const rivals = camera.suggestions.length
    ? camera.suggestions
        .map(
          (rival) => `
            <a class="rival" href="https://versus.com/en/${rival.slug}" target="_blank" rel="noreferrer">
              <img src="${rival.image}" alt="" loading="lazy" />
              <span>${escapeHtml(rival.name)}</span>
            </a>
          `
        )
        .join("")
    : `<p class="muted">No nearby rivals returned.</p>`;

  return `<div><h4>${escapeHtml(camera.name)}</h4><div class="rival-list">${rivals}</div></div>`;
}

function renderSampleDock() {
  if (!currentData) return;
  const camera = currentData.cameras[sampleState.side];
  const other = currentData.cameras[sampleState.side === 0 ? 1 : 0];
  document.querySelector("#sampleHeading").textContent = `${camera.name} sample images`;
  document.querySelector("#sampleImages").innerHTML = `
    <div class="sample-toolbar">
      <div class="sample-switch">
        <button type="button" class="${sampleState.side === 0 ? "active" : ""}" data-sample-side="0">${escapeHtml(currentData.cameras[0].name)}</button>
        <button type="button" class="${sampleState.side === 1 ? "active" : ""}" data-sample-side="1">${escapeHtml(currentData.cameras[1].name)}</button>
      </div>
      <button type="button" data-download-all>Download all shown</button>
    </div>
    <div class="sample-carousel">
      <button class="sample-arrow" type="button" data-sample-scroll="-1" aria-label="Scroll samples left">&lsaquo;</button>
      <div class="sample-track">
        ${camera.samples.length ? camera.samples.map((sample, index) => sampleThumb(sample, index)).join("") : `<p class="muted">No public-feed samples found for this model.</p>`}
      </div>
      <button class="sample-arrow" type="button" data-sample-scroll="1" aria-label="Scroll samples right">&rsaquo;</button>
    </div>
    <p class="sample-hint">Switch to ${escapeHtml(other.name)} from here or inside the image viewer.</p>
  `;
}

function sampleThumb(sample, index) {
  return `
    <button class="sample" type="button" data-sample-index="${index}">
      <img src="${sample.image}" alt="${escapeHtml(sample.title)}" loading="lazy" />
      <span>${escapeHtml(sample.author)}</span>
    </button>
  `;
}

document.querySelector("#sampleImages")?.addEventListener("click", (event) => {
  const sideButton = event.target.closest("[data-sample-side]");
  if (sideButton) {
    sampleState.side = Number(sideButton.dataset.sampleSide);
    sampleState.index = 0;
    renderSampleDock();
    return;
  }

  const scrollButton = event.target.closest("[data-sample-scroll]");
  if (scrollButton) {
    const track = document.querySelector(".sample-track");
    const direction = Number(scrollButton.dataset.sampleScroll);
    track?.scrollBy({ left: direction * Math.max(260, track.clientWidth * 0.7), behavior: "smooth" });
    return;
  }

  if (event.target.closest("[data-download-all]")) {
    downloadAllCurrentSamples();
    return;
  }

  const sample = event.target.closest(".sample");
  if (!sample || !currentData) return;
  event.preventDefault();
  const image = sample.querySelector("img");
  sampleState.index = Number(sample.dataset.sampleIndex);
  openLightbox(image, sampleState.side, sampleState.index);
});

function openLightbox(sourceImage, side, index) {
  if (!sourceImage || activeLightbox) return;

  const sample = getSample(side, index);
  if (!sample) return;

  const rect = sourceImage.getBoundingClientRect();
  const ratio = sourceImage.naturalWidth && sourceImage.naturalHeight
    ? sourceImage.naturalWidth / sourceImage.naturalHeight
    : rect.width / rect.height || 4 / 3;
  const final = centeredImageRect(ratio);
  const backdrop = document.createElement("div");
  const stage = document.createElement("div");
  const tools = document.createElement("div");
  const image = document.createElement("img");
  const caption = document.createElement("a");
  const closeButton = document.createElement("button");

  backdrop.className = "image-backdrop";
  stage.className = "image-stage";
  tools.className = "image-tools";
  image.className = "image-stage-img";
  image.src = largeFlickrImage(sample.image);
  image.alt = sourceImage.alt || "Sample image";
  image.onerror = () => {
    image.onerror = null;
    image.src = sourceImage.src;
  };
  caption.className = "image-caption";
  caption.href = sample.link;
  caption.target = "_blank";
  caption.rel = "noreferrer";
  caption.textContent = `${currentData.cameras[side].name} - ${sample.author}`;
  closeButton.className = "image-close";
  closeButton.type = "button";
  closeButton.setAttribute("aria-label", "Close image viewer");
  closeButton.textContent = "x";
  tools.innerHTML = `
    <button type="button" data-viewer-side>${side === 0 ? "Show right camera" : "Show left camera"}</button>
    <button type="button" data-viewer-prev aria-label="Previous sample">&lsaquo;</button>
    <button type="button" data-viewer-next aria-label="Next sample">&rsaquo;</button>
    <button type="button" data-zoom-out aria-label="Zoom out">-</button>
    <button type="button" data-zoom-reset>100%</button>
    <button type="button" data-zoom-in aria-label="Zoom in">+</button>
    <button type="button" data-download-current>Download</button>
    <button type="button" data-download-viewed>Download all shown</button>
  `;

  stage.append(image, caption, tools, closeButton);
  document.body.append(backdrop, stage);
  document.body.classList.add("viewer-open");

  Object.assign(stage.style, rectStyle(rect));
  activeLightbox = { backdrop, stage, image, tools, sourceRect: rect, side, index, zoom: 1 };

  requestAnimationFrame(() => {
    backdrop.classList.add("open");
    stage.classList.add("open");
    Object.assign(stage.style, rectStyle(final));
  });

  backdrop.addEventListener("click", closeLightbox);
  closeButton.addEventListener("click", closeLightbox);
  tools.addEventListener("click", handleLightboxTool);
  image.addEventListener("wheel", (event) => {
    event.preventDefault();
    zoomLightbox(event.deltaY > 0 ? -0.15 : 0.15);
  }, { passive: false });
}

function closeLightbox() {
  if (!activeLightbox) return;
  const { backdrop, stage, sourceRect } = activeLightbox;
  backdrop.classList.remove("open");
  stage.classList.remove("open");
  Object.assign(stage.style, rectStyle(sourceRect));
  document.body.classList.remove("viewer-open");

  const cleanup = () => {
    backdrop.remove();
    stage.remove();
    activeLightbox = null;
  };
  stage.addEventListener("transitionend", cleanup, { once: true });
  setTimeout(cleanup, 450);
}

function handleLightboxTool(event) {
  if (event.target.closest("[data-viewer-side]")) return switchLightboxSide();
  if (event.target.closest("[data-viewer-prev]")) return showLightboxOffset(-1);
  if (event.target.closest("[data-viewer-next]")) return showLightboxOffset(1);
  if (event.target.closest("[data-zoom-in]")) return zoomLightbox(0.2);
  if (event.target.closest("[data-zoom-out]")) return zoomLightbox(-0.2);
  if (event.target.closest("[data-zoom-reset]")) return setLightboxZoom(1);
  if (event.target.closest("[data-download-current]")) return downloadSample(activeLightbox.side, activeLightbox.index);
  if (event.target.closest("[data-download-viewed]")) return downloadAllCurrentSamples(activeLightbox.side);
}

function showLightboxOffset(offset) {
  if (!activeLightbox) return;
  const samples = currentData.cameras[activeLightbox.side].samples;
  const nextIndex = (activeLightbox.index + offset + samples.length) % samples.length;
  setLightboxImage(activeLightbox.side, nextIndex);
}

function switchLightboxSide() {
  if (!activeLightbox) return;
  const nextSide = activeLightbox.side === 0 ? 1 : 0;
  setLightboxImage(nextSide, Math.min(activeLightbox.index, currentData.cameras[nextSide].samples.length - 1));
}

function setLightboxImage(side, index) {
  const sample = getSample(side, index);
  if (!activeLightbox || !sample) return;
  activeLightbox.side = side;
  activeLightbox.index = index;
  activeLightbox.image.src = largeFlickrImage(sample.image);
  activeLightbox.image.alt = sample.title || "Sample image";
  activeLightbox.stage.querySelector(".image-caption").textContent = `${currentData.cameras[side].name} - ${sample.author}`;
  activeLightbox.stage.querySelector("[data-viewer-side]").textContent = side === 0 ? "Show right camera" : "Show left camera";
  setLightboxZoom(1);
  sampleState = { side, index };
  renderSampleDock();
}

function zoomLightbox(delta) {
  if (!activeLightbox) return;
  setLightboxZoom(activeLightbox.zoom + delta);
}

function setLightboxZoom(value) {
  if (!activeLightbox) return;
  activeLightbox.zoom = Math.min(3, Math.max(0.6, value));
  activeLightbox.image.style.transform = `scale(${activeLightbox.zoom})`;
  activeLightbox.tools.querySelector("[data-zoom-reset]").textContent = `${Math.round(activeLightbox.zoom * 100)}%`;
}

function getSample(side, index) {
  return currentData?.cameras?.[side]?.samples?.[index] || null;
}

function downloadSample(side, index) {
  const sample = getSample(side, index);
  if (!sample) return;
  downloadUrl(largeFlickrImage(sample.image), `${currentData.cameras[side].slug || "camera"}-${index + 1}.jpg`);
}

function downloadAllCurrentSamples(side = sampleState.side) {
  const samples = currentData?.cameras?.[side]?.samples || [];
  samples.forEach((_, index) => setTimeout(() => downloadSample(side, index), index * 180));
}

function downloadUrl(url, filename) {
  const link = document.createElement("a");
  link.href = `/api/download-image?url=${encodeURIComponent(url)}`;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
}

function centeredImageRect(ratio) {
  const maxWidth = window.innerWidth * 0.9;
  const maxHeight = window.innerHeight * 0.86;
  let width = Math.min(maxWidth, 1160);
  let height = width / ratio;
  if (height > maxHeight) {
    height = maxHeight;
    width = height * ratio;
  }

  return {
    left: (window.innerWidth - width) / 2,
    top: (window.innerHeight - height) / 2,
    width,
    height
  };
}

function rectStyle(rect) {
  return {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`
  };
}

function largeFlickrImage(src) {
  return src.replace(/_m(\.[a-z]+)$/i, "_b$1");
}

function updateCompareState() {
  if (!compareBtn) return;
  const missingMain = !selected.left || !selected.right;
  const sameMain = selected.left?.slug === selected.right?.slug;
  const lensTextWithoutSelection =
    compareMode === "kit" &&
    ((inputs.leftLens.value.trim() && !selected.leftLens) || (inputs.rightLens.value.trim() && !selected.rightLens));
  compareBtn.disabled = missingMain || sameMain || lensTextWithoutSelection;
  if (addShortlistBtn) addShortlistBtn.disabled = !selected.left && !selected.right && !selected.leftLens && !selected.rightLens;
}

function updateRecommendState() {
  if (!recommendBtn) return;
  const needsLens = recTypeInput?.value === "kit" && inputs.recLens?.value.trim() && !selected.recLens;
  recommendBtn.disabled = !selected.recItem || needsLens;
}

function setStatus(message) {
  if (!statusBox) return;
  statusBox.textContent = message;
  statusBox.classList.toggle("hidden", !message);
}

function setRecommendStatus(message) {
  if (!recommendStatus) return;
  recommendStatus.textContent = message;
  recommendStatus.classList.toggle("hidden", !message);
}

function debounce(callback, delay) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => callback(...args), delay);
  };
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => {
    const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return map[char];
  });
}

function itemTypeLabel(category) {
  return category === "camera_lens" ? "Lens" : "Camera";
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function updateShareUrl(params) {
  const share = new URLSearchParams(params);
  if (priceInputs.left?.value) share.set("leftPrice", priceInputs.left.value);
  if (priceInputs.right?.value) share.set("rightPrice", priceInputs.right.value);
  history.replaceState(null, "", `${location.pathname}?${share}`);
}

async function loadSharedComparison() {
  const params = new URLSearchParams(location.search);
  if (!params.has("left") || !params.has("right")) return;
  compareMode = params.get("mode") || "body";
  if (priceInputs.left) priceInputs.left.value = params.get("leftPrice") || "";
  if (priceInputs.right) priceInputs.right.value = params.get("rightPrice") || "";
  setCompareMode(compareMode);
  setStatus("Loading shared comparison...");
  try {
    const response = await fetch(`/api/compare?${params}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || data.error);
    selected.left = data.cameras[0];
    selected.right = data.cameras[1];
    inputs.left.value = data.cameras[0].name;
    inputs.right.value = data.cameras[1].name;
    renderResults(data);
    setStatus("");
  } catch (error) {
    setStatus(error.message || "Could not load shared comparison.");
  }
}

async function copyComparisonLink() {
  if (!copyLinkBtn) return;
  const link = location.href;
  await navigator.clipboard?.writeText(link).catch(() => {});
  copyLinkBtn.textContent = "Link copied";
  setTimeout(() => {
    copyLinkBtn.textContent = "Copy comparison link";
  }, 1400);
}

function addSelectedToShortlist() {
  for (const key of ["left", "right", "leftLens", "rightLens"]) {
    if (!selected[key]) continue;
    if (!shortlist.some((item) => item.slug === selected[key].slug)) shortlist.push(selected[key]);
  }
  writeShortlist();
  renderShortlist();
}

function renderShortlist() {
  if (!shortlistBox) return;
  shortlistBox.innerHTML = `
    <div class="shortlist-head">
      <strong>Shortlist</strong>
      <button type="button" data-clear-shortlist>Clear</button>
    </div>
    <div class="shortlist-items">
      ${shortlist.length ? shortlist.map((item) => `
        <button type="button" data-shortlist-slug="${item.slug}">
          <span>${escapeHtml(item.name)}</span>
          <small>${itemTypeLabel(item.category)} - ${item.score || "N/A"} pts</small>
        </button>
      `).join("") : `<p class="muted">Add cameras or lenses from the picker.</p>`}
    </div>
  `;
}

shortlistBox?.addEventListener("click", (event) => {
  if (event.target.closest("[data-clear-shortlist]")) {
    shortlist.splice(0);
    writeShortlist();
    renderShortlist();
    return;
  }
  const itemButton = event.target.closest("[data-shortlist-slug]");
  if (!itemButton) return;
  const item = shortlist.find((entry) => entry.slug === itemButton.dataset.shortlistSlug);
  if (!item) return;
  selected.recItem = item;
  if (!recTypeInput || !inputs.recItem) {
    location.href = "/alternatives.html";
    return;
  }
  recTypeInput.value = item.category === "camera_lens" ? "camera_lens" : "camera";
  document.querySelector(".rec-lens-field")?.classList.add("hidden");
  inputs.recItem.value = item.name;
  updateRecommendState();
  document.querySelector(".finder-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
});

function readShortlist() {
  try {
    return JSON.parse(localStorage.getItem("campare-shortlist") || "[]");
  } catch {
    return [];
  }
}

function writeShortlist() {
  localStorage.setItem("campare-shortlist", JSON.stringify(shortlist.slice(0, 12)));
}
