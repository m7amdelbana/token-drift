import { gray, hex } from "./color.js";
import { kindOf } from "./names.js";
import { parseXml, walk } from "./xml.js";

const SKIPPED_ROOTS = new Set(["vector", "animated-vector", "manifest", "PreferenceScreen", "network-security-config", "full-backup-content", "data-extraction-rules", "paths", "searchable", "appwidget-provider", "automotiveApp", "shortcuts", "locale-config"]);
const SYSTEM = { "@android:color/white": gray(1), "@android:color/black": gray(0), "@android:color/transparent": gray(0, 0) };
const SPACING = /^(?:layout_)?(?:margin|padding)|Padding|Margin|Spacing$|^inset|Inset$/;
const RADIUS = /[rR]adius$|cornerSize|^corner(?:Top|Bottom)/;

const color = (text) => (/^#[\da-f]{3,8}$/i.test(text) ? hex(text.slice(1), { alphaFirst: true }) : SYSTEM[text]);
const dimension = (text) => {
  const match = /^(-?\d*\.?\d+)(dp|dip|sp|px)$/.exec(text);
  return match && { value: Number.parseFloat(match[1]), unit: match[2] };
};
const local = (name) => name.split(":").at(-1);

/** The folder kind and the night flag of an Android resource path, such as 'values-night'. */
function folderOf(path) {
  const match = /(?:^|\/)res\/([a-z]+)((?:-[\w+]+)*)\//.exec(path);
  if (!match) return undefined;
  const qualifiers = match[2].split("-").filter(Boolean);
  return { kind: match[1], night: qualifiers.includes("night"), plain: qualifiers.every((qualifier) => qualifier === "night") };
}

function attributeUse(name, value, line, element) {
  const key = local(name);
  const found = color(value);
  if (found && !name.startsWith("tools:")) return { kind: "color", value: found, line, text: `${key}="${value}"` };
  const size = dimension(value);
  if (size && size.unit !== "px" && !name.startsWith("tools:")) {
    const text = `${key}="${value}"`;
    if (key === "textSize") return { kind: "fontSize", value: size.value, line, text };
    if (RADIUS.test(key) || (element === "corners" && /^(?:radius|\w+Radius)$/.test(key))) return { kind: "radius", value: size.value, line, text };
    if (SPACING.test(key) || (element === "padding" && /^(?:left|top|right|bottom|start|end)$/.test(key))) return { kind: "spacing", value: size.value, line, text };
  }
  if (key === "fontFamily" && !name.startsWith("tools:")) return { kind: "fontFamily", value: value.replace(/^@font\//, ""), line, text: `${key}="${value}"` };
  return undefined;
}

/** Reads one XML file from an Android 'res' folder: color and dimen values are definitions, everything else is a use. */
export function readAndroidXml(text, path) {
  const folder = folderOf(path);
  if (!folder || ["raw", "xml", "navigation", "menu", "font", "anim", "animator", "transition"].includes(folder.kind)) return { definitions: [], uses: [] };
  const root = parseXml(text);
  if (!root || SKIPPED_ROOTS.has(root.name)) return { definitions: [], uses: [] };
  const definitions = [];
  const uses = [];
  for (const node of walk(root)) {
    const value = node.text.trim();
    if (folder.kind === "values" && root.name === "resources" && (node.name === "color" || node.name === "dimen" || (node.name === "item" && ["color", "dimen"].includes(node.attrs.type)))) {
      if (!folder.plain || !node.attrs.name) continue;
      const type = node.name === "item" ? node.attrs.type : node.name;
      const scheme = folder.night ? "dark" : undefined;
      const base = { path: [node.attrs.name], scheme, line: node.line, resource: true };
      if (/^@(?:android:)?color\//.test(value) && !SYSTEM[value]) definitions.push({ ...base, type: "ref", parts: [value.replace(/^@(?:android:)?color\//, "")], resource: true });
      else if (/^@dimen\//.test(value)) definitions.push({ ...base, type: "ref", parts: [value.slice(7)] });
      else if (type === "color" && color(value)) definitions.push({ ...base, type: "color", value: color(value) });
      else if (type === "dimen" && dimension(value) && dimension(value).unit !== "px") definitions.push({ ...base, type: "number", value: dimension(value).value });
      continue;
    }
    if (node.name === "item" && node.attrs.name && root.name === "resources") {
      const use = attributeUse(node.attrs.name, value, node.line, "item");
      if (use) uses.push(use);
      continue;
    }
    for (const [name, attribute] of Object.entries(node.attrs)) {
      const use = attributeUse(name, attribute.trim(), node.lines?.[name] ?? node.line, node.name);
      if (use) uses.push(use);
    }
  }
  return { definitions, uses };
}

export const dimenKind = (name) => kindOf([name]);
