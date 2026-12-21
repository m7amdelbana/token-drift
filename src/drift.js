import { readFileSync } from "node:fs";
import { sep } from "node:path";
import { CHECKS } from "./checks.js";
import { difference, format, labOf, sameColor, sameRgb } from "./color.js";
import { ConfigError } from "./config.js";
import { createMatcher, familiesOf } from "./match.js";
import { fontKey, isStep, keysOf, kindOf, lastKey, words } from "./names.js";
import { isIgnored, scanProject } from "./project.js";
import { discover, loadTokens, tokenFiles, valuesFor } from "./tokens.js";

const PLATFORMS = { ios: "iOS", android: "Android" };
const SCALE_CHECKS = { spacing: "spacing", radius: "corner-radius", fontSize: "font-size" };
const SCALE_NAMES = { spacing: "the spacing scale", radius: "the corner radius scale", fontSize: "the type scale" };
const ALLOW_LISTS = { spacing: "spacing", radius: "radius", fontSize: "fontSizes" };
const ICON_FONTS = /icon|awesome|symbol|glyph|emoji|fontello|icomoon/i;
const ORDER = Object.keys(CHECKS);

const add = (map, key, value) => map.set(key, [...(map.get(key) ?? []), value]);
const number = (value) => String(Math.round(value * 100) / 100);
const show = (family, value) => (family === "color" ? format(value) : family === "fontFamily" ? value : number(value));
const percent = (alpha) => `${Math.round(alpha * 100)}%`;
const isPure = (color) => color.a > 0.994 && ["r", "g", "b"].every((channel) => Math.abs(color[channel] - color.r) * 255 < 1.5) && (color.r * 255 < 1.5 || color.r * 255 > 253.5);

function same(family, one, two) {
  if (family === "color") return sameColor(one, two) || (one.alternative !== undefined && sameColor(one.alternative, two));
  if (family === "fontFamily") return fontKey(one) === fontKey(two);
  return Math.abs(one - two) < 0.01;
}

function displayOf(definition, family) {
  if (definition.asset) return definition.path.join("/");
  if (definition.resource) return `@${(family ?? (definition.type === "number" ? "number" : "color")) === "color" ? "color" : "dimen"}/${definition.path.join("_")}`;
  return definition.path.join(".");
}

/** In code without design tokens, only real scales count: steps like 'Spacing.md', or text styles in a typography type. */
function inScale(item) {
  if (item.family === "color" || item.family === "fontFamily") return true;
  if (item.definition.type === "font") return item.path.slice(0, -1).some((part) => words(part).some((word) => ["typography", "font", "text", "type", "style"].includes(word)));
  return isStep(item.path, item.family);
}

/** Turns the code's definitions into values, following references to other definitions, asset catalogs and resources. */
function resolveDefinitions(definitions) {
  const byLast = new Map();
  const assets = new Map();
  const resources = new Map();
  for (const definition of definitions) {
    if (definition.asset) add(assets, definition.path.join("/").toLowerCase(), definition);
    else if (definition.resource) add(resources, definition.path.at(-1), definition);
    else add(byLast, `${definition.platform}:${definition.path.at(-1)}`, definition);
  }
  const targetsOf = (definition) => {
    if (definition.type === "asset") return (assets.get(definition.name.toLowerCase()) ?? []).filter((target) => target.platform === definition.platform);
    if (definition.type !== "ref" || !definition.parts.length) return [];
    if (definition.resource) return (resources.get(definition.parts.at(-1)) ?? []).filter((target) => target.platform === definition.platform);
    const own = definition.path.join(".");
    const parts = definition.parts;
    const found = (byLast.get(`${definition.platform}:${parts.at(-1)}`) ?? []).filter(
      (target) => target.path.join(".") !== own && parts.every((part, index) => target.path[target.path.length - parts.length + index] === part),
    );
    const container = definition.path.slice(0, -1).join(".");
    const near = found.filter((target) => target.path.slice(0, -1).join(".") === container);
    const local = found.filter((target) => target.file === definition.file);
    const picked = near.length ? near : local.length ? local : found;
    return new Set(picked.map((target) => target.path.join("."))).size === 1 ? picked : [];
  };
  const valuesOf = (definition, depth = 0) => {
    if (depth > 8) return [];
    if (definition.type === "color" || definition.type === "number") return [{ type: definition.type, value: definition.value, scheme: definition.scheme }];
    if (definition.type === "font") {
      return [
        ...(definition.size !== undefined ? [{ type: "fontSize", value: definition.size, scheme: definition.scheme }] : []),
        ...(definition.family ? [{ type: "fontFamily", value: definition.family, scheme: definition.scheme }] : []),
      ];
    }
    const results = [];
    for (const target of targetsOf(definition)) {
      for (const found of valuesOf(target, depth + 1)) {
        if (definition.scheme && found.scheme && found.scheme !== definition.scheme) continue;
        const value = found.type === "color" && definition.alpha !== undefined ? { ...found.value, a: found.value.a * definition.alpha, alternative: undefined } : found.value;
        results.push({ ...found, value, scheme: definition.scheme ?? found.scheme, via: found.via ?? target });
      }
    }
    return results;
  };

  const items = [];
  for (const definition of definitions) {
    for (const found of valuesOf(definition)) {
      let family = found.type;
      if (family === "number") {
        const kind = kindOf(definition.path);
        if (kind === "other") continue;
        family = kind ?? "number";
      }
      if (family !== "color" && family !== "fontFamily" && !Number.isFinite(found.value)) continue;
      items.push({ ...found, family, definition, platform: definition.platform, path: definition.path, display: displayOf(definition, family), file: definition.file, line: definition.line, column: definition.column });
    }
  }
  const groups = new Map();
  for (const item of items) add(groups, `${item.platform}|${item.display}|${item.family}`, item);
  for (const group of groups.values()) if (group.some((item) => item.scheme === "dark")) for (const item of group) item.scheme ??= "light";
  return items;
}

