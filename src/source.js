import { displayP3, gray, hex, hsb, rgb } from "./color.js";
import { argumentsOf, calleeOf, chainStart, contextOf, lex, modifiersBefore, structure, TOKEN_NAME, touching } from "./lexer.js";
import { kindOf, schemeOf } from "./names.js";

const COLOR_TYPES = /^(?:Color|UIColor|NSColor|CGColor|SwiftUI\.Color|colorLiteral|init)$/;
const HEX_CALL = /hex|rgb|argb|colou?r/i;
const HEX_LABEL = /^(?:hex\w*|rgb\w*|argb\w*|colou?r\w*|value|string|code|fromHex|_)$/i;
const ALPHA_LABELS = ["alpha", "opacity", "a"];
const LIGHT_LABELS = /^(?:light|lightMode|lightColor|day|any|anyAppearance|default|normal)$/;
const DARK_LABELS = /^(?:dark|darkMode|darkColor|night)$/;
const PASS_LABELS = new Set(["uiColor", "nsColor", "cgColor", "color", "_"]);
const ASSET_CALLS = /^(?:(?:UI|NS|SwiftUI\.)?Color|ColorAsset|colorResource|ContextCompat\.getColor|getColor|ColorProvider|ResourcesCompat\.getColor)$/;
const SYSTEM = { white: gray(1), black: gray(0), clear: gray(0, 0), White: gray(1), Black: gray(0), Transparent: gray(0, 0), WHITE: gray(1), BLACK: gray(0), TRANSPARENT: gray(0, 0) };
const UNITS = new Set(["dp", "sp", "f", "toFloat", "toDouble", "cgFloat", "pt", "px"]);
const SPACING_LABELS = /^(?:spacing|horizontalSpacing|verticalSpacing|interItemSpacing|interGroupSpacing|itemSpacing|columnSpacing|rowSpacing|minLength|contentPadding|horizontalPadding|verticalPadding)$/;
const RADIUS_LABELS = /^(?:cornerRadius|topLeadingRadius|topTrailingRadius|bottomLeadingRadius|bottomTrailingRadius|radius|cornerSize)$/;
const EDGE_LABELS = new Set(["top", "left", "bottom", "right", "leading", "trailing", "start", "end", "horizontal", "vertical", "all"]);
const SPACING_CALLS = /^(?:padding|paddingFromBaseline|absolutePadding|PaddingValues|spacedBy|contentMargins|safeAreaPadding|listRowSpacing|setCustomSpacing|EdgeInsets|UIEdgeInsets|NSDirectionalEdgeInsets|NSEdgeInsets|WindowInsets)$/;
const RADIUS_CALLS = /^(?:cornerRadius|RoundedCornerShape|AbsoluteRoundedCornerShape|CutCornerShape|CornerSize|RoundedRectangle|UnevenRoundedRectangle|roundedCorners?|clipShape)$/;
const EDGE_ANCHORS = /^(?:leading|trailing|top|bottom|left|right|centerX|centerY|firstBaseline|lastBaseline)Anchor$/;
const SPACING_PROPERTIES = /^(?:spacing|minimumLineSpacing|minimumInteritemSpacing|interGroupSpacing|interItemSpacing|itemSpacing)$/;
const RADIUS_PROPERTIES = /^(?:cornerRadius|radius)$/;
const FONT_SIZE_LABELS = /^(?:size|ofSize|fontSize|fixedSize|pointSize|textSize)$/;
const GENERIC_PROPERTIES = /^(?:value|rawValue|size|points?|cgFloat|float|double|dp|sp|px|color|uiColor|swiftUIColor|nsColor|hex|amount|constant)$/;

const kotlinish = (lang) => lang !== "swift";

