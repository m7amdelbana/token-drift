import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { CHECKS } from "./checks.js";
import { checkName, ConfigError, createConfig, either, FILENAME, loadConfig } from "./config.js";
import { checkProject } from "./drift.js";
import * as report from "./report.js";

const HELP = `Usage: token-drift [options] [folders...]

Compare the colours, spacing, corner radius and fonts in iOS and Android code with your design tokens.
Give the app folders to check (default: the current folder), such as an iOS and an Android project.

Options:
  --tokens <path>          design token file or folder, repeat for more (default: token files found in the folders)
  --format <name>          text (default), json, github, markdown or sarif
  --only <checks>          run only these checks, separated by commas
  --fail-on <severity>     error (default), warning or never
  --all                    list every place, not only the first ${3} of each problem
  --config <file>          config file (default: ${FILENAME} in the first folder)
  --baseline <file>        hide the problems recorded in this file
  --write-baseline <file>  record current problems and exit
  --list-checks            show every check and exit
  --version                show the version and exit
  --help                   show this help and exit`;

const string = { type: "string" };
const boolean = { type: "boolean" };
const OPTIONS = {
  tokens: { ...string, multiple: true },
  format: string,
  only: string,
  "fail-on": string,
  all: boolean,
  config: string,
  baseline: string,
  "write-baseline": string,
  "list-checks": boolean,
  version: boolean,
  help: { ...boolean, short: "h" },
};

function oneOf(name, value, choices) {
  if (!choices.includes(value)) throw new ConfigError(`--${name} must be ${either(choices)}`);
}

function readConfig(root, options) {
  const path = options.config ?? join(root, FILENAME);
  const config = options.config || existsSync(path) ? loadConfig(path) : createConfig();
  if (!options.only) return config;
  const wanted = options.only.split(",").map((check) => check.trim()).filter(Boolean);
  wanted.forEach(checkName);
  const severity = (check) => (config.severity(check) === "off" ? CHECKS[check][0] : config.severity(check));
  const checks = Object.fromEntries(Object.keys(CHECKS).map((check) => [check, wanted.includes(check) ? severity(check) : "off"]));
  return createConfig({ ...config, checks });
}

function readBaseline(path) {
  let findings;
  try {
    ({ findings } = JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    throw new ConfigError(error.code === "ENOENT" ? `'${path}' doesn't exist` : `${path}: ${error.message}`);
  }
  if (!Array.isArray(findings)) throw new ConfigError(`${path}: not a baseline file`);
  return findings;
}

export const fingerprint = ({ check, path, message }) => `${check}|${path}|${message}`;

export function subtractBaseline(findings, accepted) {
  const remaining = new Map();
  for (const item of accepted) remaining.set(item, (remaining.get(item) ?? 0) + 1);
  return findings.filter((finding) => {
    const key = fingerprint(finding);
    const count = remaining.get(key) ?? 0;
    if (count) remaining.set(key, count - 1);
    return !count;
  });
}

function run(argv, print) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    throw new ConfigError(error.message);
  }
  const { values: options, positionals } = parsed;
  if (options.help) return print(HELP), 0;
  if (options.version) return print(report.VERSION), 0;
  if (options["list-checks"]) {
    for (const [check, [severity, meaning]] of Object.entries(CHECKS)) print(`${check.padEnd(17)}${severity.padEnd(9)}${meaning}`);
    return 0;
  }
  const format = options.format ?? "text";
  const failOn = options["fail-on"] ?? "error";
  oneOf("format", format, ["text", "json", "github", "markdown", "sarif"]);
  oneOf("fail-on", failOn, ["error", "warning", "never"]);
  const roots = positionals.length ? positionals : ["."];
  for (const root of roots) if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new ConfigError(`'${root}' is not a folder`);

  const config = readConfig(roots[0], options);
  const accepted = options.baseline ? readBaseline(options.baseline) : [];
  const result = checkProject(roots, config, options.tokens ?? []);
  const target = options["write-baseline"];
  if (target) {
    try {
      writeFileSync(target, `${JSON.stringify({ findings: result.findings.map(fingerprint).sort() }, null, 1)}\n`);
    } catch (error) {
      throw new ConfigError(error.message);
    }
    print(`Recorded ${result.findings.length} problems in ${target}.`);
    return 0;
  }
  result.findings = subtractBaseline(result.findings, accepted);
  if (format === "text") print(report.text(result, { color: process.stdout.isTTY && !process.env.NO_COLOR, all: options.all }));
  else print(report[format](result));
  if (format === "github" && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.markdown(result));
  if (failOn === "never") return 0;
  return Number(result.findings.some((finding) => finding.severity === "error" || (failOn === "warning" && finding.severity === "warning")));
}

export function main(argv, { print = console.log, printError = console.error } = {}) {
  try {
    return run(argv, print);
  } catch (error) {
    if (!(error instanceof ConfigError) && !error.syscall) throw error;
    printError(`token-drift: ${error.message}`);
    return 2;
  }
}