/** The colours, scales and fonts that code is compared with: the design tokens, or the code's own tokens. */
function createReference(entries, nearColor, minimum) {
  const colors = entries.filter((entry) => entry.family === "color");
  const cache = new Map();
  const reach = nearColor * 7 + 1;
  const scale = (family) => {
    const values = new Map();
    for (const entry of entries) if (entry.family === family && !values.has(number(entry.value))) values.set(number(entry.value), entry);
    return values.size >= minimum ? [...values.values()].sort((one, two) => one.value - two.value) : [];
  };
  const scales = { spacing: scale("spacing"), radius: scale("radius"), fontSize: scale("fontSize") };
  const fonts = new Map();
  for (const entry of entries) if (entry.family === "fontFamily" && !fonts.has(fontKey(entry.value))) fonts.set(fontKey(entry.value), entry.value);

  const lookup = (color) => {
    const key = `${color.r},${color.g},${color.b},${color.a}`;
    if (cache.has(key)) return cache.get(key);
    const exact = colors.filter((entry) => sameColor(entry.value, color)).sort((one, two) => Number(one.dark ?? false) - Number(two.dark ?? false) || one.name.length - two.name.length);
    let result = { exact };
    if (!exact.length) {
      const tinted = colors.find((entry) => sameRgb(entry.value, color) && entry.value.a > 0.994);
      let best;
      const [l, a, b] = labOf(color);
      for (const entry of colors) {
        const [l2, a2, b2] = labOf(entry.value);
        if (Math.hypot(l - l2, a - a2, b - b2) > reach) continue;
        const delta = difference(color, entry.value);
        if (delta < nearColor && (!best || delta < best.delta - 1e-9 || (Math.abs(delta - best.delta) < 1e-9 && entry.name.length < best.entry.name.length))) best = { entry, delta };
      }
      result = { exact, tinted, near: best };
    }
    cache.set(key, result);
    return result;
  };
  return {
    hasColors: colors.length > 0,
    lookup: (color) => {
      const found = lookup(color);
      if (!found.exact.length && color.alternative) {
        const other = lookup(color.alternative);
        if (other.exact.length) return other;
      }
      return found;
    },
    scales,
    fonts,
  };
}

function nearest(scale, value) {
  const below = scale.filter((entry) => entry.value < value).at(-1);
  const above = scale.find((entry) => entry.value > value);
  return [below, above].filter(Boolean).map((entry) => `${number(entry.value)} ${entry.name}`).join(", ");
}

