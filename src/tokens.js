import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { displayP3, hex, hsl, linearRgb, oklab, oklch, parseCss, rgb, sameColor } from "./color.js";
import { ConfigError } from "./config.js";
import { kindOf, platformOf, schemeOf } from "./names.js";

const SPACES = { srgb: rgb, "srgb-linear": linearRgb, "display-p3": displayP3, oklab, oklch, hsl: (h, s, l, a) => hsl(h, s / 100, l / 100, a) };
const TYPES = {
  color: "color", spacing: "spacing", gap: "spacing", borderradius: "radius", radius: "radius", fontsizes: "fontSize", fontsize: "fontSize",
  fontfamilies: "fontFamily", fontfamily: "fontFamily",
};
const SIZES = new Set(["dimension", "number", "sizing", "size", "other", "float", ""]);
const SCOPES = { GAP: "spacing", CORNER_RADIUS: "radius", FONT_SIZE: "fontSize", FONT_FAMILY: "fontFamily" };
const ALIAS = /\{([^{}]+)\}/g;
const MAX_DEPTH = 20;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isToken = (node) => Object.hasOwn(node, "$value") || Object.hasOwn(node, "$ref") || (Object.hasOwn(node, "value") && (!isObject(node.value) || typeof node.type === "string"));

/** Works out '4 * (2 + 1)', with px, dp, pt, sp and rem units. Returns undefined for anything else. */
export function calculate(text) {
  const parts = text.match(/\d*\.?\d+(?:px|dp|pt|sp|rem|em)?(?![\w%.])|[-+*/()]|\S/g) ?? [];
  let at = 0;
  const factor = () => {
    const part = parts[at++];
    if (part === "-") return -factor();
    if (part === "(") {
      const value = sum();
      return parts[at++] === ")" ? value : NaN;
    }
    return /^[\d.]/.test(part ?? "") ? parseFloat(part) * (part.endsWith("em") ? 16 : 1) : NaN;
  };
  const product = () => {
    let value = factor();
    while (parts[at] === "*" || parts[at] === "/") value = parts[at++] === "*" ? value * factor() : value / factor();
    return value;
  };
  const sum = () => {
    let value = product();
    while (parts[at] === "+" || parts[at] === "-") value = parts[at++] === "+" ? value + product() : value - product();
    return value;
  };
  if (parts.length > 200) return undefined;
  const value = sum();
  return at === parts.length && Number.isFinite(value) ? value : undefined;
}

function toNumber(value) {
  if (isObject(value) && Object.hasOwn(value, "value")) return toNumber(`${value.value}${value.unit ?? ""}`);
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  return typeof value === "string" ? calculate(value) : undefined;
}

function toColor(value) {
  if (typeof value === "string") return parseCss(value);
  if (!isObject(value)) return undefined;
  const alpha = typeof value.alpha === "number" ? value.alpha : typeof value.a === "number" ? value.a : 1;
  const parts = (Array.isArray(value.components) ? value.components : [value.r, value.g, value.b]).map((part) => (part === "none" ? 0 : part));
  const space = value.colorSpace ?? "srgb";
  if (parts.length === 3 && parts.every(Number.isFinite) && Object.hasOwn(SPACES, space)) return SPACES[space](...parts, alpha);
  const fallback = typeof value.hex === "string" ? hex(value.hex.replace("#", "")) : undefined;
  return fallback && { ...fallback, a: alpha };
}

function toFamily(value) {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" ? first.split(",")[0].replace(/["']/g, "").trim() || undefined : undefined;
}

function* entriesOf(node, path = [], inherited = "") {
  const type = typeof node.$type === "string" ? node.$type : inherited;
  const token = isToken(node);
  if (token && path.length) {
    const raw = Object.hasOwn(node, "$value") ? node.$value : Object.hasOwn(node, "$ref") ? { $ref: node.$ref } : node.value;
    yield { path, type: typeof node.type === "string" && !node.$type ? node.type : type, raw, extensions: isObject(node.$extensions) ? node.$extensions : {} };
    if (!Object.hasOwn(node, "$value")) return;
  }
  for (const [key, child] of Object.entries(node)) {
    if (!isObject(child) || (key.startsWith("$") && key !== "$root")) continue;
    yield* entriesOf(child, key === "$root" ? path : [...path, ...key.split("/").filter(Boolean)], type);
  }
}

