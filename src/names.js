const SYNONYMS = {
  background: "bg", foreground: "fg", grey: "gray", colour: "color", space: "spacing", gap: "spacing", radii: "radius", typo: "typography",
};
const COMMON = new Set([
  "palette", "token", "theme", "primitive", "semantic", "foundation", "core", "global", "brand", "style", "design", "system", "ds", "sys", "app",
  "ui", "light", "dark", "day", "night", "default", "mode", "alias", "value", "resource", "asset", "constant", "extension", "material", "scheme",
  "scale", "unit", "number", "dimension", "dimen", "ref", "variable", "companion", "shared",
]);
const OWN = {
  color: new Set(["color"]),
  spacing: new Set(["spacing", "size"]),
  radius: new Set(["radius", "corner", "border", "rounded", "shape", "size"]),
  fontSize: new Set(["font", "text", "typography", "type", "size"]),
  fontFamily: new Set(["font", "text", "typography", "type", "family", "name"]),
};
const STEPS = new Set([
  "xxxs", "xxs", "xs", "s", "sm", "small", "smaller", "smallest", "m", "md", "med", "medium", "l", "lg", "large", "larger", "largest", "xl", "xxl",
  "xxxl", "tiny", "huge", "big", "bigger", "biggest", "normal", "regular", "default", "base", "none", "full", "half", "mini", "micro", "giant",
  "quarter", "double", "extra", "x", "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "fourteen", "sixteen", "eighteen", "twenty", "thirty", "forty",
]);
const RETIRED = new Set(["old", "legacy", "deprecated", "unused", "obsolete", "temp", "tmp", "debug", "mock", "sample", "test"]);
const KINDS = [
  ["other", /\b(?:line|letter|paragraph|word) (?:height|spacing|indent)\b|\b(?:leading|tracking|kerning|weight|opacity|alpha|duration|shadow|elevation|blur)\b/],
  ["radius", /\bradius\b|\bcorner\b|\brounded\b|\brounding\b/],
  ["fontSize", /\b(?:font|text|type) (?:\w+ )?size\b|\bsize (?:font|text|type)\b|\bpoint size\b/],
  ["spacing", /\b(?:spacing|padding|margin|inset|gutter)\b/],
];
const WEIGHTS = new Set([
  "thin", "hairline", "extralight", "ultralight", "light", "regular", "normal", "book", "roman", "medium", "semibold", "demibold", "demi", "bold",
  "extrabold", "ultrabold", "heavy", "black", "ultra", "extra", "semi", "italic", "oblique", "text", "display", "variable", "var", "vf", "it",
]);
const SYSTEM_FONTS = new Set(["system", "sanfrancisco", "applesystem", "systemui", "roboto", "sansserif", "sanserif"]);

/** Splits 'AppColors.primary500', 'primary-500' or 'Primary/500' into lower-case words: app, color, primary, 500. */
export function words(name) {
  return (
    name
      .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
      .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
      .replace(/(\p{L})(?=\p{N})|(\p{N})(?=\p{L})/gu, "$1$2 ")
      .toLowerCase()
      .match(/[\p{L}\p{N}\p{M}]+/gu) ?? []
  ).map((word) => {
    const single = /[^su]s$/.test(word) && word.length > 3 ? word.slice(0, -1) : word;
    return Object.hasOwn(SYNONYMS, single) ? SYNONYMS[single] : single;
  });
}

/** What a size is for, judging by its name: spacing, radius, fontSize, other or undefined. */
export function kindOf(path) {
  const text = path.flatMap((segment) => words(segment)).join(" ");
  return KINDS.find(([, pattern]) => pattern.test(text))?.[0];
}

export function schemeOf(...names) {
  const found = new Set(names.flatMap((name) => words(name ?? "")));
  if (found.has("dark") || found.has("night")) return "dark";
  return found.has("light") || found.has("day") ? "light" : undefined;
}

export function platformOf(...names) {
  const found = new Set(names.flatMap((name) => words(name ?? "")));
  for (const word of ["ios", "iphone", "ipados", "swift", "swiftui"]) if (found.has(word)) return "ios";
  return found.has("android") || found.has("compose") ? "android" : undefined;
}

/**
 * The endings of a name as comparable keys, longest first, without words such as 'color' or 'theme'
 * that only say where a token lives: 'AppColors.textPrimary' and 'color/text/primary' both give 'textprimary'.
 * Words like 'brand' or 'default' still count when they end the name, as in 'bg/brand'.
 * With 'known', the words that no design token uses are dropped from the start, such as a brand prefix.
 */
export function keysOf(path, family, known) {
  const own = OWN[family] ?? OWN.color;
  let segments = path.map((part) => words(part).filter((word) => !own.has(word)));
  const last = segments.findLastIndex((segment) => segment.length);
  segments = segments.map((segment, index) => segment.filter((word, at) => !COMMON.has(word) || (index === last && at === segment.length - 1))).filter((segment) => segment.length);
  if (!segments.length) segments = [path.flatMap(words)].filter((segment) => segment.length);
  if (known) {
    while (segments.length && !known.has(segments[0][0]) && segments.flat().length > 1) segments = [segments[0].slice(1), ...segments.slice(1)].filter((segment) => segment.length);
  }
  return segments.map((_, start) => {
    const used = segments.slice(start).flat();
    return { key: used.join(""), bag: start === 0 ? [...used].sort().join(" ") : undefined, full: start === 0, specific: used.length > 1 };
  });
}

/** The last part of a name without words like 'color' or 'radius': 'skeletonColor' gives 'skeleton'. */
export function lastKey(path, family) {
  const own = OWN[family] ?? OWN.color;
  const all = words(path.at(-1) ?? "");
  return (all.filter((word) => !own.has(word)).join("") || all.join(""));
}

/** Says whether a name is a step of a scale, such as 'Spacing.md', 'spacing_4' or 'fontSizeLarge'. */
export function isStep(path, family) {
  const own = OWN[family] ?? OWN.color;
  const rest = words(path.at(-1) ?? "").filter((word) => !own.has(word));
  return rest.length > 0 && rest.every((word) => STEPS.has(word) || /^\d+$/.test(word));
}

/** Names such as 'Colors.Old.primary' or 'legacyBlue' belong to an earlier design, so they aren't compared by name. */
export const isRetired = (path) => path.some((part) => words(part).some((word) => RETIRED.has(word)));

/** 'Inter-SemiBold', 'inter_bold' and 'Inter' all give 'inter'; SF Pro, Roboto and the system font give 'system'. */
export function fontKey(family) {
  const all = words(family);
  const kept = all.filter((word) => !WEIGHTS.has(word) && !/^\d+$/.test(word));
  const key = (kept.length ? kept : all).join("");
  return SYSTEM_FONTS.has(key) || /^(?:sfpro|sfui|sfcompact|sfns|applesystem)/.test(key) ? "system" : key;
}
