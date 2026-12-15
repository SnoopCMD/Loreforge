import { defineConfig, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import ts from "typescript";

const outDir = fileURLToPath(new URL("../api/public/v2", import.meta.url));

// Service worker de l'app installable : sw/sw.ts, transpilé à part et écrit
// en /v2/sw.js avec la liste exacte des fichiers du build à pré-cacher.
// Sa version change avec le build, ce qui déclenche la mise à jour sur les
// téléphones où l'app est installée.
function serviceWorker(): Plugin {
  let files: string[] = [];
  return {
    name: "lf-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      files = Object.keys(bundle).filter((f) => !f.endsWith(".map") && f !== "sw.js");
    },
    closeBundle() {
      const precache = [...new Set(["index.html", ...files, "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png", "apple-touch-icon.png"])].sort();
      const version = createHash("sha256").update(precache.join("\n")).digest("hex").slice(0, 12);
      const source = readFileSync(fileURLToPath(new URL("./sw/sw.ts", import.meta.url)), "utf8");
      const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
      writeFileSync(
        `${outDir}/sw.js`,
        `const __PRECACHE__ = ${JSON.stringify(precache)};\nconst __VERSION__ = ${JSON.stringify(version)};\n${js}`,
      );
    },
  };
}

// Build statique dans les assets du Worker, sous /v2/ : l'ancien front reste
// servi sur / jusqu'à ce que l'écran de scène (R3) soit jouable (SPEC §11).
// En dev, Vite proxifie l'API (HTTP, SSE et WebSocket) vers `wrangler dev`.
export default defineConfig({
  base: "/v2/",
  plugins: [svelte(), serviceWorker()],
  build: {
    outDir,
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://localhost:8787", ws: true, changeOrigin: false },
    },
  },
});
