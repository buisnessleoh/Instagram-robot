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
  // Statistiques : une seule demande, pour dire si elles sont lisibles. Jamais de chiffre ici, ce journal est public.
  // Peu d'appels au total : Instagram limite le nombre de demandes par heure, et la publication partage cette limite.
  const { data: medias = [] } = await get(`${data[0].id}/media`, { fields: "id", limit: "1" });
  if (medias[0]) await get(`${medias[0].id}/insights`, { metric: "views,reach" }).then(() => console.log("::notice::Statistiques : lisibles"), (e) => console.log(`::notice::Statistiques : refusées (${e.message.match(/code \d+/)?.[0] ?? "erreur"})`));
  console.log(`::notice::Connexion OK : @${data[0].username}, publications sur 24 h : ${q.data?.[0]?.quota_usage ?? "?"}`);
}
main().catch((e) => { console.error(`::error::${e.message}`); process.exitCode = 1; });
