import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { CHECKS, SEVERITIES } from "./checks.js";
import { parseCss } from "./color.js";

export const FILENAME = ".token-drift.json";
export const ALLOW = { colors: "string", spacing: "number", radius: "number", fontSizes: "number", fonts: "string" };
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isStrings = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
export const OPTIONS = {
  tokens: [isStrings, "a list of strings"],
  exclude: [isStrings, "a list of strings"],
  nearColor: [(value) => typeof value === "number" && value >= 0 && value <= 50, "a number from 0 to 50"],
  allow: [isObject, "an object"],
  names: [(value) => isObject(value) && Object.values(value).every((item) => typeof item === "string"), "an object of strings"],
  checks: [isObject, "an object"],
};

export class ConfigError extends Error {}

/** 'a, b or c'. */
export const either = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`);

export function glob(pattern) {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${source}$`, "s");
}

export function createConfig(options = {}) {
  const config = { tokens: [], exclude: [], nearColor: 3, allow: {}, names: {}, checks: {}, ...options };
  const patterns = config.exclude.map((pattern) => pattern.replace(/^\.\//, "").replace(/\/$/, "")).map((pattern) => [pattern.includes("/"), glob(pattern)]);
  config.excludes = (path) => patterns.some(([full, pattern]) => pattern.test(full ? path : path.split("/").at(-1)));
  config.severity = (check) => (Object.hasOwn(config.checks, check) ? config.checks[check] : CHECKS[check][0]);
  config.allowed = {
    colors: (config.allow.colors ?? []).map(parseCss).filter(Boolean),
    spacing: config.allow.spacing ?? [],
    radius: config.allow.radius ?? [],
    fontSizes: config.allow.fontSizes ?? [],
    fonts: config.allow.fonts ?? [],
  };
  return config;
}

export function loadConfig(path) {
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new ConfigError(error.code === "ENOENT" ? `'${path}' doesn't exist` : `${path}: ${error.message}`);
  }
  if (!isObject(data)) throw new ConfigError(`${path}: expected a JSON object`);
  const { $schema, ...options } = data;
  for (const [name, value] of Object.entries(options)) {
    if (!Object.hasOwn(OPTIONS, name)) throw new ConfigError(`${path}: unknown option '${name}' (use ${Object.keys(OPTIONS).join(", ")})`);
    if (!OPTIONS[name][0](value)) throw new ConfigError(`${path}: '${name}' must be ${OPTIONS[name][1]}`);
  }
  for (const [name, values] of Object.entries(options.allow ?? {})) {
    if (!Object.hasOwn(ALLOW, name)) throw new ConfigError(`${path}: unknown list 'allow.${name}' (use ${Object.keys(ALLOW).join(", ")})`);
    if (!Array.isArray(values) || !values.every((value) => typeof value === ALLOW[name])) throw new ConfigError(`${path}: 'allow.${name}' must be a list of ${ALLOW[name]}s`);
    if (name === "colors") for (const value of values) if (!parseCss(value)) throw new ConfigError(`${path}: '${value}' in 'allow.colors' isn't a colour`);
  }
  for (const [check, severity] of Object.entries(options.checks ?? {})) {
    if (!Object.hasOwn(CHECKS, check)) throw new ConfigError(`${path}: unknown check '${check}' (run with --list-checks)`);
    if (!SEVERITIES.includes(severity)) throw new ConfigError(`${path}: check '${check}' must be ${either(SEVERITIES)}`);
  }
  const folder = dirname(path);
  return createConfig({ ...options, tokens: (options.tokens ?? []).map((item) => resolve(folder, item)) });
}

export function checkName(check) {
  if (!Object.hasOwn(CHECKS, check)) throw new ConfigError(`unknown check '${check}' (run with --list-checks)`);
}
