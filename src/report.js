import { readFileSync } from "node:fs";
import { CHECKS } from "./checks.js";

export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const SHOWN = 3;
const RANK = { error: 0, warning: 1, note: 2 };
const count = (number, noun) => `${number} ${noun}${number === 1 ? "" : "s"}`;
const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const place = ({ path, line }) => `${path}:${line}`;

/** Joins the findings that say the same thing, biggest groups first within each check. */
export function groups(findings) {
  const found = new Map();
  for (const finding of findings) {
    const key = `${finding.check}\u0000${finding.message}`;
    if (!found.has(key)) found.set(key, { check: finding.check, severity: finding.severity, message: finding.message, places: [] });
    found.get(key).places.push(finding);
  }
  const order = Object.keys(CHECKS);
  return [...found.values()].sort(
    (one, two) => RANK[one.severity] - RANK[two.severity] || order.indexOf(one.check) - order.indexOf(two.check) || two.places.length - one.places.length,
  );
}

export function summary({ findings, scanned, tokens, skipped }) {
  const counts = ["error", "warning", "note"].map((severity) => [severity, findings.filter((finding) => finding.severity === severity).length]);
  const problems = findings.length ? list(counts.filter(([, number]) => number).map(([severity, number]) => count(number, severity))) : "No problems";
  const source = tokens.count ? `compared with ${count(tokens.count, "token")} from ${count(tokens.files.length, "file")}` : "compared with the tokens the code defines (no design token file found)";
  const missing = tokens.unresolved.length ? `\n${count(tokens.unresolved.length, "token")} point to tokens that aren't in the files, such as ${tokens.unresolved[0]}: give every token file.` : "";
  const broken = skipped?.length ? `\n${count(skipped.length, "file")} couldn't be read, such as ${skipped[0]}.` : "";
  return `${problems} in ${count(scanned, "file")}, ${source}.${missing}${broken}`;
}

export function text(result, { color = false, all = false } = {}) {
  const paint = (code, value) => (color ? `\x1b[${code}m${value}\x1b[0m` : value);
  const shade = { error: "31", warning: "33", note: "36" };
  const lines = [];
  for (const group of groups(result.findings)) {
    lines.push(`${paint(shade[group.severity], group.severity.padEnd(7))}  ${paint("1", group.message)}  ${paint("2", group.check)}`);
    const shown = all ? group.places : group.places.slice(0, SHOWN);
    for (const item of shown) lines.push(`         ${place(item)}`);
    if (shown.length < group.places.length) lines.push(paint("2", `         and ${count(group.places.length - shown.length, "more place")} (--all lists them)`));
    lines.push("");
  }
  return [...lines, summary(result)].join("\n");
}

export function json(result) {
  const findings = result.findings.map(({ check, severity, path, line, column, message }) => ({ check, severity, path, line, column, message }));
  return JSON.stringify({ version: VERSION, filesChecked: result.scanned, filesSkipped: result.skipped ?? [], tokens: result.tokens, findings }, null, 2);
}

/** One annotation for each problem, on its first place, so that GitHub's limit on annotations isn't reached. */
export function github(result) {
  const escape = (value) => value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const property = (value) => escape(value).replace(/:/g, "%3A").replace(/,/g, "%2C");
  const kind = { error: "error", warning: "warning", note: "notice" };
  const lines = groups(result.findings).map(({ check, severity, message, places }) => {
    const [first, ...rest] = places;
    const more = rest.length ? `\n${count(rest.length, "more place")}: ${rest.slice(0, 10).map(place).join(", ")}${rest.length > 10 ? ", …" : ""}` : "";
    return `::${kind[severity]} file=${property(first.path)},line=${first.line},col=${first.column},title=${property(`token-drift: ${check}`)}::${escape(message + more)}`;
  });
  return [...lines, summary(result)].join("\n");
}

export function markdown(result) {
  const lines = ["### token-drift", "", summary(result)];
  const found = groups(result.findings);
  if (found.length) {
    const escape = (value) => value.replace(/\|/g, "\\|");
    lines.push("", "| Severity | Check | Problem | Places |", "| --- | --- | --- | ---: |");
    for (const group of found.slice(0, 30)) lines.push(`| ${group.severity} | \`${group.check}\` | ${escape(group.message)} | ${group.places.length} |`);
    if (found.length > 30) lines.push("", `And ${count(found.length - 30, "more problem")}.`);
  }
  return `${lines.join("\n")}\n`;
}

export function sarif(result) {
  const checks = [...new Set(result.findings.map((finding) => finding.check))].sort();
  const driver = {
    name: "token-drift",
    version: VERSION,
    informationUri: "https://github.com/m7amdelbana/token-drift",
    rules: checks.map((id) => ({ id, shortDescription: { text: CHECKS[id][1] } })),
  };
  const results = result.findings.map((finding) => ({
    ruleId: finding.check,
    level: finding.severity,
    message: { text: finding.message },
    locations: [{ physicalLocation: { artifactLocation: { uri: encodeURI(finding.path) }, region: { startLine: finding.line, startColumn: finding.column } } }],
  }));
  return JSON.stringify({ $schema: "https://json.schemastore.org/sarif-2.1.0.json", version: "2.1.0", runs: [{ tool: { driver }, results }] }, null, 2);
}
