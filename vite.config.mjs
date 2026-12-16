import { defineConfig } from "vite";
import { resolve } from "node:path";
import { history } from "./server/history.mjs";
export default defineConfig({
  root: "client",
  build: { outDir: "../dist", emptyOutDir: true },
  esbuild: { jsx: "automatic" },
  server: {
    port: 8080,
    fs: {
      allow: ["client", "shared", "score-utils.mjs", "node_modules"].map((path) => resolve(path)),
    },
  },
  plugins: [
    {
      name: "tournament-server",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url === "/api/archive") return history(req, res);
          if (req.url.startsWith("/api/")) {
            try {
              return await (await import("./server/api.mjs")).api(req, res);
            } catch (err) {
              return next(err);
            }
          }
          if (/^\/(scores|teams?|index)\.html(\?|$)/.test(req.url)) req.url = "/index.html";
          next();
        });
      },
    },
  ],
});
