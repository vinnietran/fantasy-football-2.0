import { build, createServer, preview } from "vite";
import { resolve } from "node:path";

const emulators = process.env.VITE_FIREBASE_EMULATORS === "1";
const port = Number(process.argv[2]);
const connections = emulators
  ? "http://127.0.0.1:19099 http://127.0.0.1:18185"
  : `ws://127.0.0.1:${port}`;
const options = {
  host: "127.0.0.1",
  port,
  strictPort: true,
  headers: {
    // Keep all browser traffic local without intercepting Firestore's streaming responses.
    "Content-Security-Policy": `default-src 'self'; connect-src 'self' ${connections}; img-src 'self' data:; style-src 'self' 'unsafe-inline'`,
  },
};

// Never fetch the real historical tournament during an automated test.
function mockArchive(server) {
  server.middlewares.use("/api/archive", (_req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        tournament: {
          id: "archive",
          name: "Past season",
          archive: true,
          locked: true,
          season: 2025,
          members: [],
          memberCount: 0,
          scores: {},
          eliminations: {},
          pool: [],
          teams: [],
          slots: [],
        },
      }),
    );
  });
}

const plugins = [
  {
    name: "test-archive",
    enforce: "pre",
    configureServer: mockArchive,
    configurePreviewServer: mockArchive,
  },
];
if (emulators) {
  // Serve a static hosting build without the Node API or hot reload. Leave dist untouched.
  const outDir = resolve("test-results/firebase-preview");
  await build({ build: { outDir, emptyOutDir: true } });
  await preview({ build: { outDir }, preview: options, plugins });
} else {
  const server = await createServer({ server: options, plugins });
  await server.listen();
}
