// Announces a GitHub release on foundryvtt.com. See https://foundryvtt.com/article/package-release-api/
// Needs FOUNDRY_RELEASE_TOKEN. Pass --dry-run to have Foundry check everything without saving.
import { readFileSync } from "node:fs";

const module = JSON.parse(readFileSync("dist/module.json", "utf8"));
const token = process.env.FOUNDRY_RELEASE_TOKEN;
if (!token) throw new Error("FOUNDRY_RELEASE_TOKEN is not set.");

const response = await fetch("https://foundryvtt.com/_api/packages/release_version/", {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: token },
  body: JSON.stringify({
    id: module.id,
    "dry-run": process.argv.includes("--dry-run"),
    release: {
      version: module.version,
      // Foundry wants the manifest of this very version here, not the "latest" one.
      manifest: module.download.replace(/module\.zip$/, "module.json"),
      notes: module.changelog,
      compatibility: module.compatibility,
    },
  }),
});
const text = await response.text();
console.log(response.status, text);
if (!response.ok) process.exit(1);