/** Reads an expression into a small tree: num, str, chain (names and calls), ternary, closure or other. */
function createParser(tokens) {
  const ends = new Set([",", ")", "]", "}", ";"]);
  let depth = 0;
  const guarded = (read) => (i, end) => {
    if (depth > 100) return { node: { type: "other" }, next: end };
    depth++;
    try {
      return read(i, end);
    } finally {
      depth--;
    }
  };
  const parse = (i, end) => ternary(i, end);
  const ternary = guarded((i, end) => {
    const condition = binary(i, end);
    if (tokens[condition.next]?.text === "?" && condition.next < end && !(touching(tokens, condition.next) && tokens[condition.next + 1].text === ".")) {
      const yes = ternary(condition.next + 1, end);
      if (tokens[yes.next]?.text !== ":") return { node: { type: "other" }, next: yes.next };
      const no = ternary(yes.next + 1, end);
      return { node: { type: "ternary", condition: [i, condition.next], yes: yes.node, no: no.node }, next: no.next };
    }
    return condition;
  });
  const binary = (i, end) => {
    let left = postfix(i, end);
    for (let count = 0; left.next < end; count++) {
      if (count > 64) return { node: { type: "other" }, next: end };
      const op = tokens[left.next];
      if (!op || op.kind !== "op" || ends.has(op.text) || op.text === "?" || op.text === ":" || op.text === "{" || op.nl) break;
      let width = 1;
      while (tokens[left.next + width]?.kind === "op" && /^[=!<>&|?+\-*/%]$/.test(tokens[left.next + width].text) && width < 3) width++;
      const symbol = tokens.slice(left.next, left.next + width).map((token) => token.text).join("");
      if (!/^(?:[+\-*/%]|==|!=|===|!==|<|>|<=|>=|&&|\|\||\?\?|\?:)$/.test(symbol)) break;
      const right = postfix(left.next + width, end);
      left = { node: { type: "binary", op: symbol, left: left.node, right: right.node }, next: right.next };
    }
    return left;
  };
  const postfix = (i, end) => {
    let { node, next } = primary(i, end);
    while (next < end) {
      const token = tokens[next];
      if (token.text === "." && tokens[next + 1]?.kind === "id") {
        node = node.type === "chain" ? node : { type: "chain", parts: [{ name: "", base: node }] };
        node.parts.push({ name: tokens[next + 1].text, at: next + 1 });
        next += 2;
      } else if (token.text === "(" && !token.nl && node.type === "chain") {
        const part = node.parts.at(-1);
        part.args = argumentsOf(tokens, next).map((arg) => ({ ...arg, node: arg.start < arg.end ? parse(arg.start, arg.end).node : { type: "other" } }));
        part.open = next;
        next = token.pair + 1;
      } else if (token.text === "{" && node.type === "chain" && !token.nl) {
        node.parts.at(-1).closure = { start: next + 1, end: token.pair };
        next = token.pair + 1;
      } else if ((token.text === "!" || token.text === "?") && tokens[next + 1]?.text === "." && touching(tokens, next)) next++;
      else if (token.text === "!" && !tokens[next + 1]?.text.startsWith("=")) next++;
      else if (token.text === "as") next = Math.min(end, next + (tokens[next + 1]?.text === "?" || tokens[next + 1]?.text === "!" ? 3 : 2));
      else break;
    }
    return { node, next };
  };
  const primary = guarded((i, end) => {
    const token = tokens[i];
    if (!token || i >= end) return { node: { type: "other" }, next: end };
    if (["try", "await", "return", "new"].includes(token.text) || (token.text === "try" && tokens[i + 1]?.text === "?")) return primary(i + (tokens[i + 1]?.text === "?" || tokens[i + 1]?.text === "!" ? 2 : 1), end);
    if (token.kind === "num") return { node: { type: "num", text: token.text, at: i }, next: i + 1 };
    if (token.kind === "str") return { node: { type: "str", value: token.text, dynamic: token.dynamic, at: i }, next: i + 1 };
    if (token.text === "-" || token.text === "+") {
      const inner = primary(i + 1, end);
      return { node: token.text === "-" ? { type: "negative", node: inner.node } : inner.node, next: inner.next };
    }
    if (token.text === "(") {
      const inner = token.pair < end ? parse(i + 1, token.pair) : { node: { type: "other" } };
      return { node: inner.node, next: Math.min(token.pair + 1, end) };
    }
    if (token.text === "{") return { node: { type: "closure", start: i + 1, end: token.pair }, next: token.pair + 1 };
    if (token.text === "[") return { node: { type: "other" }, next: token.pair + 1 };
    if (token.text === "if" && tokens[i + 1]?.text === "(") {
      const close = tokens[i + 1].pair;
      const yes = parse(close + 1, end);
      if (tokens[yes.next]?.text !== "else") return { node: { type: "other" }, next: yes.next };
      const no = parse(yes.next + 1, end);
      return { node: { type: "ternary", condition: [i + 2, close], yes: yes.node, no: no.node }, next: no.next };
    }
    if ((token.text === "switch" || token.text === "when") && tokens.slice(i, end).some((item) => item.text === "{")) {
      let open = i + 1;
      while (open < end && tokens[open].text !== "{") open = "([".includes(tokens[open].text) ? tokens[open].pair + 1 : open + 1;
      return { node: { type: "branches", start: open + 1, end: tokens[open].pair }, next: tokens[open].pair + 1 };
    }
    if (token.text === "." && tokens[i + 1]?.kind === "id") return { node: { type: "chain", parts: [{ name: "" }, { name: tokens[i + 1].text, at: i + 1 }] }, next: i + 2 };
    if (token.text === "#" && tokens[i + 1]?.kind === "id") return { node: { type: "chain", parts: [{ name: tokens[i + 1].text, at: i + 1 }] }, next: i + 2 };
    if (token.kind === "id") return { node: { type: "chain", parts: [{ name: token.text, at: i }] }, next: i + 1 };
    return { node: { type: "other" }, next: i + 1 };
  });
  return parse;
}

