import { displayP3, gray, linearRgb, rgb } from "./color.js";
import { parseXml, walk } from "./xml.js";

const EDGES = new Set(["leading", "trailing", "top", "bottom", "left", "right", "leadingMargin", "trailingMargin", "topMargin", "bottomMargin", "leftMargin", "rightMargin"]);

function component(text) {
  if (typeof text !== "string" && typeof text !== "number") return undefined;
  const value = String(text).trim();
  if (/^0x[\da-f]+$/i.test(value)) return parseInt(value, 16) / 255;
  const number = Number(value);
  if (!Number.isFinite(number)) return undefined;
  return value.includes(".") ? number : number / 255;
}

function assetColor(color) {
  const parts = color?.components ?? {};
  const alpha = component(parts.alpha) ?? 1;
  const space = color?.["color-space"] ?? "srgb";
  if (parts.white !== undefined) return gray(component(parts.white), alpha);
  const values = [parts.red, parts.green, parts.blue].map(component);
  if (values.some((value) => value === undefined)) return undefined;
  if (space === "display-p3") return displayP3(...values, alpha);
  if (space === "extended-linear-srgb") return linearRgb(...values, alpha);
  return rgb(...values, alpha);
}

/** Reads a '.colorset/Contents.json': one definition for any appearance, and one for dark if there is one. */
export function readColorSet(text, name) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const all = Array.isArray(data?.colors) ? data.colors : [];
  const colored = all.filter((entry) => entry?.color);
  const starts = [...text.matchAll(/"color"\s*:/g)].map((match) => match.index);
  const lineOf = (entry) => (colored.length === starts.length ? text.slice(0, starts[colored.indexOf(entry)]).split("\n").length : 1);
  const entries = all.filter((entry) => entry && !entry["display-gamut"]?.toLowerCase().includes("p3"));
  const universal = entries.filter((entry) => !entry.idiom || entry.idiom === "universal");
  const chosen = universal.length ? universal : entries;
  const definitions = [];
  for (const entry of chosen) {
    const appearances = Array.isArray(entry.appearances) ? entry.appearances : [];
    if (appearances.some((appearance) => appearance.appearance === "contrast")) continue;
    const luminosity = appearances.find((appearance) => appearance.appearance === "luminosity")?.value;
    if (luminosity && luminosity !== "dark" && luminosity !== "light") continue;
    const value = assetColor(entry.color);
    const scheme = luminosity ?? undefined;
    if (value && !definitions.some((item) => item.scheme === scheme)) definitions.push({ type: "color", path: name.split("/"), value, scheme, line: lineOf(entry), asset: true });
  }
  return definitions;
}

function ibColor(attrs) {
  const alpha = Number(attrs.alpha ?? 1);
  const space = attrs.customColorSpace ?? attrs.colorSpace;
  if (attrs.white !== undefined) return gray(Number(attrs.white), alpha);
  const values = [attrs.red, attrs.green, attrs.blue].map(Number);
  if (values.some((value) => !Number.isFinite(value)) || !Number.isFinite(alpha)) return undefined;
  return space === "displayP3" ? displayP3(...values, alpha) : rgb(...values, alpha);
}

/** Reads a storyboard or XIB: inline colours, fonts, spacing between views and corner radius. */
export function readInterfaceBuilder(text) {
  const root = parseXml(text);
  if (!root) return { uses: [] };
  const uses = [];
  const visit = (node, inResources) => {
    const hidden = inResources || node.name === "resources";
    const { attrs, name, line } = node;
    if (!hidden) {
      if (name === "color" && (attrs.red !== undefined || attrs.white !== undefined)) {
        const value = ibColor(attrs);
        if (value) uses.push({ kind: "color", value, line, text: `${attrs.key ?? "color"} in Interface Builder` });
      } else if (name === "fontDescription" && attrs.pointSize) {
        uses.push({ kind: "fontSize", value: Number(attrs.pointSize), line, text: `${attrs.name ?? attrs.type ?? "font"} ${attrs.pointSize} pt` });
        uses.push({ kind: "fontFamily", value: attrs.name ?? (/system/i.test(attrs.type ?? "") ? "system" : attrs.family), line, text: `${attrs.name ?? attrs.type ?? "font"}` });
      } else if (name === "constraint" && attrs.constant && attrs.secondItem && EDGES.has(attrs.firstAttribute) && EDGES.has(attrs.secondAttribute) && attrs.placeholder !== "YES") {
        uses.push({ kind: "spacing", value: Math.abs(Number(attrs.constant)), line, text: `${attrs.firstAttribute} to ${attrs.secondAttribute} ${attrs.constant}` });
      } else if (name === "stackView" && attrs.spacing) {
        uses.push({ kind: "spacing", value: Number(attrs.spacing), line, text: `stack view spacing ${attrs.spacing}` });
      } else if (name === "userDefinedRuntimeAttribute" && /(?:^|\.)cornerRadius$/.test(attrs.keyPath ?? "")) {
        const number = node.children.find((child) => child.name === "real" || child.name === "integer");
        if (number?.attrs.value !== undefined) uses.push({ kind: "radius", value: Number(number.attrs.value), line, text: `${attrs.keyPath} ${number.attrs.value}` });
      }
    }
    for (const child of node.children) visit(child, hidden);
  };
  visit(root, false);
  return { uses: uses.filter((use) => (use.kind === "fontFamily" ? use.value : use.kind === "color" || Number.isFinite(use.value))) };
}

export const assetName = (path, namespaces) => {
  const parts = path.split("/");
  const catalog = parts.findIndex((part) => part.endsWith(".xcassets"));
  const names = [];
  for (let i = catalog + 1; i < parts.length - 1; i++) {
    const folder = parts.slice(0, i + 1).join("/");
    if (parts[i].endsWith(".colorset")) names.push(parts[i].slice(0, -9));
    else if (namespaces.has(folder)) names.push(parts[i]);
  }
  return names.join("/");
};

export const isEdge = (attribute) => EDGES.has(attribute);
export const allWalk = walk;
