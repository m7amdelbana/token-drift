import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const SKIPPED = new Set(["Pods", "Carthage", "DerivedData", "SourcePackages", "node_modules", "build", "vendor", "dist", "checkouts", "intermediates", "generated"]);
const TESTS = /(?:^|\/)(?:tests?|\w*Tests?|androidTest\w*|test(?:Fixtures|Debug|Release)|Preview Content|__\w+__|test[-_]?data|[Ff]ixtures|[Mm]ocks?|[Ss]amples?|[Dd]emos?|[Ss]ample-?[Aa]pps?)(?:\/|$)|(?:Tests?|Spec)\.(?:swift|kt|java)$/;
const MAX_SIZE = 4_000_000;

export const isTest = (path) => TESTS.test(path);

/** Lists a project's own files, without dependencies, build output, hidden folders and excluded paths. */
export function listFiles(root, excluded = () => false) {
  const files = [];
  const seen = new Set();
  const visit = (folder) => {
    let entries;
    try {
      entries = readdirSync(join(root, folder), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (excluded(path)) continue;
      if (entry.isDirectory()) {
        if (SKIPPED.has(entry.name) || entry.name.startsWith(".")) continue;
        const info = statSync(join(root, path), { throwIfNoEntry: false });
        const key = info && `${info.dev}:${info.ino}`;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        visit(path);
      } else if (entry.isFile()) files.push(path);
    }
  };
  visit("");
  return files;
}

export function readText(root, path) {
  const full = join(root, path);
  if ((statSync(full, { throwIfNoEntry: false })?.size ?? 0) > MAX_SIZE) return undefined;
  try {
    return readFileSync(full, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return undefined;
  }
}
