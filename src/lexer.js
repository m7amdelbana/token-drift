const NUMBER = /0[xX][\da-fA-F_]+[uUL]*|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?[fFdDLuU]?/y;
const WORD = /[\p{L}_$][\p{L}\p{N}_$]*/uy;
const SPACE = /[ \t\r\f\v\u00a0\ufeff]+/y;
const OPENING = { ")": "(", "]": "[", "}": "{" };
const TYPES = new Set(["class", "struct", "enum", "extension", "protocol", "actor", "object", "interface", "record"]);
const FUNCTIONS = new Set(["func", "fun", "init", "deinit", "subscript", "constructor", "get", "set", "willSet", "didSet"]);
export const MODIFIERS = new Set([
  "public", "private", "fileprivate", "internal", "open", "final", "static", "class", "override", "lazy", "weak", "unowned", "mutating", "nonmutating",
  "dynamic", "required", "convenience", "optional", "nonisolated", "indirect", "package", "protected", "abstract", "sealed", "data", "inner", "enum",
  "annotation", "companion", "const", "lateinit", "inline", "value", "operator", "infix", "suspend", "external", "actual", "expect", "transient",
  "volatile", "synchronized", "native", "default",
]);
const LOCAL = /(?:View|Controller|Cell|Screen|Page|Fragment|Activity|Adapter|Dialog|Sheet|Row|Item|Button|Label|Field|Bar|Card|Composable|ViewModel|Coordinator|Router)s?$/;
export const TOKEN_NAME = /colou?r|palette|theme|token|style|appearance|spacing|space|dimen|metric|radius|radii|typograph|font|design|brand|asset|resource/i;

function skipBalanced(text, start, lang) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === '"') i = readString(text, i, lang).end - 1;
    else if (char === "(" || char === "{") depth++;
    else if ((char === ")" || char === "}") && --depth === 0) return i + 1;
  }
  return text.length;
}

/** Reads a string from its opening quote, or from the '#' of a Swift raw string. */
function readString(text, start, lang) {
  let i = start;
  while (text[i] === "#") i++;
  const hashes = i - start;
  const triple = text.startsWith('"""', i);
  const close = `${triple ? '"""' : '"'}${"#".repeat(hashes)}`;
  const escape = `\\${"#".repeat(hashes)}`;
  i += triple ? 3 : 1;
  const from = i;
  let dynamic = false;
  while (i < text.length) {
    if (text.startsWith(close, i)) return { end: i + close.length, value: text.slice(from, i), dynamic };
    if (text[i] === "\n" && !triple) break;
    if (lang !== "kotlin" && text.startsWith(escape, i)) {
      i += escape.length;
      if (lang === "swift" && text[i] === "(") {
        dynamic = true;
        i = skipBalanced(text, i, lang);
      } else i++;
      continue;
    }
    if (lang === "kotlin" && text[i] === "\\" && !triple) {
      i += 2;
      continue;
    }
    if (lang === "kotlin" && text[i] === "$" && /[{\p{L}_]/u.test(text[i + 1] ?? "")) {
      dynamic = true;
      if (text[i + 1] === "{") {
        i = skipBalanced(text, i + 1, lang);
        continue;
      }
    }
    i++;
  }
  return { end: i, value: text.slice(from, i), dynamic: true };
}

function skipComment(text, start, nested) {
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === "/" && text[i + 1] === "*" && (nested || depth === 0)) {
      depth++;
      i++;
    } else if (text[i] === "*" && text[i + 1] === "/") {
      i++;
      if (--depth === 0) return i + 1;
    }
  }
  return text.length;
}

