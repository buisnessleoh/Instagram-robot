// Test de connexion Instagram : LECTURE SEULE, ne publie jamais rien.
const HOST = process.env.IG_HOST || "https://graph.facebook.com";
const V = process.env.IG_VERSION || "v27.0";

async function get(route, params = {}) {
  const r = await fetch(`${HOST}/${V}/${route}?${new URLSearchParams({ ...params, access_token: process.env.IG_TOKEN })}`, { signal: AbortSignal.timeout(60000) });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(`${route} : ${j.error?.message ?? r.status} (code ${j.error?.code ?? r.status})`);
  return j;
}

async function main() {
  if (!process.env.IG_TOKEN) throw new Error("IG_TOKEN manquant");
  const { data = [] } = await get("me/assigned_instagram_accounts", { fields: "id,username" });
  if (data.length !== 1) throw new Error(`Il faut exactement 1 compte Instagram relié au jeton, trouvé : ${data.length}`);
  await get(`${data[0].id}/media`, { fields: "id", limit: "1" });
  // Cette lecture exige le droit de publier : elle échoue si le jeton ne l'a pas.
  const q = await get(`${data[0].id}/content_publishing_limit`, { fields: "quota_usage" });
  // Statistiques : on dit seulement si elles sont lisibles. Jamais de chiffre ici, ce journal est public.
  const { data: medias = [] } = await get(`${data[0].id}/media`, { fields: "id,media_product_type", limit: "5" });
  for (const type of ["FEED", "REELS"]) {
    const m = medias.find((x) => x.media_product_type === type);
    if (!m) { console.log(`::notice::Statistiques ${type} : aucun post à tester`); continue; }
    const ok = [], non = [];
    for (const metric of ["views", "reach", "likes", "comments", "shares", "saved", "follows"])
      await get(`${m.id}/insights`, { metric }).then(() => ok.push(metric), (e) => non.push(`${metric} (${e.message.match(/code \d+/)?.[0] ?? "erreur"})`));
    console.log(`::notice::Statistiques ${type} : lisibles = ${ok.join(", ") || "aucune"} ; refusées = ${non.join(", ") || "aucune"}`);
  }
  // Musiques : lecture seule. On n'affiche jamais "paging" (il contient le jeton).
  for (const p of ["", "upbeat instrumental", "funk instrumental", "quirky", "suspense", "lofi", "Giulio Cercato"].map((q) => ({ audio_type: "music", ...(q ? { search_query: q } : {}) })))
    await get("ig_audio", { ...p, user_id: data[0].id }).then(
      (j) => { const l = Array.isArray(j.data) ? j.data : Object.values(j).find(Array.isArray) ?? [];
        console.log(`::notice::Musique ${p.search_query ?? "tendances"} : ${l.slice(0, 10).map((x) => `${x.title} (${x.display_artist ?? "?"}, ${Math.round((x.duration_in_ms ?? 0) / 1000)} s)`).join(" | ")}`); },
      (e) => console.log(`::notice::Musique ${JSON.stringify(p)} : refusée, ${e.message.slice(0, 160)}`));
  console.log(`::notice::Connexion OK : @${data[0].username}, publications sur 24 h : ${q.data?.[0]?.quota_usage ?? "?"}`);
}
main().catch((e) => { console.error(`::error::${e.message}`); process.exitCode = 1; });
