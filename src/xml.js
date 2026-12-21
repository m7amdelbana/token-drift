const TOKEN = /<!--[\s\S]*?(?:-->|$)|<\?[\s\S]*?(?:\?>|$)|<!\[CDATA\[([\s\S]*?)(?:\]\]>|$)|<!(?:[^<>[]|\[[^\]]{0,5000}\])*>|<(\/?)([\w:.-]+)((?:[^<>"']|"[^"]*"|'[^']*')*)>|[^<]+/g;
const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

const decode = (text) =>
  text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, number, name) => {
    const code = hex ? parseInt(hex, 16) : Number(number);
    return name ? (ENTITIES[name] ?? all) : code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

/** Parses XML into { name, attrs, lines, children, text, line } nodes, where 'lines' has each attribute's line. Returns null when it's broken. */
export function parseXml(source) {
  const root = { name: "", attrs: {}, children: [], text: "", line: 1 };
  const stack = [root];
  let line = 1;
  for (const [all, cdata, closing, name, rest] of source.matchAll(TOKEN)) {
    const parent = stack.at(-1);
    if (name === undefined) {
      if (!all.startsWith("<")) parent.text += decode(all);
      else if (cdata !== undefined) parent.text += cdata;
    } else if (closing) {
      if (parent.name !== name) return null;
      stack.pop();
    } else {
      const attrs = {};
      const lines = {};
      let at = 0;
      let below = line;
      for (const match of rest.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
        for (; at < match.index; at++) if (rest[at] === "\n") below++;
        attrs[match[1]] = decode(match[3] ?? match[4]);
        lines[match[1]] = below;
      }
      const node = { name, attrs, lines, children: [], text: "", line };
      parent.children.push(node);
      if (!rest.trimEnd().endsWith("/")) stack.push(node);
    }
    line += all.split("\n").length - 1;
  }
  return stack.length === 1 && root.children.length ? root.children[0] : null;
}

export function* walk(node) {
  yield node;
  for (const child of node.children) yield* walk(child);
}
