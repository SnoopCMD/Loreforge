import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";

// Build statique dans les assets du Worker, sous /v2/ : l'ancien front reste
// servi sur / jusqu'à ce que l'écran de scène (R3) soit jouable (SPEC §11).
// En dev, Vite proxifie l'API (HTTP, SSE et WebSocket) vers `wrangler dev`.
export default defineConfig({
  base: "/v2/",
  plugins: [svelte()],
  build: {
    outDir: fileURLToPath(new URL("../api/public/v2", import.meta.url)),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://localhost:8787", ws: true, changeOrigin: false },
    },
  },
});
