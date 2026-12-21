/** Draws docs/demo.svg from the real output for examples/demo. */

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createConfig } from "../src/config.js";
import { checkProject } from "../src/drift.js";
import { groups, summary } from "../src/report.js";

const file = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const COLORS = { error: "#ff7b72", warning: "#e3b341", note: "#79c0ff" };
const WIDTH = 1060;
const LINE = 20;

export function draw() {
  const demo = file("examples/demo");
  const result = checkProject([`${demo}/ios`, `${demo}/android`], createConfig(), [`${demo}/design/tokens`]);
  for (const finding of result.findings) finding.path = finding.path.slice(demo.length + 1);
  let y = 58;
  const rows = [`<text x="24" y="${y}" fill="#7ee787">$ npx github:m7amdelbana/token-drift ios android --tokens design/tokens</text>`];
  y += 12;
  for (const group of groups(result.findings)) {
    y += LINE + 6;
    rows.push(
      `<text y="${y}"><tspan x="24" fill="${COLORS[group.severity]}">${group.severity}</tspan><tspan x="96" fill="#f0f6fc">${escape(group.message)}</tspan></text>` +
        `<text x="${WIDTH - 24}" y="${y}" text-anchor="end" fill="#8b949e">${group.check}</text>`,
    );
    for (const place of group.places) {
      y += LINE;
      rows.push(`<text x="96" y="${y}" fill="#8b949e">${escape(`${place.path}:${place.line}`)}</text>`);
    }
  }
  y += LINE + 14;
  rows.push(`<text x="24" y="${y}" fill="#f0f6fc">${escape(summary(result))}</text>`);
  const height = y + 24;
  const dots = ["#ff5f57", "#febc2e", "#28c840"].map((color, i) => `<circle cx="${24 + 20 * i}" cy="22" r="6" fill="${color}"/>`);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}" ` +
    'font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="13">' +
    `<title>token-drift output: ${escape(summary(result))}</title>` +
    `<rect width="${WIDTH}" height="${height}" rx="10" fill="#0d1117"/>${dots.join("")}${rows.join("")}</svg>\n`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(file("docs/demo.svg"), draw());