/** The value of a number expression such as '16', '-8', '10 / 255', 'CGFloat(12)' or '16.dp'. */
export function numberOf(node) {
  if (!node) return undefined;
  if (node.type === "num") {
    const text = node.text.replace(/_/g, "");
    if (/^0x/i.test(text)) return parseInt(text.replace(/[uUL]+$/, ""), 16);
    return Number.parseFloat(text);
  }
  if (node.type === "negative") {
    const value = numberOf(node.node);
    return value === undefined ? undefined : -value;
  }
  if (node.type === "binary" && /^[+\-*/]$/.test(node.op)) {
    const [left, right] = [numberOf(node.left), numberOf(node.right)];
    if (left === undefined || right === undefined) return undefined;
    return { "+": left + right, "-": left - right, "*": left * right, "/": right === 0 ? undefined : left / right }[node.op];
  }
  if (node.type === "chain") {
    const [first, ...rest] = node.parts;
    if (first.base && rest.every((part) => UNITS.has(part.name) && !part.args)) return numberOf(first.base);
    if (/^(?:CGFloat|Double|Float|Int|Dp|TextUnit)$/.test(first.name) && first.args?.length === 1 && rest.every((part) => UNITS.has(part.name))) return numberOf(first.args[0].node);
  }
  return undefined;
}

