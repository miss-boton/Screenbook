// "Descubrir": sugerencias a partir de lo que cada persona ha visto o tiene pendiente.
// 1) Se toman sus títulos más recientes (vistos y pendientes) y lo que TMDB recomienda para cada uno.
// 2) Puntúa más lo que coincide con varios de sus títulos.
// 3) Fuera lo mal valorado y lo que ni está en sus plataformas ni es de un idioma en el que ya haya visto algo de ese tipo.
import * as tmdb from "./tmdb.js";

const SEEDS = { seen: 100, pending: 50 }; // títulos de partida, por tipo (serie / película)
const CHECK = 80; // candidatos, por tipo, a los que se mira la plataforma
const SHOW = 24, SHOW_OTHER = 12; // máximo por bloque: en sus plataformas y fuera de ellas
const MIN_RATING = 6, MIN_VOTES = 50; // nota mínima en TMDB, con votos suficientes para fiarse

async function pool(list, size, fn) {
  let i = 0;
  const out = new Array(list.length);
  async function worker() { while (i < list.length) { const k = i++; try { out[k] = await fn(list[k]); } catch { out[k] = null; } } }
  await Promise.all(Array.from({ length: size }, worker));
  return out;
}

const started = (i) => i.status !== "pending";
const when = (i) => i.updatedAt || i.addedAt || 0;
const recent = (list, n) => [...list].sort((a, b) => when(b) - when(a)).slice(0, n);

// Idioma original de lo que ya ha visto. Lo que aún no lo tiene guardado se consulta una sola vez.
// Devuelve los idiomas por tipo y los que hay que guardar ({ key: idioma }).
async function languages(items, onProgress) {
  const seen = Object.values(items).filter(started);
  const missing = seen.filter((i) => !i.lang);
  const found = {};
  let done = 0;
  await pool(missing, 12, async (i) => {
    try { found[i.key] = (await tmdb.details(i.type, i.id)).original_language; }
    finally { onProgress(++done, missing.length); }
  });
  const langs = { tv: new Set(), movie: new Set() };
  for (const i of seen) { const l = i.lang || found[i.key]; if (l) langs[i.type].add(l); }
  return { langs, found };
}

async function candidates(items, type) {
  const own = Object.values(items).filter((i) => i.type === type);
  const seeds = [...recent(own.filter(started), SEEDS.seen), ...recent(own.filter((i) => !started(i)), SEEDS.pending)];
  const recs = await pool(seeds, 12, (s) => tmdb.recommendations(type, s.id));
  if (seeds.length && recs.every((r) => !r)) throw new Error("TMDB no responde");
  const byId = new Map();
  recs.forEach((list, k) => (list || []).forEach((r, pos) => {
    if (items[`${type}:${r.id}`]) return;
    const c = byId.get(r.id) || { r, score: 0, best: 0, why: null };
    const points = 1 - pos / 40; // las primeras recomendaciones de TMDB son las más afines
    c.score += points;
    if (points > c.best) { c.best = points; c.why = seeds[k]; }
    byId.set(r.id, c);
  }));
  return [...byId.values()].sort((a, b) => b.score - a.score).slice(0, CHECK);
}

// Añade a cada título sus plataformas y si su idioma le es conocido. Si aún no ha visto nada de ese tipo, valen todos.
async function check(list, langs) {
  const out = await pool(list, 12, async (c) => {
    const d = await tmdb.details(c.r.type, c.r.id);
    const mine = [...new Set(tmdb.providers(d).map((p) => p.mine).filter(Boolean))];
    const mineLangs = langs[c.r.type];
    const known = !mineLangs.size || mineLangs.has(d.original_language);
    return { ...c, mine, known, rated: d.vote_average >= MIN_RATING && d.vote_count >= MIN_VOTES };
  });
  return out.filter(Boolean);
}

export async function buildDiscover(items, onProgress = () => {}) {
  const { langs, found } = await languages(items, onProgress);
  const [tv, movie, pages] = await Promise.all([
    candidates(items, "tv").then((l) => check(l, langs)),
    candidates(items, "movie").then((l) => check(l, langs)),
    Promise.all([1, 2, 3, 4].map((p) => tmdb.trending(p))).catch(() => []),
  ]);
  const entry = (c) => ({ item: c.r, note: c.mine.join(" · "), why: c.why?.title || "" });
  const suggested = [...tv, ...movie].filter((c) => c.rated && (c.mine.length || c.known));
  const picks = (type, own) => suggested.filter((c) => c.r.type === type && !!c.mine.length === own).slice(0, own ? SHOW : SHOW_OTHER).map(entry);
  const out = { tv: picks("tv", true), movie: picks("movie", true), otherTv: picks("tv", false), otherMovie: picks("movie", false) };

  const used = new Set(Object.values(out).flat().map((x) => `${x.item.type}:${x.item.id}`));
  const trend = pages.flat().filter((r) => {
    const k = `${r.type}:${r.id}`;
    if (items[k] || used.has(k)) return false;
    used.add(k); return true;
  });
  // Las tendencias no salen de sus títulos, así que aquí el idioma conocido es imprescindible.
  out.trending = (await check(trend.map((r) => ({ r })), langs)).filter((c) => c.known).map(entry);
  return { ...out, found };
}
