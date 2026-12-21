// Robot de publication Instagram (tourne sur GitHub, sans aucune dépendance).
// Publie AU PLUS UN post par lancement : le plus ancien de posts/ dont la date est arrivée.
// API officielle Meta « Instagram API with Unified Login ».
import fs from "node:fs";
import path from "node:path";

const HOST = process.env.IG_HOST || "https://graph.facebook.com";
const UPLOAD = process.env.IG_UPLOAD || "https://rupload.facebook.com";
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

async function ready(id, essais = 40) {
  for (let i = 0; i < essais; i++) {
    const { status_code: s, status } = await api("GET", id, { fields: "status_code,status" });
    if (s === "FINISHED") return;
    if (s === "ERROR" || s === "EXPIRED") throw new ApiError(`Image refusée par Instagram : ${status ?? s}`, false);
    await sleep(WAIT);
  }
  throw new ApiError("Instagram met trop de temps à préparer le post", false);
}

/** Musiques à essayer, dans l'ordre : la recherche demandée, sinon (ou en secours) les 2 premiers sons tendance. */
async function musiques(user_id, m) {
  // "tendance": true → le son n°1 des tendances du moment, très bas sous la voix (le Reel apparaît sur la page de ce son).
  const tendance = m.tendance === true;
  const liste = async (q) => {
    const { audio, data = audio ?? [] } = await api("GET", "ig_audio", { audio_type: "music", user_id, ...(q ? { search_query: q } : {}) });
    return data.filter((x) => x.audio_id && (x.duration_in_ms ?? 0) >= (m.duree ?? 0) * 1000);
  };
  const choix = [];
  if (!tendance && m.recherche) {
    // Titre exact d'abord, puis un instrumental. Sous une voix forte, une chanson à paroles seulement si elle est très basse.
    const ok = await liste(m.recherche).catch(() => []);
    const voix = (m.video ?? 100) >= 50;
    const q = m.recherche.toLowerCase(), artiste = m.artiste?.toLowerCase();
    const bon = (x) => !artiste || (x.display_artist ?? "").toLowerCase().includes(artiste);
    const a = ok.find((x) => x.title?.toLowerCase() === q && bon(x))
      ?? ok.find((x) => x.title?.toLowerCase().startsWith(q) && bon(x)) // ex. « One More Time (Radio Edit) »
      ?? ok.find((x) => /instrumental/i.test(x.title ?? ""))
      ?? (voix ? undefined : ok[0]);
    if (a) choix.push([a, m.volume ?? 100]);
  }
  // Tendances : toujours au moins un secours, pour qu'aucun Reel ne parte sans musique.
  for (const a of (await liste()).slice(0, 2)) if (!choix.some(([b]) => b.audio_id === a.audio_id)) choix.push([a, Math.min(tendance ? m.volume ?? 40 : 40, 50)]);
  if (!choix.length) throw new Error("aucun titre trouvé");
  return choix.slice(0, 2).map(([a, volume]) => ({ titre: `${a.title} – ${a.display_artist ?? "?"}`, config: { audio_id: a.audio_id, audio_volume: volume, video_volume: m.video ?? 100 } }));
}
// Sans musique, on ne publie pas tout de suite : on réessaie aux passages suivants (toutes les 15 min).
// Au 3e passage raté seulement, le Reel part sans musique pour ne pas rester bloqué.
const REESSAI = "réessai musique";
const MAX_PASSAGES = 3;

const today = process.env.TODAY || new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date());
const heure = process.env.HEURE || new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 2) + "\n");

