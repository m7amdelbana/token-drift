import { join, sep } from "node:path";
import { readAndroidXml } from "./android.js";
import { isTest, listFiles, readText } from "./files.js";
import { assetName, readColorSet, readInterfaceBuilder } from "./ios.js";
import { readSource } from "./source.js";

const LANGUAGES = { swift: "swift", kt: "kotlin", java: "java" };
const IGNORE = /token-drift:ignore(-next-line|-file)?(?![\w-])[ \t]*([a-z][a-z-]*(?:[ \t]*,[ \t]*[a-z][a-z-]*)*)?/g;

/** Reads 'token-drift:ignore' comments: line 0 stands for the whole file. */
function readIgnores(text) {
  const ignores = new Map();
  text.split("\n").forEach((line, index) => {
    for (const [, scope, checks] of line.matchAll(IGNORE)) {
      const target = { "-file": 0, "-next-line": index + 2 }[scope] ?? index + 1;
      ignores.set(target, [...(ignores.get(target) ?? []), checks ? checks.split(",").map((check) => check.trim()) : []]);
    }
  });
  return ignores;
}

/** A path as the person typed its folder: 'ios/App/Colors.swift' for the folder 'ios'. */
export const displayPath = (root, path) => join(root, path).split(sep).join("/");

/**
 * Reads every iOS and Android file in the folders: the tokens the code defines, the values it
 * hardcodes and the JSON files that might hold design tokens.
 */
export function scanProject(roots, config) {
  const definitions = [];
  const uses = [];
  const candidates = [];
  const ignores = new Map();
  const skipped = [];
  let scanned = 0;
  for (const root of roots) {
    const files = listFiles(root, config.excludes).filter((path) => !isTest(path));
    const namespaces = new Set();
    for (const path of files) {
      if (!/\.xcassets\/.+\/Contents\.json$/.test(path) || /\.\w+set\/Contents\.json$/.test(path)) continue;
      if (/"provides-namespace"\s*:\s*true/.test(readText(root, path) ?? "")) namespaces.add(path.slice(0, -"/Contents.json".length));
    }
    for (const path of files) {
      const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
      const language = LANGUAGES[extension];
      const colorSet = /\.xcassets\/(?:.+\/)?[^/]+\.colorset\/Contents\.json$/.test(path);
      const interfaceBuilder = extension === "xib" || extension === "storyboard";
      const resource = extension === "xml" && /(?:^|\/)res\/[a-z]+(?:-[\w+]+)*\/[^/]+\.xml$/.test(path);
      if (!language && !colorSet && !interfaceBuilder && !resource) {
        if (extension === "json" || extension === "tokens") candidates.push({ root, path, full: join(root, path) });
        continue;
      }
      const text = readText(root, path);
      if (text === undefined) continue;
      scanned++;
      const file = displayPath(root, path);
      if (text.includes("token-drift:ignore")) ignores.set(file, readIgnores(text));
      const platform = language === "kotlin" || language === "java" || resource ? "android" : "ios";
      const place = { file, platform };
      let found;
      try {
        if (language) found = readSource(text, language, path);
        else if (colorSet) found = { definitions: readColorSet(text, assetName(path, namespaces)), uses: [] };
        else if (interfaceBuilder) found = { definitions: [], ...readInterfaceBuilder(text) };
        else found = readAndroidXml(text, path);
      } catch (error) {
        skipped.push(`${file} (${error.message})`);
        continue;
      }
      for (const item of found.definitions) if (item.definition !== false) definitions.push({ column: 1, ...item, ...place });
      for (const item of found.uses) uses.push({ column: 1, ...item, ...place });
    }
  }
  return { definitions, uses, candidates, ignores, scanned, skipped };
}

/** Says whether a 'token-drift:ignore' comment hides a finding. */
export function isIgnored(ignores, finding) {
  const comments = ignores.get(finding.path);
  if (!comments) return false;
  return [0, finding.line].flatMap((line) => comments.get(line) ?? []).some((checks) => !checks.length || checks.includes(finding.check));
}
