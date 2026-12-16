import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { api } from "./server/api.mjs";
import { history } from "./server/history.mjs";

const formats = {
  html: "text/html",
  css: "text/css",
  js: "text/javascript",
  svg: "image/svg+xml",
  woff2: "font/woff2",
  webp: "image/webp",
  webmanifest: "application/manifest+json",
  png: "image/png",
};
const port = Number(process.env.PORT || 3000);
createServer(async (req, res) => {
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  try {
    if (req.url === "/api/archive") return await history(req, res);
    if (req.url.startsWith("/api/")) return await api(req, res);
    const path = new URL(req.url, "http://localhost").pathname;
    const file =
      /^\/(assets\/)?[\w-]+\.\w+$/.test(path) && !path.endsWith(".html") ? path : "/index.html";
    const content = await readFile(new URL("./dist" + file, import.meta.url));
    res.setHeader("Content-Type", formats[file.split(".").pop()] || "application/octet-stream");
    res.setHeader(
      "Cache-Control",
      file.startsWith("/assets/") ? "public,max-age=31536000,immutable" : "no-cache",
    );
    res.end(content);
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(port, process.env.HOST || "127.0.0.1", () =>
  console.log("Endzone running on port " + port),
);
