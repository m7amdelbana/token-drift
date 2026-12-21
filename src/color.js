/** Colours are { r, g, b, a }, with sRGB channels from 0 to 1. Display P3 colours can go past that range. */

const signed = (convert) => (value) => Math.sign(value) * convert(Math.abs(value));
const toLinear = signed((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const toGamma = signed((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const clamp = (value) => Math.min(1, Math.max(0, value));
const byte = (value) => Math.round(clamp(value) * 255);
const hexOf = (channels) => `#${channels.map((value) => byte(value).toString(16).padStart(2, "0")).join("")}`.toUpperCase();

export const rgb = (r, g, b, a = 1) => ({ r, g, b, a });
export const gray = (white, a = 1) => rgb(white, white, white, a);

export function displayP3(r, g, b, a = 1) {
  const [x, y, z] = [r, g, b].map(toLinear);
  const color = rgb(
    toGamma(1.2249401762805598 * x - 0.22494017628055996 * y),
    toGamma(-0.042056954709688163 * x + 1.0420569547096881 * y),
    toGamma(-0.019637554590334432 * x - 0.078636045550631889 * y + 1.0982736001409663 * z),
    a,
  );
  const wide = Math.max(Math.abs(r - g), Math.abs(g - b)) > 0.002;
  return wide ? { ...color, p3: hexOf([r, g, b]) } : color;
}

export const linearRgb = (r, g, b, a = 1) => rgb(toGamma(r), toGamma(g), toGamma(b), a);

export function oklab(l, x, y, a = 1) {
  const [p, q, s] = [l + 0.3963377774 * x + 0.2158037573 * y, l - 0.1055613458 * x - 0.0638541728 * y, l - 0.0894841775 * x - 1.291485548 * y].map((v) => v ** 3);
  return linearRgb(
    4.0767416621 * p - 3.3077115913 * q + 0.2309699292 * s,
    -1.2684380046 * p + 2.6097574011 * q - 0.3413193965 * s,
    -0.0041960863 * p - 0.7034186147 * q + 1.707614701 * s,
    a,
  );
}

export const oklch = (l, c, h, a = 1) => oklab(l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180), a);

export function hsl(h, s, l, a = 1) {
  const channel = (n) => {
    const k = (n + (((h % 360) + 360) % 360) / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return rgb(channel(0), channel(8), channel(4), a);
}

export function hsb(h, s, b, a = 1) {
  const l = b * (1 - s / 2);
  return hsl(h * 360, l === 0 || l === 1 ? 0 : (b - l) / Math.min(l, 1 - l), l, a);
}

/** Reads hex digits without '#'. Eight digits are RGBA, or ARGB on Android. */
export function hex(digits, { alphaFirst = false } = {}) {
  if (!/^(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(digits)) return undefined;
  const pairs = digits.length < 6 ? [...digits].map((digit) => digit + digit) : digits.match(/../g);
  const values = pairs.map((pair) => parseInt(pair, 16) / 255);
  if (values.length === 4 && alphaFirst) values.push(values.shift());
  return rgb(...values);
}

const NAMED = { white: gray(1), black: gray(0), transparent: gray(0, 0) };
const SPACES = { rgb, rgba: rgb, hsl, hsla: hsl, oklch, oklab };

function cssNumber(text, name, index) {
  const value = Number.parseFloat(text);
  if (Number.isNaN(value)) return text === "none" ? 0 : undefined;
  const percent = text.endsWith("%");
  if (index === 3) return percent ? value / 100 : value;
  if (name.startsWith("rgb")) return percent ? value / 100 : value / 255;
  if (name.startsWith("hsl")) return index === 0 ? value : value / 100;
  return percent ? (value / 100) * (index === 0 ? 1 : 0.4) : value;
}

/** Reads '#0A84FF', 'rgb(10 132 255 / 50%)', 'hsl(…)', 'oklch(…)' and Tokens Studio's 'rgba(#0A84FF, 0.5)'. */
export function parseCss(input) {
  const text = input.trim().toLowerCase();
  if (text.startsWith("#")) return hex(text.slice(1));
  if (Object.hasOwn(NAMED, text)) return NAMED[text];
  const [, name, inside] = /^([a-z]+)\(([^()]{1,200})\)$/.exec(text) ?? [];
  if (!name || !Object.hasOwn(SPACES, name)) return undefined;
  const parts = inside.split(/[\s,/]+/).filter(Boolean);
  if (parts[0]?.startsWith("#") && parts.length === 2) {
    const color = hex(parts[0].slice(1));
    const alpha = cssNumber(parts[1], name, 3);
    return color && alpha !== undefined ? { ...color, a: alpha } : undefined;
  }
  const values = parts.map((part, index) => cssNumber(part, name, index));
  if (values.length < 3 || values.length > 4 || values.includes(undefined)) return undefined;
  return SPACES[name](...values);
}

export function format(color) {
  const percent = color.a * 100;
  const alpha = color.a < 0.9975 ? ` ${Math.abs(percent - Math.round(percent)) < 0.3 ? Math.round(percent) : percent.toFixed(1)}%` : "";
  return `${color.p3 ?? hexOf([color.r, color.g, color.b])}${alpha}${color.p3 ? " (Display P3)" : ""}`;
}

const sameAlpha = (one, two) => Math.abs(one.a - two.a) < 0.006;
export const sameRgb = (one, two) => ["r", "g", "b"].every((channel) => Math.abs(one[channel] - two[channel]) * 255 < 1.5);
export const sameColor = (one, two) => sameAlpha(one, two) && (one.a < 0.002 || sameRgb(one, two));

function lab(color) {
  const [r, g, b] = [color.r, color.g, color.b].map((value) => toLinear(clamp(value)));
  const [x, y, z] = [(0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047, 0.2126729 * r + 0.7151522 * g + 0.072175 * b, (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883].map((v) =>
    v > 216 / 24389 ? Math.cbrt(v) : ((24389 / 27) * v + 16) / 116,
  );
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** The CIEDE2000 difference between two Lab colours. */
export function ciede2000([l1, a1, b1], [l2, a2, b2]) {
  const rad = Math.PI / 180;
  const mean = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const g = 0.5 * (1 - Math.sqrt(mean ** 7 / (mean ** 7 + 25 ** 7)));
  const [x1, x2] = [a1 * (1 + g), a2 * (1 + g)];
  const [c1, c2] = [Math.hypot(x1, b1), Math.hypot(x2, b2)];
  const angle = (x, y) => (x === 0 && y === 0 ? 0 : (Math.atan2(y, x) / rad + 360) % 360);
  const [h1, h2] = [angle(x1, b1), angle(x2, b2)];
  const gap = c1 * c2 === 0 ? 0 : ((h2 - h1 + 540) % 360) - 180;
  const dL = l2 - l1;
  const dC = c2 - c1;
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin((gap / 2) * rad);
  const L = (l1 + l2) / 2;
  const C = (c1 + c2) / 2;
  let H = h1 + h2;
  if (c1 * c2 !== 0) H = Math.abs(h1 - h2) <= 180 ? H / 2 : (H < 360 ? H + 360 : H - 360) / 2;
  const t = 1 - 0.17 * Math.cos((H - 30) * rad) + 0.24 * Math.cos(2 * H * rad) + 0.32 * Math.cos((3 * H + 6) * rad) - 0.2 * Math.cos((4 * H - 63) * rad);
  const sL = 1 + (0.015 * (L - 50) ** 2) / Math.sqrt(20 + (L - 50) ** 2);
  const sC = 1 + 0.045 * C;
  const sH = 1 + 0.015 * C * t;
  const turn = -Math.sin(60 * Math.exp(-(((H - 275) / 25) ** 2)) * rad) * 2 * Math.sqrt(C ** 7 / (C ** 7 + 25 ** 7));
  return Math.sqrt((dL / sL) ** 2 + (dC / sC) ** 2 + (dH / sH) ** 2 + turn * (dC / sC) * (dH / sH));
}

export const labOf = (color) => (color.lab ??= lab(color));

/** How different two colours look: below 1 is invisible, and 3 is hard to notice. */
export function difference(one, two) {
  if (!sameAlpha(one, two)) return Infinity;
  return ciede2000(labOf(one), labOf(two));
}