/** Splits Swift, Kotlin or Java into { kind, text, at, end, nl } tokens, without comments. */
export function lex(text, lang) {
  const tokens = [];
  let nl = true;
  let i = 0;
  const push = (kind, value, end, extra) => {
    tokens.push({ kind, text: value, at: i, end, nl, ...extra });
    nl = false;
    i = end;
  };
  while (i < text.length) {
    const char = text[i];
    if (char === "\n") {
      nl = true;
      i++;
      continue;
    }
    SPACE.lastIndex = i;
    if (SPACE.test(text)) {
      i = SPACE.lastIndex;
      continue;
    }
    if (char === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
      continue;
    }
    if (char === "/" && text[i + 1] === "*") {
      const end = skipComment(text, i, lang !== "java");
      if (text.slice(i, end).includes("\n")) nl = true;
      i = end;
      continue;
    }
    if (char === '"' || (lang === "swift" && char === "#" && /^#+"/.test(text.slice(i, i + 8)))) {
      const { end, value, dynamic } = readString(text, i, lang);
      push("str", value, end, { dynamic });
      continue;
    }
    if (char === "'" && lang !== "swift") {
      const match = /^'(?:[^'\\\n]|\\.)*'?/.exec(text.slice(i, i + 12));
      push("str", match[0], i + match[0].length, { dynamic: true });
      continue;
    }
    if (char === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i && !text.slice(i, end).includes("\n")) {
        push("id", text.slice(i + 1, end), end + 1);
        continue;
      }
    }
    if (char >= "0" && char <= "9") {
      NUMBER.lastIndex = i;
      push("num", NUMBER.exec(text)[0], NUMBER.lastIndex);
      continue;
    }
    WORD.lastIndex = i;
    const word = WORD.exec(text);
    if (word) {
      push("id", word[0], WORD.lastIndex);
      continue;
    }
    push("op", char === "-" && text[i + 1] === ">" ? "->" : char, char === "-" && text[i + 1] === ">" ? i + 2 : i + 1);
  }
  return tokens;
}

/** Reads modifiers and annotations that come before token i, such as 'private static' or '@Preview'. */
export function modifiersBefore(tokens, i) {
  const found = new Set();
  let j = i - 1;
  while (j >= 0) {
    const token = tokens[j];
    if (token.kind === "id" && MODIFIERS.has(token.text)) found.add(token.text);
    else if (token.kind === "id" && tokens[j - 1]?.text === "@") {
      found.add(`@${token.text}`);
      j--;
    } else if (token.text === ")" && tokens[token.pair - 1]?.kind === "id" && tokens[token.pair - 2]?.text === "@") {
      found.add(`@${tokens[token.pair - 1].text}`);
      j = token.pair - 2;
    } else break;
    j--;
  }
  return found;
}

/**
 * Pairs brackets and marks what each '{' belongs to: a type, a function, a property's accessors or a plain block.
 * Every token gets 'up', the index of the bracket around it.
 */
export function structure(tokens, lang, file = "") {
  const stack = [];
  const fileScope = { kind: "file", name: "", tokenish: TOKEN_NAME.test(file) };
  let pending = null;
  const lastDeclaration = [];
  tokens.forEach((token, i) => {
    token.up = stack.length ? stack[stack.length - 1] : -1;
    const depth = stack.length;
    if (token.kind === "id") {
      const previous = tokens[i - 1]?.text;
      const word = token.text;
      if (previous === "." || previous === "::" || previous === "?") return;
      if (TYPES.has(word) && !(word === "class" && ["var", "func", "let", "fun"].includes(tokens[i + 1]?.text)) && !(lang === "kotlin" && word === "enum" && tokens[i + 1]?.text === "class")) {
        const named = tokens[i + 1]?.kind === "id" && !["var", "let"].includes(tokens[i + 1].text);
        const modifiers = modifiersBefore(tokens, i);
        const anonymous = previous === "=" ? lastDeclaration[depth] : undefined;
        pending = {
          kind: "type",
          word: modifiers.has("enum") ? "enum" : word,
          name: named ? tokens[i + 1].text : modifiers.has("companion") ? "Companion" : anonymous ?? word,
          depth,
          private: modifiers.has("private") || modifiers.has("fileprivate"),
          supers: [],
          preview: false,
        };
      } else if (FUNCTIONS.has(word) && (word !== "get" && word !== "set" ? true : ["{", "(", "="].includes(tokens[i + 1]?.text))) {
        const modifiers = modifiersBefore(tokens, i);
        pending = { kind: "func", name: tokens[i + 1]?.kind === "id" ? tokens[i + 1].text : word, depth, preview: [...modifiers].some((name) => name.startsWith("@Preview")) };
      } else if (word === "var" || word === "val" || word === "let") {
        const name = tokens[i + 1]?.kind === "id" ? tokens[i + 1].text : undefined;
        lastDeclaration[depth] = name;
        pending = word === "let" ? null : { kind: "prop", name, depth };
      } else if (word === "Preview" && previous === "#") {
        pending = { kind: "func", name: "Preview", depth, preview: true };
      } else if (pending?.kind === "type" && pending.depth === depth && i > 1) {
        pending.supers.push(word);
        if (/^PreviewProvider$|^PreviewParameterProvider$/.test(word)) pending.preview = true;
      }
      return;
    }
    if (token.kind !== "op") return;
    const char = token.text;
    if (char === "=" && pending?.kind === "prop" && pending.depth === depth && tokens[i + 1]?.text !== "=") pending = null;
    if (char === "(" || char === "[" || char === "{") {
      if (char === "{") {
        token.scope = pending && pending.depth === depth ? pending : { kind: "block" };
        pending = null;
      } else if (char === "(" && lang === "kotlin" && pending?.kind === "type" && pending.depth === depth) token.scope = pending;
      stack.push(i);
      return;
    }
    if (Object.hasOwn(OPENING, char)) {
      let s = stack.length - 1;
      while (s >= 0 && tokens[stack[s]].text !== OPENING[char]) s--;
      if (s < 0) return;
      tokens[stack[s]].pair = i;
      token.pair = stack[s];
      token.up = s > 0 ? stack[s - 1] : -1;
      stack.length = s;
      if (pending && pending.depth > s) pending = null;
      lastDeclaration.length = Math.min(lastDeclaration.length, s + 1);
    }
  });
  for (const token of tokens) if ("([{".includes(token.text) && token.pair === undefined) token.pair = tokens.length;
  tokens.fileScope = fileScope;
  return tokens;
}