function* plainEntries(node, path = []) {
  for (const [key, child] of Object.entries(node)) {
    const next = [...path, ...key.split("/").filter(Boolean)];
    if (isObject(child)) yield* plainEntries(child, next);
    else if (!key.startsWith("$") && (typeof child === "number" || typeof child === "string")) yield { path: next, type: "", raw: child, extensions: {} };
  }
}

const list = (value) => (Array.isArray(value) ? value : isObject(value) ? Object.values(value) : []).filter(isObject);

/** Figma's REST API: every mode of a collection becomes its own document. */
function readVariables(data, file) {
  const variables = new Map(list(data.variables).map((variable) => [variable.id, variable]));
  const collections = new Map(list(data.variableCollections).map((collection) => [collection.id, collection]));
  const valueOf = (variable, mode, depth = 0) => {
    const collection = collections.get(variable?.variableCollectionId);
    const values = isObject(variable?.valuesByMode) ? variable.valuesByMode : {};
    const match = list(collection?.modes).find((item) => item.name === mode.name)?.modeId;
    const value = values[mode.modeId] ?? values[match] ?? values[collection?.defaultModeId] ?? Object.values(values)[0];
    return value?.type === "VARIABLE_ALIAS" && depth < MAX_DEPTH ? valueOf(variables.get(value.id), mode, depth + 1) : value;
  };
  return [...collections.values()].flatMap((collection) =>
    list(collection.modes).map((mode) => ({
      file,
      names: [mode.name],
      entries: [...variables.values()]
        .filter((variable) => variable.variableCollectionId === collection.id && !variable.deletedButReferenced && typeof variable.name === "string")
        .map((variable) => ({
          path: variable.name.split("/").filter(Boolean),
          type: { COLOR: "color", FLOAT: "number", STRING: "string" }[variable.resolvedType] ?? "boolean",
          raw: valueOf(variable, mode),
          extensions: { "com.figma.scopes": variable.scopes, "com.figma.codeSyntax": variable.codeSyntax },
        })),
    })),
  );
}

function readDocuments(file) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new ConfigError(`${file}: ${error.message}`);
  }
  if (!isObject(data)) throw new ConfigError(`${file}: expected a JSON object`);
  const api = isObject(data.meta) ? data.meta : data;
  if (api.variables && api.variableCollections) return readVariables(api, file);
  if (Array.isArray(data.resolutionOrder)) throw new ConfigError(`${file}: this is a resolver file, so give the token files that it lists instead`);
  const name = basename(file).replace(/(?:\.tokens)?\.json$|\.tokens$/i, "");
  if (Object.hasOwn(data, "$themes") || Object.hasOwn(data, "$metadata")) {
    return Object.entries(data)
      .filter(([key, set]) => !key.startsWith("$") && isObject(set))
      .map(([key, set]) => ({ file, names: [key], entries: [...entriesOf(set)] }));
  }
  const mode = data.$extensions?.["com.figma.modeName"];
  const entries = [...entriesOf(data)];
  return [{ file, names: [typeof mode === "string" ? mode : "", name], entries: entries.length ? entries : [...plainEntries(data)] }];
}

