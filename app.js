const $ = id => document.getElementById(id);
const offlineEdition = document.documentElement.dataset.edition === "offline";
const quantityFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const storageKey = "grimoire-mvp-favoris";
const pageSize = 50;
let favorites = new Set();
let onlyFavorites = false;
let entries = [];
let hasNext = false;
let searchRequest;
let detailRequest;
let pendingSearch;
let searching = false;
let active;
let portions;
let stepIndex = 0;
const checked = new Set();
const timers = new Map();
const announce = message => { $("announcement").textContent = message; };

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  if (!Array.isArray(saved)) throw new TypeError("Liste de favoris invalide");
  favorites = new Set(saved);
} catch (error) {
  console.warn("Favoris locaux indisponibles.", error);
  announce("Les favoris enregistrés sont indisponibles.");
}

const keyStorage = "grimoire-cle-ia";
const providerStorage = "grimoire-fournisseur-ia";

function storedValue(name) {
  try {
    return localStorage.getItem(name) ?? "";
  } catch {
    return "";
  }
}

async function get(path, signal, translate = false) {
  if (offlineEdition) {
    const { catalogRequest } = await import("./offline.js");
    return catalogRequest(path, signal);
  }
  const headers = {};
  const key = translate ? storedValue(keyStorage) : "";
  if (key) {
    headers["X-LLM-API-Key"] = key;
    headers["X-LLM-Provider"] = storedValue(providerStorage) || "gemini";
  }
  const response = await fetch(path, { signal, cache: "no-store", headers });
  if (!response.ok) {
    let message = `Erreur du serveur (${response.status}).`;
    if (response.headers.get("content-type")?.includes("application/json")) {
      const { detail } = await response.json();
      if (typeof detail === "string") message = detail;
    }
    throw new Error(message);
  }
  return response.json();
}

function element(tag, value) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  return node;
}

function renderResults() {
  if (searching) return;
  const shown = onlyFavorites ? entries.filter(entry => favorites.has(entry.id)) : entries;
  $("results").replaceChildren(...shown.map(entry => {
    const item = element("li");
    const button = element("button");
    button.type = "button";
    if (entry.id === active?.id) button.setAttribute("aria-current", "true");
    const badge = element("small", entry.is_translated ? "Fiche en français"
      : offlineEdition ? "Version originale (anglais)" : "Traduction à l’ouverture");
    badge.className = entry.is_translated ? "badge" : "badge pending";
    button.append(element("strong", entry.title_fr), element("div", entry.country), badge);
    button.addEventListener("click", () => openRecipe(entry));
    item.append(button);
    return item;
  }));
  $("catalog-status").textContent = shown.length ? `${shown.length} fiche${shown.length === 1 ? "" : "s"} affichée${shown.length === 1 ? "" : "s"}.`
    : onlyFavorites ? "Aucun favori dans ces résultats." : "Aucune recette trouvée.";
  $("more-results").hidden = !hasNext;
}

async function loadResults(append = false) {
  searchRequest?.abort();
  const request = new AbortController();
  searchRequest = request;
  searching = true;
  $("more-results").disabled = true;
  $("catalog-status").textContent = "Recherche en cours…";
  if (!append) {
    entries = [];
    $("results").replaceChildren();
    $("more-results").hidden = true;
  }
  const params = new URLSearchParams({
    q: $("query").value, country: $("country").value, limit: pageSize, offset: append ? entries.length : 0,
  });
  if ($("max-time").value) params.set("max_time", $("max-time").value);
  try {
    const page = await get(`/api/recipes?${params}`, request.signal);
    if (searchRequest !== request || request.signal.aborted) return;
    const updated = page.map(entry => entry.id === active?.id && active.is_translated ? { ...entry, is_translated: true } : entry);
    entries = append ? [...entries, ...updated] : updated;
    hasNext = page.length === pageSize;
    searching = false;
    renderResults();
  } catch (error) {
    if (request.signal.aborted) return;
    $("catalog-status").textContent = `Recherche indisponible : ${error.message}`;
  } finally {
    if (searchRequest === request) {
      searching = false;
      $("more-results").disabled = false;
    }
  }
}

