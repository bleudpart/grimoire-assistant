const normalize = text => text.toLowerCase().replace(/ß/g, "ss").normalize("NFD").replace(/\p{M}/gu, "");
let loading;

function load() {
  if (!loading) {
    loading = fetch(new URL("catalog.json", import.meta.url)).then(response => {
      if (!response.ok) throw new Error(`Catalogue embarqué introuvable (${response.status}).`);
      return response.json();
    }).then(catalog => {
      if (!catalog.recipes?.length || catalog.recipes.length !== catalog.stats?.total_recipes) {
        throw new Error("Catalogue embarqué incomplet.");
      }
      return { ...catalog, byId: new Map(catalog.recipes.map(recipe => [recipe.id, recipe])) };
    }).catch(error => {
      loading = undefined;
      throw error;
    });
  }
  return loading;
}

function summary({ ingredients, steps, provenance, fallback, notice, search_text, country_key, ...fields }) {
  return fields;
}

export async function catalogRequest(path, signal) {
  const { pathname, searchParams } = new URL(path, "https://grimoire.invalid");
  signal?.throwIfAborted();
  const { recipes, stats, country_options, byId } = await load();
  signal?.throwIfAborted();
  if (pathname === "/api/stats") return stats;
  if (pathname === "/api/countries") return country_options;
  if (pathname === "/api/random-recipe") return summary(recipes[Math.floor(Math.random() * recipes.length)]);
  if (pathname === "/api/recipes") {
    const terms = normalize(searchParams.get("q") || "").split(/\s+/).filter(Boolean);
    const country = normalize(searchParams.get("country") || "").trim();
    const category = normalize(searchParams.get("category") || "").trim();
    const limit = Number(searchParams.get("limit") ?? 50);
    const offset = Number(searchParams.get("offset") ?? 0);
    const maxTime = searchParams.has("max_time") ? Number(searchParams.get("max_time")) : null;
    return recipes.filter(recipe => {
      const duration = recipe.prep_time_min + recipe.cook_time_min + recipe.rest_time_min;
      return terms.every(term => recipe.search_text.includes(term))
        && (!country || recipe.country_key === country)
        && (!category || normalize(recipe.category) === category)
        && (maxTime === null || (duration > 0 && duration <= maxTime));
    }).slice(offset, offset + limit).map(summary);
  }
  const match = /^\/api\/recipes\/([^/]+)$/.exec(pathname);
  if (match) {
    const recipe = byId.get(decodeURIComponent(match[1]));
    if (recipe) {
      const { search_text, country_key, ...detail } = recipe;
      return detail;
    }
  }
  throw new Error("Recette introuvable dans le catalogue embarqué.");
}
