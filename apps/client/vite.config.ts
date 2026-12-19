import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// BASE нужен для GitHub Pages (напр. BASE=/dnd/ npm run build)
const base = process.env.BASE ?? "/";

export default defineConfig({
  base,
  // движок — исходники из workspace, не кэшируем его, чтобы правки правил подхватывались сразу
  optimizeDeps: { exclude: ["@dnd/engine"] },
  // build --watch (npm run gm): не чистим dist при пересборке. Иначе Vite удаляет CSS,
  // а неизменённые стили заново не записывает — index.html ссылается на пропавший файл.
  build: {
    emptyOutDir: !process.argv.includes("--watch"),
    rolldownOptions: { output: { codeSplitting: { groups: [
      { name: "srd-2024", test: /[/\\]srd2024\.json$/ },
      { name: "srd-2024-ru", test: /[/\\]srd2024\.ru\.json$/ },
    ] } } },
  },
  // в режиме разработки /ws и /api уходят на сервер мастера (npm run server)
  server: {
    proxy: {
      "/ws": { target: "ws://localhost:8787", ws: true },
      "/api": "http://localhost:8787",
      "/maps": "http://localhost:8787",
      "/items": "http://localhost:8787",
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["chest.png","icon.svg", "token-placeholder.png", "token-frames/*.png", "summon-frames/*.{png,gif}", "licenses/srd-2024.txt"],
      manifest: {
        name: "Лист персонажа",
        short_name: "Лист",
        description: "Лист персонажа и игровой стол со своей ролевой системой",
        theme_color: "#0e1a22",
        background_color: "#0e1a22",
        display: "standalone",
        orientation: "any",
        start_url: base,
        scope: base,
        icons: [
          { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
        ],
      },
    }),
  ],
});