async function openRecipe(summary) {
  detailRequest?.abort();
  const request = new AbortController();
  detailRequest = request;
  $("recipe").hidden = true;
  $("recipe-status").textContent = summary.is_translated || offlineEdition
    ? "Ouverture de la fiche…" : "Traduction de la recette en cours…";
  try {
    const recipe = await get(`/api/recipes/${encodeURIComponent(summary.id)}`, request.signal, !summary.is_translated);
    if (request.signal.aborted) return;
    active = recipe;
    portions = recipe.servings;
    stepIndex = 0;
    checked.clear();
    entries = entries.map(entry => entry.id === recipe.id ? { ...entry, is_translated: recipe.is_translated } : entry);
    renderResults();
    renderRecipe();
    $("recipe-status").textContent = "";
    $("recipe-title").focus();
  } catch (error) {
    if (!request.signal.aborted) $("recipe-status").textContent = `Impossible d’ouvrir cette fiche : ${error.message}`;
  }
}

function renderBookmark() {
  const saved = favorites.has(active.id);
  $("bookmark").textContent = saved ? "★" : "☆";
  $("bookmark").setAttribute("aria-pressed", saved);
  $("bookmark").title = saved ? "Retirer des favoris" : "Ajouter aux favoris";
}

function ingredientText(ingredient) {
  if (typeof ingredient.quantity !== "number") return ingredient.name;
  const amount = ingredient.quantity * portions / active.servings;
  return `${quantityFormat.format(amount)}\u00a0${ingredient.unit} · ${ingredient.name}`;
}

function renderIngredients() {
  $("servings").value = `${portions} ${portions === 1 ? "convive" : "convives"}`;
  const scalable = active.ingredients.some(entry => typeof entry.quantity === "number");
  $("less").disabled = !scalable || portions <= 1;
  $("more").disabled = !scalable || portions >= 20;
  $("ingredients").replaceChildren(...active.ingredients.map(entry => {
    const item = element("li");
    const label = element("label");
    const input = element("input");
    input.type = "checkbox";
    input.checked = checked.has(entry.name);
    input.addEventListener("change", () => {
      if (input.checked) checked.add(entry.name);
      else checked.delete(entry.name);
    });
    label.append(input, element("span", ingredientText(entry)));
    item.append(label);
    return item;
  }));
}

function renderRecipe() {
  $("recipe").hidden = false;
  $("recipe-title").textContent = active.title_fr;
  $("origin").textContent = `${active.country} · ${active.category}`;
  $("fallback-notice").textContent = active.fallback ? active.notice : "";
  $("fallback-notice").hidden = !active.fallback;
  const cooking = active.cook_time_min ? ` · ${active.cook_time_min} min de cuisson` : " · sans cuisson";
  const resting = active.rest_time_min ? ` · ${active.rest_time_min} min de repos` : "";
  $("recipe-meta").textContent = active.provenance.imported_at
    ? "Temps de préparation et de cuisson non renseignés."
    : `${active.prep_time_min} min de préparation${resting}${cooking}`;
  renderProvenance(active.provenance);
  const image = $("recipe-image");
  image.hidden = !active.image_url;
  if (active.image_url) image.src = active.image_url;
  else image.removeAttribute("src");
  $("method").replaceChildren(...active.steps.map(step => element("li", step.instruction)));
  renderBookmark();
  renderIngredients();
}

function renderProvenance(provenance = {}) {
  const panel = $("provenance");
  panel.hidden = false;
  for (const id of ["provenance-source", "provenance-author", "provenance-changes", "provenance-license"]) {
    $(id).replaceChildren();
    $(id).hidden = true;
  }
  if (provenance.kind !== "adapted") {
    $("provenance-title").textContent = "Origine de la fiche";
    $("provenance-source").textContent = "Recette rédigée pour le MVP, sans source de texte externe.";
    $("provenance-source").hidden = false;
    return;
  }

  $("provenance-title").textContent = "Provenance et licence";
  const sourceUrl = safeHttpsUrl(provenance.source_url);
  if (sourceUrl) {
    const link = element("a", provenance.source_title || "Consulter la source");
    link.href = sourceUrl;
    link.rel = "noopener noreferrer";
    link.target = "_blank";
    $("provenance-source").append("Source : ", link);
    $("provenance-source").hidden = false;
  }
  if (provenance.source_author) {
    $("provenance-author").textContent = `Attribution : ${provenance.source_author}`;
    $("provenance-author").hidden = false;
  }
  if (provenance.changes) {
    $("provenance-changes").textContent = `Modifications : ${provenance.changes}`;
    $("provenance-changes").hidden = false;
  }
  const termsUrl = safeHttpsUrl(provenance.usage_terms);
  const licenseUrl = provenance.license && safeHttpsUrl(provenance.license_url);
  if (termsUrl || licenseUrl) {
    const link = element("a", termsUrl ? "Conditions d’utilisation de la source" : provenance.license);
    link.href = termsUrl || licenseUrl;
    link.rel = "noopener noreferrer";
    link.target = "_blank";
    if (!termsUrl) $("provenance-license").append("Cette adaptation est partagée sous licence ");
    $("provenance-license").append(link, ".");
    $("provenance-license").hidden = false;
  }
}

function safeHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function roman(value) {
  if (value >= 4000) return String(value);
  const digits = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
    [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  return digits.map(([size, digit]) => {
    const count = Math.floor(value / size);
    value %= size;
    return digit.repeat(count);
  }).join("");
}

const current = () => active.steps[stepIndex];
const timerKey = () => `${active.id}:${stepIndex}`;
const remaining = timer => timer.end ? Math.max(0, timer.end - Date.now()) : timer.left;

function updateTimer() {
  if ($("chapter").hidden || $("timer").hidden) return;
  const timer = timers.get(timerKey());
  const seconds = Math.ceil((timer ? remaining(timer) : current().duration_min * 60000) / 1000);
  const minutes = Math.floor(seconds / 60);
  $("countdown").value = `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  $("timer-toggle").textContent = timer?.end ? "Pause" : timer && seconds > 0 ? "Reprendre" : "Lancer le minuteur";
  $("timer-reset").disabled = !timer;
}

function renderStep() {
  const step = current();
  const count = active.steps.length;
  const label = `Étape ${roman(stepIndex + 1)} sur ${roman(count)}`;
  $("step-title").textContent = `— ${label.toUpperCase()} —`;
  $("progress").max = count;
  $("progress").value = stepIndex + 1;
  $("progress").setAttribute("aria-valuetext", label);
  $("instruction").textContent = step.instruction;
  const names = new Set(step.step_ingredients);
  $("step-ingredients").replaceChildren(...active.ingredients.filter(entry => names.has(entry.name))
    .map(entry => element("li", ingredientText(entry))));
  $("no-ingredients").textContent = active.fallback || active.provenance.imported_at
    ? "Reportez-vous à la liste complète des ingrédients." : "Aucun ingrédient à ajouter.";
  $("no-ingredients").hidden = names.size > 0;
  $("timer").hidden = !step.duration_min;
  $("previous").disabled = stepIndex === 0;
  $("next").textContent = stepIndex + 1 === count ? "Terminer la recette ✓" : "Page suivante →";
  updateTimer();
  $("step-title").focus();
}

function closeChapter() {
  $("chapter").hidden = true;
  $("library").hidden = false;
  $("open-chapter").focus();
}

$("query").addEventListener("input", () => {
  clearTimeout(pendingSearch);
  searchRequest?.abort();
  pendingSearch = setTimeout(loadResults, 160);
});
$("country").addEventListener("change", () => { clearTimeout(pendingSearch); loadResults(); });
$("max-time").addEventListener("change", () => { clearTimeout(pendingSearch); loadResults(); });
$("random-recipe").addEventListener("click", async () => {
  const button = $("random-recipe");
  button.disabled = true;
  detailRequest?.abort();
  const request = new AbortController();
  detailRequest = request;
  $("recipe-status").textContent = "Tirage d’une recette…";
  try {
    const recipe = await get("/api/random-recipe", request.signal);
    if (!request.signal.aborted) await openRecipe(recipe);
  } catch (error) {
    if (!request.signal.aborted) $("recipe-status").textContent = `Tirage indisponible : ${error.message}`;
  } finally {
    button.disabled = false;
  }
});
$("more-results").addEventListener("click", () => { clearTimeout(pendingSearch); loadResults(true); });
$("favorites-tab").addEventListener("click", () => {
  onlyFavorites = !onlyFavorites;
  $("favorites-tab").setAttribute("aria-pressed", onlyFavorites);
  renderResults();
});
$("bookmark").addEventListener("click", () => {
  if (favorites.has(active.id)) favorites.delete(active.id);
  else favorites.add(active.id);
  renderBookmark();
  if (onlyFavorites) renderResults();
  try {
    localStorage.setItem(storageKey, JSON.stringify([...favorites]));
    announce(favorites.has(active.id) ? "Fiche ajoutée aux favoris." : "Fiche retirée des favoris.");
  } catch (error) {
    console.warn("Impossible de sauvegarder les favoris.", error);
    announce("Favori modifié pour cette visite ; sauvegarde locale indisponible.");
  }
});
for (const [id, delta] of [["less", -1], ["more", 1]]) {
  $(id).addEventListener("click", () => {
    portions += delta;
    renderIngredients();
    if ($(id).disabled) $(delta < 0 ? "more" : "less").focus();
  });
}
$("open-chapter").addEventListener("click", () => {
  $("chapter-recipe").textContent = active.title_fr;
  $("library").hidden = true;
  $("chapter").hidden = false;
  renderStep();
});
$("close-chapter").addEventListener("click", closeChapter);
$("previous").addEventListener("click", () => { stepIndex--; renderStep(); });
$("next").addEventListener("click", () => {
  if (stepIndex + 1 < active.steps.length) {
    stepIndex++;
    renderStep();
  } else {
    stepIndex = 0;
    closeChapter();
    announce("Recette terminée. Bon appétit !");
  }
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !$("chapter").hidden) closeChapter();
});
$("timer-toggle").addEventListener("click", () => {
  const key = timerKey();
  const timer = timers.get(key);
  if (timer?.end) {
    timer.left = remaining(timer);
    timer.end = 0;
  } else {
    const left = timer?.left || current().duration_min * 60000;
    timers.set(key, { end: Date.now() + left, left, title: active.title_fr, step: stepIndex + 1 });
  }
  updateTimer();
});
$("timer-reset").addEventListener("click", () => {
  timers.delete(timerKey());
  updateTimer();
  $("timer-toggle").focus();
});
setInterval(() => {
  for (const timer of timers.values()) {
    if (timer.end && remaining(timer) === 0) {
      timer.end = 0;
      timer.left = 0;
      announce(`Minuteur terminé : ${timer.title}, étape ${roman(timer.step)}.`);
    }
  }
  updateTimer();
}, 250);

function renderKeyButton() {
  const configured = Boolean(storedValue(keyStorage));
  $("key-button").classList.toggle("configured", configured);
  $("key-button").title = configured ? "Clé IA enregistrée — modifier ou effacer" : "Configurer une clé API pour la traduction";
}

function saveKey(key, provider) {
  try {
    if (key) {
      localStorage.setItem(keyStorage, key);
      localStorage.setItem(providerStorage, provider);
    } else {
      localStorage.removeItem(keyStorage);
      localStorage.removeItem(providerStorage);
    }
    return true;
  } catch (error) {
    console.warn("Impossible d’enregistrer la clé IA.", error);
    $("key-status").textContent = "Stockage local indisponible dans ce navigateur.";
    return false;
  }
}

$("key-button").addEventListener("click", () => {
  $("key-input").value = storedValue(keyStorage);
  $("key-provider").value = storedValue(providerStorage) || "gemini";
  $("key-status").textContent = "";
  $("key-dialog").showModal();
  $("key-input").focus();
});
$("key-form").addEventListener("submit", event => {
  if (event.submitter?.value !== "save") return;
  const key = $("key-input").value.trim();
  if (/[^\x21-\x7e]/.test(key)) {
    event.preventDefault();
    $("key-status").textContent = "La clé contient des caractères invalides.";
    return;
  }
  if (!saveKey(key, $("key-provider").value)) {
    event.preventDefault();
    return;
  }
  if (!offlineEdition) renderKeyButton();
  announce(key ? "Clé IA enregistrée. Les recettes en anglais seront traduites à l’ouverture." : "Clé IA effacée.");
  if (key && active?.fallback) openRecipe(active);
});
$("key-clear").addEventListener("click", () => {
  if (!saveKey("", "")) return;
  $("key-input").value = "";
  renderKeyButton();
  $("key-status").textContent = "Clé effacée de ce navigateur.";
});

renderKeyButton();
loadResults();
get("/api/stats").then(({ total_recipes, country_count }) => {
  const count = new Intl.NumberFormat("fr-FR");
  $("catalog-total").textContent = `Catalogue : ${count.format(total_recipes)} ${total_recipes === 1 ? "recette" : "recettes"} de ${count.format(country_count)} pays`;
}).catch(error => {
  $("catalog-total").textContent = `Total du catalogue indisponible : ${error.message}`;
});
get("/api/countries").then(countries => {
  for (const country of countries) $("country").add(new Option(country, country));
}).catch(error => {
  $("country").disabled = true;
  announce(`Filtre par pays indisponible : ${error.message}`);
});
