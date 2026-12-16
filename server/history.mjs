import { mkdir, readFile, writeFile } from "node:fs/promises";
import { archiveUnavailable, readArchive } from "../shared/history.mjs";

const cache = ".data/archive.json";
let snapshot;

async function load() {
  try {
    const tournament = await readArchive();
    if (process.env.PLAYOFF_STORE !== "firestore") {
      await mkdir(".data", { recursive: true, mode: 0o700 });
      await writeFile(cache, JSON.stringify(tournament), { mode: 0o600 });
    }
    return tournament;
  } catch {
    return JSON.parse(await readFile(cache, "utf8"));
  }
}

export async function history(req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    snapshot ??= load();
    res.end(JSON.stringify({ tournament: await snapshot }));
  } catch {
    snapshot = null;
    res.statusCode = 503;
    res.end(JSON.stringify({ error: archiveUnavailable }));
  }
}
