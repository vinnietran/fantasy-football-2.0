import { archiveUnavailable, readArchive } from "../shared/history.mjs";

// The closed 2025 pool is identical for all viewers. Share pending reads and
// keep a successful response in memory across visits within the same page.
let snapshot;
export async function getArchive() {
  try {
    snapshot ??= readArchive();
    return { tournament: await snapshot };
  } catch {
    snapshot = null;
    throw new Error(archiveUnavailable);
  }
}