/** Finds '{a.b}' in the documents that fit best: the same one, then the same mode and platform, then shared ones. */
function createResolver(documents) {
  const indexes = new Map(documents.map((document) => [document, new Map(document.entries.map((entry) => [entry.path.join("."), entry]))]));
  const distance = (own, wanted) => (own === undefined ? 1 : own === wanted ? 0 : 4);
  const find = (name, from, mode) => {
    const rank = (document) => (document === from ? -1 : distance(document.scheme, mode.scheme) + 2 * distance(document.platform, mode.platform));
    const matches = documents.filter((document) => indexes.get(document).has(name)).sort((one, two) => rank(one) - rank(two));
    return matches.length ? { document: matches[0], entry: indexes.get(matches[0]).get(name) } : undefined;
  };
  const resolve = (value, document, mode, depth = 0) => {
    if (depth > MAX_DEPTH) return undefined;
    const follow = (name) => {
      const target = find(name.trim().replaceAll("/", ".").replace(/\.\$root$/, ""), document, mode);
      return target && resolve(target.entry.raw, target.document, mode, depth + 1);
    };
    if (typeof value === "string" && value.includes("{")) {
      const whole = /^\{([^{}]+)\}$/.exec(value.trim());
      if (whole) return follow(whole[1]);
      let missing = false;
      const text = value.replace(ALIAS, (_, name) => {
        const part = follow(name);
        missing ||= part === undefined || typeof part === "object";
        return part;
      });
      return missing ? undefined : text;
    }
    if (Array.isArray(value)) return value.map((item) => resolve(item, document, mode, depth + 1));
    if (!isObject(value)) return value;
    if (typeof value.$ref === "string") return value.$ref.startsWith("#/") ? follow(value.$ref.slice(2).replace(/\/\$value$/, "")) : undefined;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item, document, mode, depth + 1)]));
  };
  return resolve;
}

function usesOf({ path, type, extensions }) {
  const known = type.toLowerCase();
  if (Object.hasOwn(TYPES, known)) return [TYPES[known]];
  const scopes = extensions["com.figma.scopes"] ?? extensions["com.figma"]?.scopes;
  const narrow = Array.isArray(scopes) && scopes.length && !scopes.includes("ALL_SCOPES");
  if (narrow) return scopes.filter((scope) => Object.hasOwn(SCOPES, scope)).map((scope) => SCOPES[scope]);
  if (known === "string") return /\bfamil/i.test(path.join(" ")) ? ["fontFamily"] : [];
  const kind = SIZES.has(known) ? kindOf(path) : undefined;
  return kind && kind !== "other" ? [kind] : [];
}

function codeNames(extensions) {
  const syntax = extensions["com.figma.codeSyntax"] ?? extensions["com.figma"]?.codeSyntax;
  const names = Object.entries(isObject(syntax) ? syntax : {}).filter(([, name]) => typeof name === "string" && /^[\p{L}_$@`.][^\s"']*$/u.test(name));
  return Object.fromEntries(names.map(([platform, name]) => [platform.toLowerCase(), name.replace(/^@color\/|^@dimen\/|^R\.(?:color|dimen)\.|`/g, "").split(/[./]/).filter(Boolean)]));
}

/** Turns one entry into values: a typography token also holds a font size and a font, and a shadow holds colours. */
function valuesOf(entry, value) {
  const uses = usesOf(entry);
  if (uses.includes("fontFamily")) return [{ kind: "fontFamily", value: toFamily(value) }];
  const type = entry.type.toLowerCase();
  if (isObject(value) && (Object.hasOwn(value, "fontSize") || Object.hasOwn(value, "fontFamily"))) {
    return [
      { kind: "number", uses: ["fontSize"], value: toNumber(value.fontSize), text: true },
      { kind: "fontFamily", value: toFamily(value.fontFamily), part: "fontFamily" },
    ];
  }
  if (type === "color" || type === "") {
    const color = toColor(value);
    if (color) return [{ kind: "color", value: color }];
  }
  if (uses.length || SIZES.has(type)) return [{ kind: "number", uses, value: toNumber(value) }];
  if (/shadow|gradient|border/.test(type)) {
    const parts = (Array.isArray(value) ? value : [value]).filter(isObject).map((part) => toColor(part.color));
    return parts.filter(Boolean).map((color, index) => ({ kind: "color", value: color, part: `color${index}` }));
  }
  return [];
}

const same = (kind, one, two) => (kind === "color" ? sameColor(one, two) : kind === "number" ? Math.abs(one - two) < 0.01 : one === two);

/** Joins variants that only differ in 'key' when their values are the same. */
function merge(kind, variants, key, other) {
  const groups = new Map();
  for (const variant of variants) groups.set(variant[other], [...(groups.get(variant[other]) ?? []), variant]);
  return [...groups.values()].flatMap((group) => (group.length > 1 && group.every((variant) => same(kind, variant.value, group[0].value)) ? [{ ...group[0], [key]: undefined }] : group));
}

