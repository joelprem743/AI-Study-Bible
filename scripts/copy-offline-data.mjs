// scripts/copy-offline-data.mjs
//
// Runs after `npx cap copy android`: puts the bundled Bible database
// (./offline-data, made by `npm run android:data`) into the APK's web assets,
// where the app reads it at https://localhost/offline/... (src/lib/offlineData.ts).

import fs from "node:fs/promises";
import path from "node:path";

const SRC = path.resolve("offline-data");
const DEST = path.resolve("android/app/src/main/assets/public/offline");

const exists = (p) => fs.access(p).then(() => true, () => false);

if (!(await exists(path.join(SRC, "manifest.json")))) {
  console.error(
    'offline-data/ is missing. Run "npm run android:data" once to download it from Supabase.'
  );
  process.exit(1);
}

await fs.rm(DEST, { recursive: true, force: true });
await fs.cp(SRC, DEST, { recursive: true });

let files = 0;
let bytes = 0;
const walk = async (dir) => {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p);
    else {
      files++;
      bytes += (await fs.stat(p)).size;
    }
  }
};
await walk(DEST);
console.log(`Offline Bible data: ${files} files, ${(bytes / 1048576).toFixed(1)} MB → ${DEST}`);
