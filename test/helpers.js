import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { main } from "../src/cli.js";

export function withFiles(files, use) {
  const root = mkdtempSync(join(tmpdir(), "token-drift-"));
  try {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`);
    }
    return use(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function run(args) {
  const output = [];
  const errors = [];
  const code = main(args, { print: (line) => output.push(line), printError: (line) => errors.push(line) });
  return { code, output: output.join("\n"), errors: errors.join("\n") };
}

/** Runs on files and returns "check: message" for every finding. */
export const findings = (files, ...args) =>
  withFiles(files, (root) => {
    const { output, errors } = run(["--format", "json", ...args.map((arg) => arg.replace("<root>", root)), root]);
    if (errors) throw new Error(errors);
    return JSON.parse(output).findings.map(({ check, message }) => `${check}: ${message}`);
  });

const component = (hex, at) => Math.round((parseInt(hex.slice(at, at + 2), 16) / 255) * 10000) / 10000;
export const figmaColor = (hex) => ({ colorSpace: "srgb", components: [1, 3, 5].map((at) => component(hex, at)), alpha: 1, hex: hex.slice(0, 7) });

/** A Figma variables export for one mode, from { "bg/primary": "#FFFFFF", "spacing/md": 16 }. */
export function figma(mode, values, extensions = {}) {
  const document = { $extensions: { "com.figma.modeName": mode } };
  for (const [name, value] of Object.entries(values)) {
    let node = document;
    const parts = name.split("/");
    for (const part of parts.slice(0, -1)) node = node[part] ??= {};
    const kind = typeof value === "number" ? "number" : value.startsWith("#") ? "color" : value.startsWith("{") ? "color" : "string";
    const scopes = { spacing: ["GAP"], radius: ["CORNER_RADIUS"], "font-size": ["FONT_SIZE"], font: ["FONT_FAMILY"] }[parts[0]] ?? ["ALL_SCOPES"];
    node[parts.at(-1)] = { $type: kind, $value: kind === "color" && value.startsWith("#") ? figmaColor(value) : value, $extensions: { "com.figma.scopes": scopes, ...extensions[name] } };
  }
  return document;
}