/** Where token i sits: the types around it, and whether it's inside code, private, a view or a preview. */
export function contextOf(tokens, i) {
  const types = [];
  let code = false;
  let isPrivate = false;
  let local = false;
  let preview = false;
  let property;
  for (let up = tokens[i].up; up !== -1; up = tokens[up].up) {
    const scope = tokens[up].scope;
    if (!scope) {
      if (tokens[up].text === "{") code = true;
      continue;
    }
    preview ||= scope.preview;
    if (scope.kind === "type") {
      types.unshift(scope.name);
      isPrivate ||= scope.private;
      local ||= LOCAL.test(scope.name) || scope.supers.some((name) => /^(?:View|UIView|UIViewController|ViewModifier|PreviewProvider)$/.test(name));
    } else {
      if (scope.kind === "prop" && !property) property = { name: scope.name, at: up };
      code = true;
    }
  }
  const tokenish = tokens.fileScope.tokenish || types.some((name) => TOKEN_NAME.test(name));
  return { types, code, private: isPrivate, local, preview, tokenish, property };
}

/** The arguments of the call whose '(' is at 'open': [{ label, start, end }], with 'end' exclusive. */
export function argumentsOf(tokens, open) {
  const close = tokens[open].pair;
  const result = [];
  let start = open + 1;
  for (let i = start; i <= close && i < tokens.length; i++) {
    const token = tokens[i];
    if (i < close && token.text !== ",") {
      if ("([{".includes(token.text)) i = token.pair;
      continue;
    }
    if (i > start) {
      const labelled = tokens[start].kind === "id" && (tokens[start + 1]?.text === ":" || (tokens[start + 1]?.text === "=" && tokens[start + 2]?.text !== "="));
      result.push(labelled ? { label: tokens[start].text, start: start + 2, end: i } : { label: undefined, start, end: i });
    }
    start = i + 1;
  }
  return result;
}

/** The dotted name before token i, such as 'UIFont.systemFont' for 'UIFont.systemFont(', and where it starts. */
export function calleeOf(tokens, i) {
  const names = [];
  let j = i;
  while (tokens[j]?.kind === "id") {
    names.unshift(tokens[j].text);
    if (tokens[j - 1]?.text !== ".") break;
    j -= 2;
    if ((tokens[j]?.text === "?" || tokens[j]?.text === "!") && touching(tokens, j)) j--;
    if (tokens[j]?.kind !== "id") {
      j++;
      names.unshift("");
      break;
    }
  }
  return { name: names.join("."), start: Math.max(j, 0) };
}

/** Walks back over a chain like 'Image(systemName: "x").padding().font(' and returns the first call's name. */
export const touching = (tokens, i) => tokens[i + 1] !== undefined && tokens[i + 1].at === tokens[i].end;

export function chainStart(tokens, i) {
  let j = i;
  for (let steps = 0; steps < 50 && tokens[j - 1]?.text === "."; steps++) {
    let k = j - 2;
    while (k >= 0 && (tokens[k].text === ")" || tokens[k].text === "}" || tokens[k].text === "]")) k = tokens[k].pair - 1;
    if ((tokens[k]?.text === "?" || tokens[k]?.text === "!") && touching(tokens, k)) k--;
    if (tokens[k]?.kind !== "id") break;
    j = k;
  }
  return j;
}