/** Compares the scanned code with the tokens and returns the findings, before severities and ignore comments. */
export function compare(project, tokens, config) {
  const findings = [];
  const report = (check, place, message, subject = message) => findings.push({ check, path: place.file, line: place.line, column: place.column ?? 1, message, subject });
  const items = resolveDefinitions(project.definitions);
  const hasTokens = tokens.length > 0;
  const matched = new Map();
  const unmatched = [];

  if (hasTokens) {
    const matcher = createMatcher(tokens, config.names);
    const cache = new Map();
    for (const item of items) {
      const families = item.family === "number" ? ["spacing", "radius", "fontSize"] : [item.family];
      const key = `${item.platform}|${item.path.join("\u0000")}|${families}`;
      if (!cache.has(key)) cache.set(key, matcher(item.path, item.platform, families));
      const match = cache.get(key);
      if (!match) {
        unmatched.push(item);
        continue;
      }
      const family = match.family;
      for (const token of match.tokens) add(matched, `${item.platform}|${family}`, token);
      const pool = (token) => {
        const values = valuesFor(token, item.platform);
        return item.scheme === "dark" ? values.dark : item.scheme === "light" ? values.light : [...values.light, ...values.dark];
      };
      if (match.tokens.some((token) => pool(token).some((value) => same(family, item.value, value)))) continue;
      if (match.tokens.length !== 1) continue;
      const [token] = match.tokens;
      const values = valuesFor(token, item.platform);
      const expected = (item.scheme === "dark" ? values.dark : values.light).map((value) => show(family, value));
      if (!expected.length) continue;
      const dark = item.scheme === "dark" ? " in dark mode" : "";
      const via = item.via ? ` (from ${displayOf(item.via)})` : "";
      report("token-value", item, `${item.display} is ${show(family, item.value)}${dark}, but the token ${token.name} is ${[...new Set(expected)].join(" or ")}${via}`);
    }
  }

  const referenceFor = new Map();
  const reference = (platform) => {
    if (!referenceFor.has(platform)) {
      const entries = hasTokens
        ? tokens.flatMap((token) => {
            const values = valuesFor(token, platform);
            return familiesOf(token).flatMap((family) => [...values.light.map((value) => ({ family, value, name: token.name })), ...values.dark.map((value) => ({ family, value, name: token.name, dark: true }))]);
          })
        : items.filter((item) => item.platform === platform && inScale(item)).map((item) => ({ family: item.family, value: item.value, name: item.display, dark: item.scheme === "dark" }));
      referenceFor.set(platform, createReference(entries, config.nearColor, hasTokens ? 2 : 3));
    }
    return referenceFor.get(platform);
  };
  const allowedColor = (color) => color.a < 0.002 || config.allowed.colors.some((allowed) => sameColor(allowed, color));

  const said = (item, text) => `${item.display} is ${text}${item.scheme === "dark" ? " in dark mode" : ""}`;

  /** Checks a hardcoded colour, or with 'item', a colour that the code defines under a name no token has. */
  const checkColor = (place, color, item) => {
    const known = reference(place.platform);
    if (!known.hasColors || allowedColor(color)) return;
    const found = known.lookup(color);
    const text = format(color);
    if (found.exact.length) {
      if (item) return;
      const names = [...new Set(found.exact.map((entry) => entry.name))];
      report("hardcoded-color", place, `${text} is the token ${names[0]}${names.length > 1 ? ` (and ${names.length - 1} more)` : ""}`);
    } else if (found.tinted && !item) {
      report("hardcoded-color", place, `${text} is the token ${found.tinted.name} at ${percent(color.a)} opacity`);
    } else if (found.near) {
      const { entry, delta } = found.near;
      const close = `close to the token ${entry.name} ${format(entry.value)} (difference ${delta.toFixed(1)})`;
      report("near-color", place, item ? `${said(item, text)}, ${close}` : `${text} is ${close}`);
    } else if (!isPure(color)) {
      report("unknown-color", place, item ? `${said(item, text)}, which matches no token` : `${text} matches no token`);
    }
  };
  const checkScale = (place, family, value, item) => {
    const scale = reference(place.platform).scales[family];
    const size = Math.abs(value);
    if (!scale?.length || size <= 1 || (family === "radius" && size >= 100)) return;
    if (scale.some((entry) => Math.abs(entry.value - size) < 0.01)) return;
    if ((config.allowed[ALLOW_LISTS[family]] ?? []).some((allowed) => Math.abs(allowed - size) < 0.01)) return;
    const off = `${SCALE_NAMES[family]} (nearest: ${nearest(scale, size)})`;
    report(SCALE_CHECKS[family], place, item ? `${said(item, number(size))}, which isn't on ${off}` : `${number(size)} isn't on ${off}`);
  };
  const checkFont = (place, family, item) => {
    const fonts = reference(place.platform).fonts;
    if (!fonts.size || ICON_FONTS.test(family) || fonts.has(fontKey(family))) return;
    if (config.allowed.fonts.some((allowed) => fontKey(allowed) === fontKey(family))) return;
    const list = `the token fonts (${[...fonts.values()].join(", ")})`;
    const name = fontKey(family) === "system" ? "the system font" : family;
    report("font-family", place, item ? `${item.display} uses ${name}, which isn't one of ${list}` : `${name === family ? `The font ${family}` : "The system font"} isn't one of ${list}`);
  };

  if (hasTokens) {
    for (const item of unmatched) {
      if (item.family === "color") checkColor(item, item.value, item);
      else if (item.family === "fontFamily") checkFont(item, item.value, item);
      else if (SCALE_CHECKS[item.family]) checkScale(item, item.family, item.value, item);
    }
    const platforms = new Set(items.map((item) => item.platform));
    for (const platform of platforms) {
      for (const family of ["color", "spacing", "radius", "fontSize", "fontFamily"]) {
        const found = new Set(matched.get(`${platform}|${family}`) ?? []);
        const all = tokens.filter((token) => !token.part && familiesOf(token).includes(family));
        if (found.size < 3 || found.size / all.length < 0.5) continue;
        for (const token of all) if (!found.has(token)) report("missing-token", { file: token.file.split(sep).join("/"), line: lineOf(token), column: 1 }, `${token.name} isn't defined in the ${PLATFORMS[platform]} code`);
      }
    }
  }

  const crossPlatform = hasTokens ? unmatched : items;
  const byKey = new Map();
  for (const item of crossPlatform) {
    if (!["color", "spacing", "radius", "fontSize", "fontFamily"].includes(item.family)) continue;
    const key = keysOf(item.path, item.family)[0]?.key;
    if (key) add(byKey, `${item.family}|${key}`, item);
  }
  for (const group of byKey.values()) {
    const ios = group.filter((item) => item.platform === "ios");
    const android = group.filter((item) => item.platform === "android");
    if (!ios.length || !android.length) continue;
    const family = group[0].family;
    for (const scheme of ["light", "dark"]) {
      const pick = (list) => list.filter((item) => (scheme === "dark" ? item.scheme === "dark" : item.scheme !== "dark"));
      const distinct = (list) => list.filter((item, index) => list.findIndex((other) => same(family, other.value, item.value)) === index);
      const [one, two] = [distinct(pick(ios)), distinct(pick(android))];
      if (one.length !== 1 || two.length !== 1 || same(family, two[0].value, one[0].value)) continue;
      if (lastKey(one[0].path, family) !== lastKey(two[0].path, family)) continue;
      const dark = scheme === "dark" ? " in dark mode" : "";
      const where = one[0].file.endsWith("/Contents.json") ? one[0].file.split("/").at(-2) : `${one[0].file.split("/").at(-1)}:${one[0].line}`;
      report("platform-value", two[0], `${two[0].display} is ${show(family, two[0].value)} on Android${dark}, but ${one[0].display} is ${show(family, one[0].value)} on iOS (${where})`);
    }
  }

  for (const use of project.uses) {
    if (use.kind === "color") checkColor(use, use.value);
    else if (use.kind === "fontFamily") checkFont(use, use.value);
    else if (SCALE_CHECKS[use.kind]) checkScale(use, use.kind, use.value);
  }
  return findings;
}

