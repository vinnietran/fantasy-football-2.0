import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

// Local development uses one server process. Serialize the entire read/update/write
// so concurrent joins can't overwrite each other. Rename only after a complete write.
export function fileStore(file = resolve(".data/playoff-v2.json")) {
  let previous = Promise.resolve();
  async function run(action) {
    let data;
    try {
      data = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      data = { accounts: {}, sessions: {}, tournaments: {} };
    }
    let changed = false;
    const result = await action({
      get: (collection, id) => data[collection][id],
      set(collection, id, value) {
        data[collection][id] = value;
        changed = true;
      },
      delete(collection, id) {
        delete data[collection][id];
        changed = true;
      },
    });
    if (changed) {
      for (const [id, session] of Object.entries(data.sessions)) {
        if (session.expires <= Date.now()) delete data.sessions[id];
      }
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      const temp = file + "." + randomUUID();
      await writeFile(temp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
      await rename(temp, file);
    }
    return result;
  }
  return (action) => {
    const result = previous.then(() => run(action));
    previous = result.catch(() => {});
    return result;
  };
}

// Only server credentials access these records. Legacy teams/scores are separate.
async function openFirestore(projectId) {
  const { applicationDefault, getApps, initializeApp } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  const name = "playoffs-" + projectId;
  const app =
    getApps().find((existing) => existing.name === name) ??
    initializeApp({ projectId, credential: applicationDefault() }, name);
  return getFirestore(app);
}

export function createStore() {
  const mode = process.env.PLAYOFF_STORE || "local";
  if (mode === "local") return fileStore(process.env.PLAYOFF_DATA_FILE || undefined);
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (mode !== "firestore" || !projectId) {
    throw new Error("Use PLAYOFF_STORE=local or PLAYOFF_STORE=firestore with FIREBASE_PROJECT_ID.");
  }
  let connection;
  return async (action) => {
    const db = await (connection ??= openFirestore(projectId));
    const ref = (collection, id) => db.doc(`playoffV2/private/${collection}/${id}`);
    return db.runTransaction((tx) =>
      action({
        get: async (collection, id) => (await tx.get(ref(collection, id))).data(),
        set: (collection, id, value) => tx.set(ref(collection, id), value),
        delete: (collection, id) => tx.delete(ref(collection, id)),
      }),
    );
  };
}