/** Reads token files into { name, path, kind, uses, code, variants }, with one variant for each mode. */
export function loadTokens(files) {
  const documents = files.flatMap(readDocuments).filter((document) => document.entries.length);
  for (const document of documents) {
    document.scheme = schemeOf(document.names[0]) ?? schemeOf(...document.names);
    document.platform = platformOf(...document.names);
  }
  const resolve = createResolver(documents);
  const schemes = documents.some((document) => document.scheme) ? ["light", "dark"] : [undefined];
  const platforms = documents.some((document) => document.platform) ? ["ios", "android"] : [undefined];
  const tokens = new Map();
  const unresolved = new Set();
  for (const document of documents) {
    const modes = (document.scheme ? [document.scheme] : schemes).flatMap((scheme) => (document.platform ? [document.platform] : platforms).map((platform) => ({ scheme, platform })));
    for (const entry of document.entries) {
      const name = entry.path.join("/");
      const found = new Map();
      for (const mode of modes) {
        const value = resolve(entry.raw, document, mode);
        if (value === undefined) unresolved.add(name);
        else for (const { kind, uses = [], part = "", text, value: result } of valuesOf(entry, value)) {
          if (result === undefined) continue;
          const id = `${kind}:${name}:${part}`;
          if (!found.has(id)) found.set(id, { kind, uses, part, text, variants: [] });
          found.get(id).variants.push({ ...mode, value: result });
        }
      }
      for (const [id, { kind, uses, part, text, variants }] of found) {
        if (!tokens.has(id)) tokens.set(id, { name, path: entry.path, kind, uses: new Set(), part: Boolean(part), text: Boolean(text), code: {}, file: document.file, variants: [] });
        const token = tokens.get(id);
        if (document.scheme !== "dark" && token.dark) Object.assign(token, { file: document.file, dark: false });
        token.dark ??= document.scheme === "dark";
        uses.forEach((use) => token.uses.add(use));
        Object.assign(token.code, codeNames(entry.extensions));
        token.variants.push(...merge(kind, document.platform ? variants : merge(kind, variants, "platform", "scheme"), "scheme", "platform"));
      }
    }
  }
  const known = new Set([...tokens.values()].map((token) => token.name));
  return { tokens: [...tokens.values()], unresolved: [...unresolved].filter((name) => !known.has(name)) };
}

/** The accepted light and dark values of a token on one platform. */
export function valuesFor(token, platform) {
  const own = token.variants.filter((variant) => variant.platform === platform);
  const shared = token.variants.filter((variant) => !variant.platform);
  const variants = own.length ? own : shared.length ? shared : token.variants;
  const pick = (scheme) => {
    const exact = variants.filter((variant) => variant.scheme === scheme);
    const values = (exact.length ? exact : variants.filter((variant) => !variant.scheme)).map((variant) => variant.value);
    return values.filter((value, index) => values.findIndex((other) => same(token.kind, value, other)) === index);
  };
  const [light, dark] = [pick("light"), pick("dark")];
  return { light: light.length ? light : dark, dark: dark.length ? dark : light };
}

const TOKEN_FILE = /(?:^|[._-])(?:design-?)?tokens?\.json$|\.tokens$/i;

/** Lists the JSON files in a folder, or finds token files by their name. */
export function tokenFiles(path) {
  const info = statSync(path, { throwIfNoEntry: false });
  if (!info) throw new ConfigError(`'${path}' doesn't exist`);
  if (!info.isDirectory()) return [path];
  return readdirSync(path, { withFileTypes: true })
    .sort((one, two) => (one.name < two.name ? -1 : 1))
    .flatMap((entry) => {
      const child = join(path, entry.name);
      if (entry.isDirectory()) return entry.name.startsWith(".") || entry.name === "node_modules" ? [] : tokenFiles(child);
      return /\.(?:json|tokens)$/i.test(entry.name) && !entry.name.startsWith("$") ? [child] : [];
    });
}

/** Keeps the files that look like tokens, for when no token file was given. */
export function discover(paths) {
  return paths.filter((path) => {
    if (!TOKEN_FILE.test(basename(path))) return false;
    try {
      return readDocuments(path).some((document) => document.entries.some((entry) => TYPES[entry.type.toLowerCase()] || SIZES.has(entry.type.toLowerCase())));
    } catch {
      return false;
    }
  });
}
