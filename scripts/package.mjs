// Zips dist/release into the two files a GitHub release needs: dist/module.zip and dist/module.json.
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { zipSync } from "fflate";

const source = "dist/release";
const files = readdirSync(source, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
const entries = files.map((entry) => {
  const path = join(entry.parentPath, entry.name);
  return [relative(source, path).split(sep).join("/"), readFileSync(path)];
});
const zip = zipSync(Object.fromEntries(entries), { level: 9 });
writeFileSync("dist/module.zip", zip);
copyFileSync(join(source, "module.json"), "dist/module.json");
console.log(`dist/module.zip: ${files.length} files, ${Math.round(zip.length / 1024)} KB`);
