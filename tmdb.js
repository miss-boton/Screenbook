import { TMDB_KEY, REGION, LANG, ALL_PLATFORMS, DEFAULT_PLATFORMS } from "./config.js";

let mine = DEFAULT_PLATFORMS;
export const setMyPlatforms = (labels) => { mine = labels; };

const API = "https://api.themoviedb.org/3";
export const IMG = (path, size = "w342") => (path ? `https://image.tmdb.org/t/p/${size}${path}` : "");
const cache = new Map();

export const hasKey = () => Boolean(TMDB_KEY);

async function get(path, params = {}) {
  const url = new URL(API + path);
  url.searchParams.set("api_key", TMDB_KEY);
  url.searchParams.set("language", LANG);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const key = url.toString();
  if (cache.has(key)) return cache.get(key);
  const p = fetch(key).then((r) => {
    if (!r.ok) throw new Error(`TMDB ${r.status}`);
    return r.json();
  });
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  return p;
}

export async function search(query) {
  const data = await get("/search/multi", { query, include_adult: "false", region: REGION });
  return data.results
    .filter((r) => r.media_type === "tv" || r.media_type === "movie")
    .map((r) => brief(r));
}

export function brief(r, type = r.media_type) {
  return {
    id: r.id,
    type,
    title: r.title || r.name,
    poster: r.poster_path || "",
    year: (r.release_date || r.first_air_date || "").slice(0, 4),
  };
}

export async function details(type, id) {
  return get(`/${type}/${id}`, { append_to_response: "watch/providers" });
}

export async function season(id, n) {
  return get(`/tv/${id}/season/${n}`);
}

// Plataformas en España: suscripción y también gratuitas (3Cat, RTVE Play…).
function offers(detail) {
  const es = detail?.["watch/providers"]?.results?.[REGION] || {};
  return [...(es.flatrate || []), ...(es.free || []), ...(es.ads || [])];
}
// Nombre sin plan ni tienda: "Netflix Standard with Ads" y "HBO Max Amazon Channel" son Netflix y HBO Max.
const plainName = (name) => name.replace(/\s+(amazon channel|apple tv channel)\s*$/i, "").replace(/\s+((standard|basic)\s+)?with ads\s*$/i, "").trim();
// Nombre de la plataforma tal como sale en Ajustes, o null si no está en la lista.
export function platformOf(name) {
  const n = plainName(name).toLowerCase();
  if (n.endsWith(" store")) return null; // alquiler y compra
  return ALL_PLATFORMS.find((p) => p.match.some((m) => n === m || n.startsWith(`${m} `)))?.label || null;
}
export function myLabel(name) {
  const label = platformOf(name);
  return label && mine.includes(label) ? label : null;
}

// Dónde está un título, una vez por plataforma y marcando las tuyas.
export function providers(detail) {
  const out = new Map();
  for (const p of offers(detail)) {
    const name = platformOf(p.provider_name) || plainName(p.provider_name);
    if (!out.has(name)) out.set(name, { name, logo: IMG(p.logo_path, "w92"), mine: myLabel(p.provider_name) });
  }
  return [...out.values()];
}

export async function trending(page = 1) {
  const data = await get("/trending/all/week", { page });
  return data.results.filter((r) => r.media_type === "tv" || r.media_type === "movie").map((r) => brief(r));
}

// Títulos que TMDB recomienda a partir de otro.
export async function recommendations(type, id) {
  const data = await get(`/${type}/${id}/recommendations`);
  return (data.results || []).map((r) => brief(r, type));
}

// Para importar: TheTVDB (ids de TV Time) -> TMDB, y búsqueda de películas.
export async function findByTvdb(tvdbId) {
  const data = await get(`/find/${tvdbId}`, { external_source: "tvdb_id" });
  return data.tv_results?.[0] || null;
}
export async function searchMovie(name, year) {
  const withYear = year ? await get("/search/movie", { query: name, primary_release_year: year }) : null;
  const hit = withYear?.results?.[0];
  if (hit) return hit;
  const any = await get("/search/movie", { query: name });
  return any.results?.[0] || null;
}

// Ids de TMDB de las plataformas marcadas en Ajustes (para "Novedades").
export async function myProviderIds(type) {
  const data = await get(`/watch/providers/${type}`, { watch_region: REGION });
  return (data.results || []).filter((p) => myLabel(p.provider_name)).map((p) => p.provider_id);
}

export async function discoverNew(type, providerIds, days) {
  if (!providerIds.length) return [];
  const today = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const dateKey = type === "movie" ? "primary_release_date" : "first_air_date";
  const data = await get(`/discover/${type}`, {
    watch_region: REGION,
    with_watch_providers: providerIds.join("|"),
    with_watch_monetization_types: "flatrate|free|ads",
    [`${dateKey}.gte`]: from,
    [`${dateKey}.lte`]: today,
    sort_by: "popularity.desc",
  });
  return (data.results || []).map((r) => brief(r, type));
}

// Todas las plataformas conocidas (de la lista de España) en las que está un título.
export function platformLabels(detail) {
  return [...new Set(offers(detail).map((p) => platformOf(p.provider_name)).filter(Boolean))];
}