async function main() {
  const due = (fs.existsSync("posts") ? fs.readdirSync("posts") : [])
    .filter((d) => fs.existsSync(path.join("posts", d, "post.json")) && (!state[d] || state[d].statut === REESSAI))
    .map((d) => ({ id: d, ...JSON.parse(fs.readFileSync(path.join("posts", d, "post.json"), "utf8")) }))
    .map((p) => ({ ...p, quand: `${p.date} ${p.heure ?? "00:00"}` })) // heure = pas avant cette heure (Paris)
    .filter((p) => p.quand <= `${today} ${heure}`)
    .sort((a, b) => a.quand.localeCompare(b.quand) || a.id.localeCompare(b.id));
  if (!due.length) return console.log(`Rien à publier (${today}).`);
  if (!TOKEN || !BASE) throw new Error("IG_TOKEN ou IMAGE_BASE manquant");
  const { data: comptes = [] } = await api("GET", "me/assigned_instagram_accounts", { fields: "id,username" });
  if (comptes.length !== 1) throw new Error(`Il faut exactement 1 compte Instagram relié au jeton, trouvé : ${comptes.length}`);
  const me = { user_id: comptes[0].id, username: comptes[0].username };

  // Sécurité anti-doublon : un post déjà en ligne (publié malgré une erreur) est noté, et on passe au suivant
  // dans le même passage, pour ne pas décaler tout le programme.
  const recent = await api("GET", `${me.user_id}/media`, { fields: "caption,permalink", limit: "30" });
  let p;
  for (const q of due) {
    const same = recent.data?.find((m) => (m.caption ?? "").trim() === q.caption.trim());
    if (!same) { p = q; break; }
    state[q.id] = { statut: "publié", lien: same.permalink, note: "déjà en ligne" }; save();
    console.log(`${q.id} : déjà en ligne, je passe au suivant.`);
  }
  if (!p) return console.log("Tout est déjà en ligne, rien à refaire.");
  console.log(`Compte @${me.username} → ${p.id} (${p.video ? "Reel" : `${p.images.length} images`})`);

  const url = (f) => `${BASE}/posts/${p.id}/${f}`;
  let creation, titreMusique;
  if (p.video) {
    // Reel : envoi direct à Meta (« resumable »), sinon Meta va chercher la vidéo à son adresse publique.
    // is_ai_generated : la voix est une voix de synthèse, Meta demande de le signaler.
    const base = { media_type: "REELS", caption: p.caption, thumb_offset: "0", ...(p.ia === false ? {} : { is_ai_generated: "true" }) };
    const data = fs.readFileSync(path.join("posts", p.id, p.video));
    // Musique d'Instagram (API audio de Meta). Au moindre problème : le Reel part sans elle, avec son propre son.
    const sons = p.musique ? await musiques(me.user_id, p.musique).catch((e) => { console.log(`::warning::Musique indisponible (${e.message})`); return []; }) : [];
    const passage = (state[p.id]?.passages ?? 0) + 1;
    const sansMusique = !p.musique || passage >= MAX_PASSAGES; // sans musique permis seulement en dernier recours
    const direct = async (plus) => {
      const c = await api("POST", `${me.user_id}/media`, { ...base, ...plus, upload_type: "resumable" });
      const r = await fetch(`${UPLOAD}/ig-api-upload/${V}/${c.id}`, { method: "POST", headers: { Authorization: `OAuth ${TOKEN}`, offset: "0", file_size: String(data.length) }, body: data, signal: AbortSignal.timeout(300000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.success) throw new ApiError(`Envoi de la vidéo refusé : ${j.debug_info?.message ?? j.error?.message ?? r.status}`, false);
      await ready(c.id, 60);
      return c.id;
    };
    const adresse = async (plus) => {
      const c = await api("POST", `${me.user_id}/media`, { ...base, ...plus, video_url: url(p.video) });
      await ready(c.id, 60);
      return c.id;
    };
    const essais = [];
    // Musique : seulement par adresse. Avec l'envoi direct, Instagram accepte la musique sans erreur… puis l'ignore
    // (vu le 16-12-2026 : media_audio_type = ORIGINAL_SOUND). Sans musique, l'envoi direct reste le plus sûr.
    for (const s of sons) essais.push([adresse, { audio_configuration: JSON.stringify(s.config) }, s.titre]);
    if (sansMusique) essais.push([direct, {}], [adresse, {}]);
    let erreur = "aucune musique disponible";
    for (const [k, [f, plus, titre]] of essais.entries()) {
      try { creation = await f(plus); titreMusique = titre; break; }
      catch (e) { erreur = e.message; if (k === essais.length - 1 && sansMusique) throw e; console.log(`::warning::Essai ${k + 1} impossible (${e.message}), je continue autrement`); }
    }
    if (!creation) {
      state[p.id] = { statut: REESSAI, passages: passage, note: erreur }; save();
      return console.log(`::warning::${p.id} : musique impossible (${erreur}). Nouvel essai au prochain passage (${passage}/${MAX_PASSAGES}).`);
    }
  } else {
    const children = [];
    for (const [i, f] of p.images.entries()) {
      const c = await api("POST", `${me.user_id}/media`, { image_url: url(f), is_carousel_item: "true", ...(p.alt?.[i] ? { alt_text: p.alt[i].slice(0, 1000) } : {}) });
      await ready(c.id);
      children.push(c.id);
    }
    const car = await api("POST", `${me.user_id}/media`, { media_type: "CAROUSEL", children: children.join(","), caption: p.caption });
    await ready(car.id);
    creation = car.id;
  }
  let media;
  try {
    media = await api("POST", `${me.user_id}/media_publish`, { creation_id: creation });
  } catch (e) {
    // Réponse perdue : le post est peut-être en ligne. On ne retente jamais tout seul.
    if (e.ambiguous) { state[p.id] = { statut: "à vérifier", date: today, note: e.message }; save(); }
    throw e;
  }
  // Vérifie qu'Instagram a vraiment gardé la musique.
  if (titreMusique) {
    const v = await api("GET", media.id, { fields: "media_audio_type" }).catch(() => ({}));
    if (v.media_audio_type && v.media_audio_type !== "MUSIC") { console.log(`::warning::Musique ignorée par Instagram (${v.media_audio_type})`); titreMusique = `IGNORÉE : ${titreMusique}`; }
  }
  state[p.id] = { statut: "publié", date: today, media: media.id, ...(titreMusique ? { musique: titreMusique } : {}) };
  save();
  console.log(p.video ? "Reel publié." : "Carrousel publié.");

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
