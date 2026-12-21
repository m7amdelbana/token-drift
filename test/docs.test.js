import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { draw } from "../docs/make-screenshot.js";
import { CHECKS } from "../src/checks.js";
import { ALLOW, loadConfig, OPTIONS } from "../src/config.js";
import { run, withFiles } from "./helpers.js";

const url = (path) => new URL(`../${path}`, import.meta.url);
const read = (path) => readFileSync(url(path), "utf8");
const readme = read("README.md");
const section = (heading) => readme.split(`\n${heading}\n`)[1].split(/\n#{1,3} /)[0];
const names = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);

test("the table of checks matches the code", () => {
  const rows = [...section("## Checks").matchAll(/^\| `([a-z-]+)` \| (\w+) \| (.+) \|$/gm)].map((row) => row.slice(1));
  assert.deepEqual(rows, Object.entries(CHECKS).map(([check, [severity, meaning]]) => [check, severity, meaning]));
});

test("command options and action inputs match", () => {
  const options = names(run(["--help"]).output, /^ {2}--([a-z-]+)/gm);
  assert.deepEqual(names(section("## Command options"), /^\| `--([a-z-]+)` \|/gm), options.filter((name) => !["help", "version"].includes(name)));
  const inputs = names(read("action.yml").split("runs:")[0], /^ {2}([a-z-]+):$/gm);
  assert.deepEqual(names(section("## Check pull requests"), /^\| `([a-z-]+)` \|/gm), inputs);
});

test("the action's descriptions are plain values that YAML reads as text", () => {
  for (const [line, value] of read("action.yml").split("runs:")[0].matchAll(/^ *[\w-]+: (.+)$/gm)) {
    if (!/^["'|>]/.test(value)) assert.doesNotMatch(value, /: | #/, line);
  }
});

test("the configuration example is valid and every option is described", () => {
  const text = section("## Configuration");
  const example = JSON.parse(text.split("```json\n")[1].split("```")[0]);
  assert.deepEqual(Object.keys(example), Object.keys(OPTIONS));
  assert.deepEqual(Object.keys(example.allow), Object.keys(ALLOW));
  assert.deepEqual(names(text, /^\| `(\w+)` \|/gm), Object.keys(OPTIONS));
  withFiles({ "design/tokens.json": { primary: "#0A84FF" }, "app/.token-drift.json": example }, (root) => {
    assert.deepEqual(loadConfig(join(root, "app/.token-drift.json")).tokens, [join(root, "design/tokens")]);
  });
});

test("the Node version matches package.json", () => {
  const { engines } = JSON.parse(read("package.json"));
  const version = engines.node.replace(">=", "");
  assert.ok(readme.includes(`Node ${version} or later`));
  assert.ok(readme.includes(`![Node ${version}+](https://img.shields.io/badge/node-${version}%2B-blue)`));
});

test("links inside the page work", () => {
  const headings = [...readme.matchAll(/^#+ (.+)$/gm)].map((match) => match[1].toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-"));
  for (const [, anchor] of readme.matchAll(/\]\(#([\w-]+)\)/g)) assert.ok(headings.includes(anchor), anchor);
  for (const [, path] of readme.matchAll(/\]\((?!#|https?:)([^)]+)\)/g)) assert.ok(existsSync(url(path)), path);
});

test("the screenshot is current", () => assert.equal(read("docs/demo.svg"), draw()));
