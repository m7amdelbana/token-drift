import { isRetired, keysOf, words } from "./names.js";

export const FAMILIES = ["color", "spacing", "radius", "fontSize", "fontFamily"];

/** What a token can be compared with: color, spacing, radius, fontSize or fontFamily. */
export function familiesOf(token) {
  if (token.kind === "color") return ["color"];
  if (token.kind === "fontFamily") return ["fontFamily"];
  return [...token.uses].filter((use) => use === "spacing" || use === "radius" || use === "fontSize");
}

const unique = (items) => [...new Set(items)];
const add = (map, key, value) => map.set(key, [...(map.get(key) ?? []), value]);
const lower = (text) => text.toLowerCase();
const endsWith = (path, suffix) => suffix.length <= path.length && suffix.every((part, index) => lower(part) === lower(path[path.length - suffix.length + index]));

/**
 * Finds the design tokens that a token in code stands for. In order: the 'names' option, Figma's
 * code syntax, the same words ('textPrimary' and 'text/primary'), the same words in another order,
 * and a distinctive ending that only one token has ('gray100' and 'neutral/gray/100').
 */
export function createMatcher(tokens, names = {}) {
  const indexes = Object.fromEntries(FAMILIES.map((family) => [family, { keys: new Map(), bags: new Map() }]));
  const syntax = new Map();
  const byName = new Map();
  for (const token of tokens) {
    for (const family of familiesOf(token)) {
      for (const key of keysOf(token.path, family)) {
        add(indexes[family].keys, key.key, { token, full: key.full });
        if (key.bag) add(indexes[family].bags, key.bag, token);
      }
    }
    for (const [platform, segments] of Object.entries(token.code)) if (segments.length) add(syntax, `${platform}:${lower(segments.at(-1))}`, { token, segments });
    add(byName, lower(token.path.join("/")), token);
  }
  const tokenWords = new Map(tokens.map((token) => [token, token.path.flatMap(words)]));
  const known = new Set([...tokenWords.values()].flat());
  const narrow = (path, found) => {
    if (found.length < 2) return found;
    const own = new Set(path.flatMap(words));
    const score = (token) => tokenWords.get(token).filter((word) => own.has(word)).length;
    const best = Math.max(...found.map(score));
    return found.filter((token) => score(token) === best);
  };
  const configured = Object.entries(names).map(([code, token]) => ({ code: code.split(/[./]/).filter(Boolean), token: lower(token.split(/[./]/).filter(Boolean).join("/")) }));

  const byWords = (path, family, strict) => {
    const { keys, bags } = indexes[family];
    const all = keysOf(path, family, known);
    if (!all.length || (strict && !all[0].specific)) return [];
    const exact = (keys.get(all[0].key) ?? []).filter((entry) => entry.full).map((entry) => entry.token);
    if (exact.length) return unique(exact);
    const reordered = bags.get(all[0].bag) ?? [];
    if (reordered.length) return unique(reordered);
    for (const key of all) {
      if (!key.specific) break;
      const found = unique((keys.get(key.key) ?? []).filter((entry) => entry.full !== key.full).map((entry) => entry.token));
      if (found.length) return found.length === 1 ? found : [];
    }
    return [];
  };

  /** Returns { tokens, family } for a path seen on a platform, given the families it could belong to. */
  return (path, platform, families) => {
    const fits = (token) => familiesOf(token).find((family) => families.includes(family));
    for (const { code, token } of configured) {
      if (!endsWith(path, code)) continue;
      const found = (byName.get(token) ?? []).filter(fits);
      if (found.length) return { tokens: narrow(path, found), family: fits(found[0]) };
    }
    if (isRetired(path)) return undefined;
    const coded = (syntax.get(`${platform}:${lower(path.at(-1))}`) ?? []).filter(({ token }) => fits(token));
    if (coded.length) {
      const exact = coded.filter(({ segments }) => endsWith(path, segments));
      const found = narrow(path, unique((exact.length ? exact : coded).map(({ token }) => token)));
      return { tokens: found, family: fits(found[0]) };
    }
    const results = families.map((family) => ({ family, tokens: narrow(path, byWords(path, family, families.length > 1)) })).filter((result) => result.tokens.length);
    return results.length === 1 ? results[0] : undefined;
  };
}