function hexColor(text, lang) {
  const digits = text.replace(/^(?:#|0x)/i, "").replace(/[uUL_]+$/g, "");
  if (digits.length === 8 && lang === "swift") {
    const rgba = hex(digits);
    const argb = hex(digits, { alphaFirst: true });
    if (/^ff/i.test(digits) && !/ff$/i.test(digits)) return argb;
    return { ...rgba, alternative: argb };
  }
  return hex(digits, { alphaFirst: digits.length === 8 });
}

const argument = (args, ...labels) => args?.find((arg) => labels.includes(arg.label))?.node;
const positional = (args) => (args ?? []).filter((arg) => !arg.label);

/** Reads a colour from a call such as 'UIColor(red:green:blue:alpha:)', 'Color(hex: "#0A84FF")' or 'Color(0xFF0A84FF)'. */
function colorOfCall(name, args, lang) {
  if (!args) return undefined;
  const last = name.split(".").at(-1);
  const alphaNode = argument(args, ...ALPHA_LABELS);
  const alpha = alphaNode ? numberOf(alphaNode) : 1;
  if (alpha === undefined) return undefined;
  const channels = (labels) => labels.map((label) => numberOf(argument(args, ...label)));
  const rgbLabels = [["red", "r", "displayP3Red"], ["green", "g"], ["blue", "b"]];
  const values = channels(rgbLabels);
  if (values.every((value) => value !== undefined)) {
    const scale = values.some((value) => value > 1) || (!alphaNode && values.every(Number.isInteger) && values.some((value) => value > 1)) ? 255 : 1;
    const space = argument(args, "displayP3Red") || positional(args)[0]?.node?.parts?.at(-1)?.name === "displayP3" ? displayP3 : rgb;
    return space(...values.map((value) => value / scale), alpha > 1 ? alpha / 255 : alpha);
  }
  const white = numberOf(argument(args, "white"));
  if (white !== undefined && args.length <= 2) return gray(white, alpha);
  const [h, s, b] = channels([["hue"], ["saturation"], ["brightness"]]);
  if ([h, s, b].every((value) => value !== undefined)) return hsb(h, s, b, alpha);
  if (!COLOR_TYPES.test(last) && !HEX_CALL.test(name)) return undefined;
  const plain = positional(args);
  if (kotlinish(lang) && plain.length >= 3 && plain.length <= 4 && plain.every((arg) => numberOf(arg.node) !== undefined)) {
    const numbers = plain.map((arg) => numberOf(arg.node));
    if (/^argb$/i.test(last)) numbers.push(numbers.shift());
    const scale = numbers.some((value) => value > 1 || plain.some((arg) => !/[.fF]/.test(arg.node.text ?? "."))) ? 255 : 1;
    return rgb(...numbers.slice(0, 3).map((value) => value / scale), numbers.length === 4 ? numbers[3] / scale : 1);
  }
  const source = args.find((arg) => (arg.label === undefined || HEX_LABEL.test(arg.label)) && (arg.node.type === "str" || arg.node.type === "num"))?.node;
  if (!source || source.dynamic) return undefined;
  const text = source.type === "str" ? source.value.trim() : source.text;
  if (source.type === "num" && !/^0x[\da-f_]{6,8}[uUL]*$/i.test(text)) return undefined;
  if (source.type === "str" && !/^(?:#|0x)?(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(text)) return undefined;
  const color = hexColor(text, source.type === "num" && /0x[\da-f]{8}/i.test(text) && lang === "swift" && /8|argb/i.test(name + (args[0].label ?? "")) ? "kotlin" : lang);
  if (!color) return undefined;
  return alphaNode ? { ...color, a: alpha, alternative: undefined } : color;
}

const scheme = (tokens, [start, end]) => schemeOf(tokens.slice(start, end).map((token) => token.text).join(" "));

/** Finds what a value means: colours, numbers, fonts and references, with the labels that lead to them. */
function createInterpreter(tokens, lang, parse) {
  const interpret = (node, labels = [], mode = undefined, depth = 0) => {
    if (!node || depth > 12) return [];
    const item = (fields) => [{ labels, scheme: mode, ...fields }];
    switch (node.type) {
      case "num":
      case "negative":
      case "binary": {
        const value = numberOf(node);
        return value === undefined ? [] : item({ type: "number", value, at: node.at ?? node.node?.at });
      }
      case "str": {
        if (node.dynamic) return [];
        const color = /^#(?:[\da-f]{6}|[\da-f]{8})$/i.test(node.value.trim()) ? hexColor(node.value.trim(), lang) : undefined;
        if (color) return item({ type: "color", value: color, at: node.at });
        return mode === "asset" ? [{ labels, type: "asset", name: node.value, at: node.at }] : [];
      }
      case "ternary": {
        const found = scheme(tokens, node.condition);
        if (!found) return [];
        const other = found === "dark" ? "light" : "dark";
        return [...interpret(node.yes, labels, found, depth + 1), ...interpret(node.no, labels, other, depth + 1)];
      }
      case "closure":
        return interpret(bodyValue(node.start, node.end), labels, mode, depth + 1);
      case "branches":
        return branches(node.start, node.end).flatMap(({ name, value }) => interpret(value, [...labels, name], mode, depth + 1));
      case "chain":
        return chain(node, labels, mode, depth);
      default:
        return [];
    }
  };

  const bodyValue = (start, end) => {
    let i = start;
    const arrow = tokens.slice(start, end).findIndex((token) => token.text === "in" || token.text === "->");
    if (arrow !== -1 && arrow < 12 && tokens[start + arrow].text === "in") i = start + arrow + 1;
    const statements = [];
    for (let j = i; j < end; j++) {
      if (j === i || tokens[j].nl || tokens[j - 1]?.text === ";") statements.push(j);
      if ("([{".includes(tokens[j].text)) j = tokens[j].pair;
    }
    const target = statements.find((j) => tokens[j].text === "return") ?? (statements.length === 1 ? statements[0] : undefined);
    if (target === undefined) {
      const branching = statements.find((j) => tokens[j].text === "switch" || tokens[j].text === "when" || tokens[j].text === "if");
      return branching === undefined ? undefined : parse(branching, end).node;
    }
    return parse(target, end).node;
  };

  const branches = (start, end) => {
    const found = [];
    for (let i = start; i < end; i++) {
      const token = tokens[i];
      if ("([{".includes(token.text) && token.text !== "{") {
        i = token.pair;
        continue;
      }
      if (lang === "swift" && token.text === "case") {
        let colon = i + 1;
        while (colon < end && tokens[colon].text !== ":") colon = "([".includes(tokens[colon].text) ? tokens[colon].pair + 1 : colon + 1;
        const names = tokens.slice(i + 1, colon).filter((item, index, all) => item.kind === "id" && all[index - 1]?.text === ".").map((item) => item.text);
        let stop = colon + 1;
        while (stop < end && !["case", "default"].includes(tokens[stop].text)) stop = tokens[stop].text === "{" ? tokens[stop].pair + 1 : stop + 1;
        const value = parse(colon + 1, stop).node;
        for (const name of names) found.push({ name, value });
        i = stop - 1;
      } else if (kotlinish(lang) && token.text === "->" && tokens[i - 1]?.kind === "id") {
        let stop = i + 1;
        while (stop < end && !(tokens[stop].nl && stop > i + 1)) stop = "([{".includes(tokens[stop].text) ? tokens[stop].pair + 1 : stop + 1;
        found.push({ name: tokens[i - 1].text, value: parse(i + 1, stop).node });
        i = stop - 1;
      }
    }
    return found;
  };

  const chain = (node, labels, mode, depth) => {
    let parts = node.parts;
    let alpha;
    while (parts.length > 1) {
      const last = parts.at(-1);
      if (/^(?:opacity|withAlphaComponent|copy)$/.test(last.name) && last.args) {
        const value = numberOf(argument(last.args, "alpha", undefined, "_") ?? last.args[0]?.node);
        if (value === undefined) return [];
        alpha = (alpha ?? 1) * value;
      } else if (!/^(?:cgColor|color|swiftUI|swiftUIColor|toArgb|asColor|uiColor|nsColor|value|rawValue|cgFloat|float|double|points?|dp|sp|px)$/.test(last.name) || last.args) break;
      parts = parts.slice(0, -1);
    }
    const withAlpha = (items) =>
      alpha === undefined ? items : items.map((found) => (found.type === "color" ? { ...found, value: { ...found.value, a: found.value.a * alpha, alternative: undefined } } : { ...found, alpha: (found.alpha ?? 1) * alpha }));
    const item = (fields) => withAlpha([{ labels, scheme: mode, ...fields }]);
    const callIndex = parts.findLastIndex((part) => part.args || part.closure);
    if (callIndex === -1) {
      if (parts[0].base) return withAlpha(interpret(parts[0].base, labels, mode, depth + 1));
      const names = parts.map((part) => part.name).filter(Boolean);
      const last = names.at(-1);
      if (names.length <= 2 && Object.hasOwn(SYSTEM, last) && (names.length === 1 ? parts[0].name === "" : /^(?:UI|NS)?Color$/.test(names[0]))) return item({ type: "color", value: SYSTEM[last], at: parts.at(-1).at, system: true });
      const resource = names.length >= 3 && names.at(-2) === "color" && names.at(-3) === "R";
      return item(resource ? { type: "ref", parts: [last], resource: true } : { type: "ref", parts: names.filter((name) => !/^(?:self|Self|shared|current)$/.test(name)) });
    }
    if (callIndex !== parts.length - 1) return [];
    const call = parts[callIndex];
    const name = parts.map((part) => part.name).join(".").replace(/^\./, "");
    const args = call.args ?? [];
    const color = colorOfCall(name, args, lang);
    if (color) return item({ type: "color", value: color, at: call.at });
    const light = args.find((arg) => arg.label && LIGHT_LABELS.test(arg.label));
    const dark = args.find((arg) => arg.label && DARK_LABELS.test(arg.label));
    if (light && dark) return withAlpha([...interpret(light.node, labels, "light", depth + 1), ...interpret(dark.node, labels, "dark", depth + 1)]);
    if (call.closure) return withAlpha(interpret(bodyValue(call.closure.start, call.closure.end), labels, mode, depth + 1));
    const font = fontOf(name, args);
    if (font) return item({ type: "font", ...font, at: call.at });
    if (ASSET_CALLS.test(name) || /^(?:UI|NS)?Color$/.test(call.name)) {
      const asset = argument(args, "named", "name", "resource", "id", undefined, "_", "colorRes");
      if (asset?.type === "str" && !asset.dynamic && !/^#/.test(asset.value)) return item({ type: "asset", name: asset.value });
      if (asset?.type === "chain") return withAlpha(interpret(asset, labels, mode, depth + 1));
      const only = args.length === 1 ? args[0] : args.find((arg) => PASS_LABELS.has(arg.label));
      if (only) return withAlpha(interpret(only.node, labels, mode, depth + 1));
      if (args.length && /getColor$/.test(name)) return withAlpha(interpret(args.at(-1).node, labels, mode, depth + 1));
      return [];
    }
    const named = args.filter((arg) => arg.label);
    if (named.length) return named.flatMap((arg) => interpret(arg.node, [...labels, arg.label], mode, depth + 1));
    if (args.length === 1 && callIndex === 0) return withAlpha(interpret(args[0].node, labels, mode, depth + 1));
    return [];
  };

  const fontOf = (fullName, args) => {
    const name = fullName.replace(/^\./, "");
    const last = name.split(".").at(-1);
    if (!/font|^system$|^custom$|^TextStyle$/i.test(name)) return undefined;
    const sizeNode = argument(args, "size", "ofSize", "fontSize", "fixedSize", "pointSize") ?? (last === "withSize" ? args[0]?.node : undefined);
    const size = numberOf(sizeNode);
    const familyNode = argument(args, "name", "fontFamily") ?? (/^custom$/.test(last) ? args[0]?.node : undefined);
    const family = familyNode?.type === "str" && !familyNode.dynamic ? familyNode.value : /system/i.test(last) ? "system" : undefined;
    return size === undefined && family === undefined ? undefined : { size, family };
  };

  return { interpret, fontOf, bodyValue };
}

const isEnum = (tokens, i) => {
  for (let up = tokens[i].up; up !== -1; up = tokens[up].up) if (tokens[up].scope) return tokens[up].scope.kind === "type" && tokens[up].scope.word === "enum";
  return false;
};

/** Reads the token definitions and the hardcoded values in one Swift, Kotlin or Java file. */
export function readSource(text, lang, file = "") {
  const tokens = structure(lex(text, lang), lang, file);
  const parse = createParser(tokens);
  const { interpret, fontOf, bodyValue } = createInterpreter(tokens, lang, parse);
  const definitions = [];
  const uses = [];
  const used = new Set();
  const markUsed = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.at !== undefined) used.add(node.at);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(markUsed);
      else if (value && typeof value === "object") markUsed(value);
    }
  };

  const define = (path, node, at, options = {}) => {
    markUsed(node);
    for (const found of interpret(node, [], options.mode)) {
      const fullPath = [...path, ...found.labels];
      const pathScheme = (found.scheme === "asset" ? undefined : found.scheme) ?? schemeOf(...fullPath.slice(0, -1));
      definitions.push({ ...found, path: fullPath, scheme: pathScheme, at: found.at ?? at, private: options.private, definition: options.definition });
    }
  };

  const statementEnd = (start) => {
    if (start >= tokens.length) return tokens.length;
    const container = tokens[start].up;
    for (let i = start; i < tokens.length; i++) {
      const token = tokens[i];
      if (i > start && token.up === container && token.nl && !/^[.?:+\-*/&|=]$/.test(token.text) && !/^[=(,.+\-*/&|?:]$/.test(tokens[i - 1].text) && !["else", "as"].includes(token.text)) return i;
      if (token.text === ";" && token.up === container) return i;
      if (i > start && ")]}".includes(token.text) && token.pair < start) return i;
      if ("([{".includes(token.text)) i = Math.max(i, token.pair - 1);
    }
    return tokens.length;
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind !== "id" || tokens[i - 1]?.text === ".") continue;
    const word = token.text;
    if (word === "let" || word === "var" || word === "val" || (word === "fun" && lang === "kotlin")) {
      const context = contextOf(tokens, i);
      let nameAt = i + 1;
      while (tokens[nameAt + 1]?.text === "." && tokens[nameAt + 2]?.kind === "id") nameAt += 2;
      const name = tokens[nameAt];
      if (name?.kind !== "id") continue;
      const modifiers = modifiersBefore(tokens, i);
      const isPrivate = context.private || modifiers.has("private") || modifiers.has("fileprivate");
      const isStatic = modifiers.has("static") || modifiers.has("class") || modifiers.has("const") || isObjectScope(tokens, i, lang);
      const definition = !context.code && !context.local && !context.preview && (context.tokenish || (!isPrivate && isStatic));
      let start = nameAt + 1;
      if (word === "fun") {
        if (tokens[start]?.text !== "(") continue;
        start = tokens[start].pair + 1;
      }
      let depth = 0;
      while (start < tokens.length) {
        const current = tokens[start];
        if (current.text === "=" && depth === 0 && tokens[start + 1]?.text !== "=") break;
        if (current.text === "{" && depth === 0) break;
        if (current.text === "by" && tokens[start + 1]?.text === "lazy") break;
        if (current.text === "get" && (tokens[start + 1]?.text === "(" || tokens[start + 1]?.text === "{")) break;
        if (current.nl && depth === 0 && start > nameAt + 1 && tokens[start - 1].text !== ":" && tokens[start - 1].text !== "->") break;
        if (depth === 0 && (")]},;".includes(current.text))) break;
        if (current.text === "<") depth++;
        if (current.text === ">") depth--;
        if ("([".includes(current.text)) start = current.pair;
        start++;
      }
      const current = tokens[start];
      if (!current) continue;
      if (word === "fun" && (current.text !== "=" || !TOKEN_NAME.test(name.text) || [...modifiers].some((item) => /^@(?:Composable|Preview)/.test(item)))) continue;
      let node;
      if (current.text === "=") node = parse(start + 1, statementEnd(start + 1)).node;
      else if (current.text === "{" && word !== "let") node = { type: "closure", start: start + 1, end: current.pair };
      else if (current.text === "by") node = tokens[start + 2]?.text === "{" ? { type: "closure", start: start + 3, end: tokens[start + 2].pair } : undefined;
      else if (current.text === "get") {
        const afterGet = tokens[start + 1]?.text === "(" ? tokens[start + 1].pair + 1 : start + 1;
        if (tokens[afterGet]?.text === "=") node = parse(afterGet + 1, statementEnd(afterGet + 1)).node;
        else if (tokens[afterGet]?.text === "{") node = { type: "closure", start: afterGet + 1, end: tokens[afterGet].pair };
      }
      if (!node) continue;
      if (definition) {
        const receiver = nameAt > i + 1 ? [tokens[nameAt - 2].text] : [];
        const path = [...context.types, ...receiver, name.text];
        const generic = GENERIC_PROPERTIES.test(name.text) && (context.types.length || receiver.length);
        define(generic && (node.type === "closure" || node.type === "branches") ? [...context.types, ...receiver] : path, node, nameAt, { private: isPrivate, definition: true });
      } else if (!context.preview && current.text === "=" && (node.type === "num" || node.type === "negative")) {
        const value = numberOf(node);
        const kind = value !== undefined && kindOf([name.text]);
        if (kind && kind !== "other") {
          markUsed(node);
          uses.push({ kind, value, at: nameAt, from: i, to: statementEnd(start + 1) });
        }
      }
      continue;
    }
    if (word === "case" && lang === "swift" && tokens[i + 1]?.kind === "id" && isEnum(tokens, i) && !contextOf(tokens, i).code) {
      const context = contextOf(tokens, i);
      let j = i + 1;
      while (tokens[j]?.kind === "id") {
        if (tokens[j + 1]?.text === "=") {
          const end = statementEnd(j + 2);
          const stop = tokens.slice(j + 2, end).findIndex((item) => item.text === ",");
          define([...context.types, tokens[j].text], parse(j + 2, stop === -1 ? end : j + 2 + stop).node, j, { private: context.private, definition: !context.local, mode: "asset" });
          j = stop === -1 ? end : j + 2 + stop + 1;
        } else j += tokens[j + 1]?.text === "," ? 2 : 1;
        if (tokens[j - 1]?.text !== ",") break;
      }
      continue;
    }
    if (lang === "kotlin" && tokens[i + 1]?.text === "(" && isEnum(tokens, i) && ["{", ","].includes(tokens[i - 1]?.text) && tokens[tokens[i + 1].pair + 1]?.text !== "{") {
      const context = contextOf(tokens, i);
      const sameLevel = tokens[i - 1].text === "{" ? tokens[i].up === i - 1 : tokens[i - 1].up === tokens[i].up;
      if (!context.code && sameLevel) {
        const args = argumentsOf(tokens, i + 1);
        if (args.length) define([...context.types, token.text], parse(args[0].start, args[0].end).node, i, { private: context.private, definition: !context.local });
      }
    }
  }

  for (const definitionItem of definitions) if (definitionItem.at !== undefined) used.add(definitionItem.at);

  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") lineStarts.push(i + 1);
  const position = (index) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (lineStarts[middle] <= index) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: index - lineStarts[low] + 1 };
  };
  const excerpt = (from, to) => text.slice(tokens[from].at, tokens[Math.max(from, Math.min(to, tokens.length) - 1)].end).replace(/\s+/g, " ").slice(0, 80);
  const hardcoded = (kind, value, from, to, extra = {}) => {
    if (used.has(from) || contextOf(tokens, from).preview) return;
    used.add(from);
    uses.push({ kind, value, at: from, from, to, ...extra });
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (used.has(i)) continue;
    if (token.kind === "str" && !token.dynamic && /^#(?:[\da-f]{6}|[\da-f]{8})$/i.test(token.text.trim())) {
      hardcoded("color", hexColor(token.text.trim(), lang), i, i + 1);
      continue;
    }
    if (token.kind === "num" && /^0x[\da-f]{8}[uUL]*$/i.test(token.text) && kotlinish(lang) && /^(?:toInt|toLong)$/.test(tokens[i + 2]?.text ?? "") && tokens[i + 1]?.text === ".") {
      hardcoded("color", hexColor(token.text, lang), i, i + 4);
      continue;
    }
    if (token.kind !== "id") continue;
    const next = tokens[i + 1];
    if (next?.text === "(" && !next.nl) {
      const { name, start } = calleeOf(tokens, i);
      const node = parse(start, next.pair + 1).node;
      const call = node.type === "chain" ? node.parts.at(-1) : undefined;
      if (!call?.args) continue;
      if (isFallback(tokens, start)) {
        markUsed(node);
        continue;
      }
      const color = colorOfCall(name.replace(/^\./, ""), call.args, lang);
      if (color) {
        hardcoded("color", color, i, next.pair + 1);
        markUsed(node);
        continue;
      }
      const last = name.split(".").at(-1);
      const font = fontOf(name, call.args);
      const outer = tokens[start].text === "." && tokens[start].up !== -1 && tokens[tokens[start].up].text === "(" ? tokens[start].up - 1 : i;
      if (font) {
        const base = tokens[chainStart(tokens, tokens[outer]?.kind === "id" ? outer : i)];
        const symbol = base?.text === "Image" || base?.text === "Label" || /SymbolConfiguration/.test(name);
        if (!symbol && font.size !== undefined && font.size > 1) hardcoded("fontSize", font.size, i, next.pair + 1);
        if (!symbol && font.family) uses.push({ kind: "fontFamily", value: font.family, at: i, from: i, to: next.pair + 1 });
        markUsed(node);
        continue;
      }
      const spacingCall = SPACING_CALLS.test(last) && !(last === "padding" && /\bmodifier\b/i.test(name)) ;
      const radiusCall = RADIUS_CALLS.test(last);
      const owner = tokens[chainStart(tokens, i)]?.text;
      for (const arg of call.args) {
        const value = numberOf(arg.node);
        if (value === undefined) continue;
        let kind;
        if (arg.label && RADIUS_LABELS.test(arg.label) && (arg.label !== "radius" || radiusCall || /corner|round/i.test(name))) kind = "radius";
        else if (arg.label && SPACING_LABELS.test(arg.label) && (arg.label !== "minLength" || last === "Spacer")) kind = "spacing";
        else if (arg.label === "constant" && /^constraint/.test(last) && EDGE_ANCHORS.test(tokens[i - 2]?.text ?? "")) kind = "spacing";
        else if (radiusCall && (!arg.label || /^(?:top|bottom)(?:Start|End|Leading|Trailing|Left|Right)|^(?:size|percent)$/.test(arg.label)) && arg.label !== "percent") kind = "radius";
        else if (spacingCall && (!arg.label || EDGE_LABELS.has(arg.label))) kind = "spacing";
        else if (/^(?:offset|inset)$/.test(last) && owner === "make") kind = "spacing";
        else if (/^(?:height|width|frame)$/.test(last) && owner === "Spacer" && (!arg.label || arg.label === "height" || arg.label === "width")) kind = "spacing";
        if (kind) hardcoded(kind, value, arg.start, arg.end, { label: arg.label });
      }
      continue;
    }
    if (next?.text === "=" && tokens[i + 2]?.text !== "=" && tokens[i - 1]?.text === "." && !used.has(i)) {
      const kind = SPACING_PROPERTIES.test(token.text) ? "spacing" : RADIUS_PROPERTIES.test(token.text) ? "radius" : /^textSize$/.test(token.text) ? "fontSize" : undefined;
      const end = statementEnd(i + 2);
      const value = kind && numberOf(parse(i + 2, end).node);
      if (value !== undefined && kind) hardcoded(kind, value, i + 2, end);
      continue;
    }
    if ((token.text === "dp" || token.text === "sp") && tokens[i - 1]?.text === "." && kotlinish(lang)) {
      const numberAt = tokens[i - 2]?.kind === "num" ? i - 2 : undefined;
      if (numberAt === undefined || used.has(numberAt)) continue;
      const value = numberOf({ type: "num", text: tokens[numberAt].text }) * (tokens[numberAt - 1]?.text === "-" ? -1 : 1);
      const kind = token.text === "sp" ? spKind(tokens, numberAt) : dpKind(tokens, numberAt);
      if (kind) hardcoded(kind, value, numberAt, i + 1);
      else used.add(numberAt);
    }
  }

  return {
    definitions: definitions.map(({ labels, at, ...rest }) => ({ ...rest, ...position(tokens[at]?.at ?? 0) })),
    uses: uses.map(({ at, from, to, ...rest }) => ({ ...rest, ...position(tokens[at]?.at ?? 0), text: excerpt(from, to) })),
  };
}

