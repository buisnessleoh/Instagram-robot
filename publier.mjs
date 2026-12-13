// Robot de publication Instagram (tourne sur GitHub, sans aucune dépendance).
// Publie AU PLUS UN post par lancement : le plus ancien de posts/ dont la date est arrivée.
// API officielle Meta « Instagram API with Unified Login ».
import fs from "node:fs";
import path from "node:path";

const HOST = process.env.IG_HOST || "https://graph.facebook.com";
const V = process.env.IG_VERSION || "v27.0";
const WAIT = Number(process.env.IG_WAIT_MS ?? 5000);
const TOKEN = process.env.IG_TOKEN;
const BASE = (process.env.IMAGE_BASE || "").replace(/\/$/, "");
const STATE = "etat.json";

class ApiError extends Error { constructor(m, ambiguous) { super(m); this.ambiguous = ambiguous; } }

async function api(method, route, params = {}) {
  const body = new URLSearchParams({ ...params, access_token: TOKEN });
  const url = `${HOST}/${V}/${route}`;
  let res, json;
  try {
    res = await fetch(method === "GET" ? `${url}?${body}` : url, { method, body: method === "GET" ? undefined : body, signal: AbortSignal.timeout(60000) });
    json = await res.json();
  } catch (e) {
    throw new ApiError(`${method} ${route} : pas de réponse claire (${e.name})`, true);
  }
  if (!res.ok || json.error) throw new ApiError(`${method} ${route} : ${json.error?.message ?? res.status} (code ${json.error?.code ?? res.status})`, res.status >= 500);
  return json;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ready(id) {
  for (let i = 0; i < 40; i++) {
    const { status_code: s, status } = await api("GET", id, { fields: "status_code,status" });
    if (s === "FINISHED") return;
    if (s === "ERROR" || s === "EXPIRED") throw new ApiError(`Image refusée par Instagram : ${status ?? s}`, false);
    await sleep(WAIT);
  }
  throw new ApiError("Instagram met trop de temps à préparer les images", false);
}

const today = process.env.TODAY || new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date());
const heure = process.env.HEURE || new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 2) + "\n");

async function main() {
  const due = (fs.existsSync("posts") ? fs.readdirSync("posts") : [])
    .filter((d) => fs.existsSync(path.join("posts", d, "post.json")) && !state[d])
    .map((d) => ({ id: d, ...JSON.parse(fs.readFileSync(path.join("posts", d, "post.json"), "utf8")) }))
    .map((p) => ({ ...p, quand: `${p.date} ${p.heure ?? "00:00"}` })) // heure = pas avant cette heure (Paris)
    .filter((p) => p.quand <= `${today} ${heure}`)
    .sort((a, b) => a.quand.localeCompare(b.quand) || a.id.localeCompare(b.id));
  if (!due.length) return console.log(`Rien à publier (${today}).`);
  if (!TOKEN || !BASE) throw new Error("IG_TOKEN ou IMAGE_BASE manquant");
  const p = due[0];
  const { data: comptes = [] } = await api("GET", "me/assigned_instagram_accounts", { fields: "id,username" });
  if (comptes.length !== 1) throw new Error(`Il faut exactement 1 compte Instagram relié au jeton, trouvé : ${comptes.length}`);
  const me = { user_id: comptes[0].id, username: comptes[0].username };
  console.log(`Compte @${me.username} → ${p.id} (${p.images.length} images)`);

  // Sécurité anti-doublon : déjà en ligne ?
  const recent = await api("GET", `${me.user_id}/media`, { fields: "caption,permalink", limit: "30" });
  const same = recent.data?.find((m) => (m.caption ?? "").trim() === p.caption.trim());
  if (same) { state[p.id] = { statut: "publié", lien: same.permalink, note: "déjà en ligne" }; save(); return console.log("Déjà en ligne, rien à refaire."); }

  const url = (f) => `${BASE}/posts/${p.id}/${f}`;
  const children = [];
  for (const [i, f] of p.images.entries()) {
    const c = await api("POST", `${me.user_id}/media`, { image_url: url(f), is_carousel_item: "true", ...(p.alt?.[i] ? { alt_text: p.alt[i].slice(0, 1000) } : {}) });
    await ready(c.id);
    children.push(c.id);
  }
  const car = await api("POST", `${me.user_id}/media`, { media_type: "CAROUSEL", children: children.join(","), caption: p.caption });
  await ready(car.id);
  let media;
  try {
    media = await api("POST", `${me.user_id}/media_publish`, { creation_id: car.id });
  } catch (e) {
    // Réponse perdue : le post est peut-être en ligne. On ne retente jamais tout seul.
    if (e.ambiguous) { state[p.id] = { statut: "à vérifier", date: today, note: e.message }; save(); }
    throw e;
  }
  state[p.id] = { statut: "publié", date: today, media: media.id };
  save();
  console.log("Carrousel publié.");

  if (p.story) {
    try {
      const s = await api("POST", `${me.user_id}/media`, { media_type: "STORIES", image_url: url(p.story) });
      await ready(s.id);
      await api("POST", `${me.user_id}/media_publish`, { creation_id: s.id });
      state[p.id].story = "publiée";
      console.log("Story publiée.");
    } catch (e) {
      state[p.id].story = `échec : ${e.message}`;
      console.log(`::warning::Story non publiée : ${e.message}`);
    }
    save();
  }
}
main().catch((e) => { console.error(`::error::${e.message}`); process.exitCode = 1; });
