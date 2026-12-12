// Le jeton Instagram expire au bout de 60 jours : on le renouvelle chaque semaine
// et on remplace le secret GitHub IG_TOKEN. Le jeton n'est jamais affiché.
import { spawnSync } from "node:child_process";

if (!process.env.IG_TOKEN) { console.log("Pas encore de jeton Instagram : rien à renouveler."); process.exit(0); }
const host =process.env.IG_HOST || "https://graph.instagram.com";
const q = new URLSearchParams({ grant_type: "ig_refresh_token", access_token: process.env.IG_TOKEN ?? "" });
const res = await fetch(`${host}/refresh_access_token?${q}`, { signal: AbortSignal.timeout(60000) });
const j = await res.json().catch(() => ({}));
if (!res.ok || !j.access_token) {
  console.error(`::error::Renouvellement refusé : ${j.error?.message ?? res.status}`);
  process.exit(1);
}
console.log(`::add-mask::${j.access_token}`);
const r = spawnSync("gh", ["secret", "set", "IG_TOKEN", "--repo", process.env.GITHUB_REPOSITORY], { input: j.access_token, stdio: ["pipe", "inherit", "inherit"] });
if (r.status !== 0) { console.error("::error::Impossible d'enregistrer le nouveau jeton (vérifie GH_PAT)"); process.exit(1); }
console.log(`Jeton renouvelé pour ${Math.round(j.expires_in / 86400)} jours.`);