/** A value after '??' or Kotlin's '?:' only shows when the real one is missing. */
const isFallback = (tokens, start) => tokens[start - 1]?.text === "?" ? tokens[start - 2]?.text === "?" : tokens[start - 1]?.text === ":" && tokens[start - 2]?.text === "?" && touching(tokens, start - 2);

function isObjectScope(tokens, i, lang) {
  for (let up = tokens[i].up; up !== -1; up = tokens[up].up) {
    const scope = tokens[up].scope;
    if (scope) return scope.kind === "type" && lang === "kotlin" && (scope.word === "object" || scope.name === "Companion") && tokens[up].text === "{";
  }
  return true;
}

function enclosing(tokens, at) {
  const open = tokens[at].up;
  if (open === -1 || tokens[open].text !== "(") return undefined;
  const args = argumentsOf(tokens, open);
  const arg = args.find((item) => item.start <= at && at < item.end);
  return { open, label: arg?.label, callee: calleeOf(tokens, open - 1).name.split(".").at(-1), owner: tokens[chainStart(tokens, calleeOf(tokens, open - 1).start)]?.text };
}

/** Says whether a Compose '16.dp' is spacing, a corner radius or something else, from the call around it. */
function dpKind(tokens, at) {
  let place = at;
  for (let steps = 0; steps < 4; steps++) {
    const around = enclosing(tokens, place);
    if (!around) break;
    const { label, callee, owner, open } = around;
    if (label && /radius|corner/i.test(label)) return "radius";
    if (label && /padding|spacing|margin|gap|inset/i.test(label)) return "spacing";
    if (RADIUS_CALLS.test(callee)) return "radius";
    if (SPACING_CALLS.test(callee)) return "spacing";
    if (/^(?:height|width|size|requiredHeight|requiredWidth|defaultMinSize)$/.test(callee)) {
      const outer = enclosing(tokens, open - 1);
      return outer?.callee === "Spacer" || owner === "Spacer" ? "spacing" : undefined;
    }
    if (!/^(?:max|min|maxOf|minOf|coerceAtLeast|coerceAtMost|Dp|animateDpAsState|lerp)$/.test(callee)) return undefined;
    place = open;
  }
  return assignedKind(tokens, at);
}

function spKind(tokens, at) {
  const around = enclosing(tokens, at);
  if (around?.label) return /^fontSize$|^textSize$/.test(around.label) ? "fontSize" : undefined;
  return assignedKind(tokens, at) === "fontSize" || /fontSize|textSize/i.test(tokens[at - 2]?.text ?? "") ? "fontSize" : undefined;
}

function assignedKind(tokens, at) {
  let i = at - 1;
  if (tokens[i]?.text === "-") i--;
  if (tokens[i]?.text !== "=") return undefined;
  const name = tokens[i - 1]?.kind === "id" ? tokens[i - 1].text : tokens[i - 3]?.text;
  const kind = name && kindOf([name]);
  return kind === "other" ? undefined : kind;
}