const lines = new Map();

/** The line of a token in its file: each part of its name is looked for after the part before it. */
function lineOf(token) {
  if (!lines.has(token.file)) {
    try {
      lines.set(token.file, readFileSync(token.file, "utf8").split("\n"));
    } catch {
      lines.set(token.file, []);
    }
  }
  const text = lines.get(token.file);
  let at = 0;
  for (const part of token.path) {
    const found = text.findIndex((line, index) => index >= at && line.includes(`"${part}"`));
    if (found === -1) return at + 1;
    at = found;
  }
  return at + 1;
}

/** Finds token files in the scanned folders, keeping the top folder that holds most of them. */
function discoverTokens(candidates) {
  const found = new Set(discover(candidates.map((candidate) => candidate.full)));
  const folders = new Map();
  for (const candidate of candidates) {
    if (found.has(candidate.full)) add(folders, `${candidate.root}\u0000${candidate.path.includes("/") ? candidate.path.split("/")[0] : ""}`, candidate.full);
  }
  return [...folders.values()].sort((one, two) => two.length - one.length)[0] ?? [];
}

/** Checks app folders against design token files, or against the code's own tokens when there are none. */
export function checkProject(roots, config, tokenPaths = []) {
  const project = scanProject(roots, config);
  const given = [...tokenPaths, ...config.tokens];
  const files = given.length ? [...new Set(given.flatMap(tokenFiles))] : discoverTokens(project.candidates);
  const { tokens, unresolved } = files.length ? loadTokens(files) : { tokens: [], unresolved: [] };
  if (given.length && !tokens.length) throw new ConfigError(`no colour, size or font tokens in ${given.join(", ")}`);
  const seen = new Set();
  const findings = [];
  for (const finding of compare(project, tokens, config)) {
    finding.severity = config.severity(finding.check);
    const identity = `${finding.check}|${finding.path}|${finding.line}|${finding.column}|${finding.message}`;
    if (finding.severity === "off" || seen.has(identity) || isIgnored(project.ignores, finding)) continue;
    seen.add(identity);
    findings.push(finding);
  }
  const rank = { error: 0, warning: 1, note: 2 };
  const order = (one, two) => (one < two ? -1 : one > two ? 1 : 0);
  findings.sort((one, two) => rank[one.severity] - rank[two.severity] || ORDER.indexOf(one.check) - ORDER.indexOf(two.check) || order(one.path, two.path) || one.line - two.line || order(one.message, two.message));
  return { findings, scanned: project.scanned, skipped: project.skipped, tokens: { files: files.map((file) => file.split(sep).join("/")), count: tokens.length, unresolved } };
}
