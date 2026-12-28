import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig, loadEnv, type Plugin } from "vite";
import pkg from "./package.json" with { type: "json" };
import manifest from "./src/module.json" with { type: "json" };

/** Accepts the User Data folder, its Data folder or the modules folder itself. */
function outputFolder(dataPath: string | undefined): string {
  if (!dataPath) {
    console.warn("\nFOUNDRY_DATA_PATH is not set, so this builds to ./dist. See .env.example.\n");
    return "dist/dev";
  }
  const root = resolve(dataPath);
  const modules = [root, join(root, "modules"), join(root, "Data", "modules")].find(
    (path) => basename(path) === "modules" && existsSync(path),
  );
  if (!modules) {
    throw new Error(`No Foundry modules folder in ${root}. Check FOUNDRY_DATA_PATH in .env, and that the drive is mounted.`);
  }
  return join(modules, manifest.id);
}

/**
 * Writes module.json and adds the license. The version and the repository come from package.json, so each lives in one place.
 * Only releases get update links: with them, Foundry could replace your development build.
 */
function moduleJson(release: boolean): Plugin {
  const repository = pkg.repository.url.replace(/^git\+|\.git$/g, "");
  const { id, title, description, ...rest } = manifest;
  const tag = `v${pkg.version}`;
  const links = {
    url: repository,
    license: `${repository}/blob/${tag}/LICENSE`,
    bugs: `${repository}/issues`,
    readme: `${repository}/blob/${tag}/README.md`,
    changelog: `${repository}/blob/${tag}/CHANGELOG.md`,
    ...(release && {
      manifest: `${repository}/releases/latest/download/module.json`,
      download: `${repository}/releases/download/${tag}/module.zip`,
    }),
  };
  const source = JSON.stringify({ id, title, description, version: pkg.version, ...links, ...rest }, null, 2);
  return {
    name: "module-json",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "module.json", source });
      this.emitFile({ type: "asset", fileName: "LICENSE", source: readFileSync("LICENSE", "utf8") });
    },
  };
}

export default defineConfig(({ mode }) => {
  const release = mode === "release";
  return {
    // Speed and errors are only recorded in development builds, see dev-log.ts.
    define: { __DEV__: JSON.stringify(!release), __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16)) },
    plugins: [svelte(), moduleJson(release)],
    build: {
      outDir: release
        ? "dist/release"
        : outputFolder(loadEnv(mode, import.meta.dirname, "FOUNDRY_").FOUNDRY_DATA_PATH),
      // File names never change, so files are simply replaced. Nothing in your Foundry data is ever deleted.
      emptyOutDir: release,
      target: "es2023",
      minify: release,
      sourcemap: !release,
      // The licences of everything bundled require their texts to be shipped along.
      license: { fileName: "THIRD-PARTY-LICENSES.md" },
      lib: { entry: "src/main.ts", formats: ["es"], fileName: () => `${manifest.id}.js`, cssFileName: manifest.id },
    },
  };
});
