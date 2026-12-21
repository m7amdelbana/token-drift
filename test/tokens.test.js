import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { format } from "../src/color.js";
import { calculate, loadTokens, tokenFiles, valuesFor } from "../src/tokens.js";
import { figma, withFiles } from "./helpers.js";

const load = (files) => withFiles(files, (root) => loadTokens(tokenFiles(root)));
const show = (token, platform = "ios") => {
  const { light, dark } = valuesFor(token, platform);
  const text = (values) => values.map((value) => (typeof value === "object" ? format(value) : value)).join(" ");
  return text(light) === text(dark) ? text(light) : `${text(light)} | ${text(dark)}`;
};
const byName = (result) => Object.fromEntries(result.tokens.map((token) => [`${token.kind}${token.part ? "+" : ""} ${token.name}`, show(token)]));

test("does the arithmetic in token values", () => {
  assert.equal(calculate("4 * (2 + 1)"), 12);
  assert.equal(calculate("1rem + 2px"), 18);
  assert.equal(calculate("-8dp / 2"), -4);
  assert.equal(calculate("12px solid"), undefined);
});

test("reads Figma exports, one file for each mode, with references between files", () => {
  const result = load({
    "Primitives.tokens.json": figma("Value", { "blue/500": "#0A84FF", "blue/400": "#409CFF" }),
    "Light.tokens.json": figma("Light", { "bg/brand": "{blue.500}", "text/primary": "#1C1C1E" }),
    "Dark.tokens.json": figma("Dark", { "bg/brand": "{blue.400}", "text/primary": "#FFFFFF" }),
    "Mode 1.tokens.json": figma("Mode 1", { "spacing/md": 16, "radius/lg": 12, "font-size/body": 16, "font/base": "Inter" }),
  });
  assert.deepEqual(result.unresolved, []);
  assert.deepEqual(byName(result), {
    "color blue/500": "#0A84FF",
    "color blue/400": "#409CFF",
    "color bg/brand": "#0A84FF | #409CFF",
    "color text/primary": "#1C1C1E | #FFFFFF",
    "number spacing/md": "16",
    "number radius/lg": "12",
    "number font-size/body": "16",
    "fontFamily font/base": "Inter",
  });
  const uses = Object.fromEntries(result.tokens.filter((token) => token.kind === "number").map((token) => [token.name, [...token.uses]]));
  assert.deepEqual(uses, { "spacing/md": ["spacing"], "radius/lg": ["radius"], "font-size/body": ["fontSize"] });
});

test("reads Tokens Studio files with sets, maths and rgba()", () => {
  const result = load({
    "tokens.json": {
      core: { blue: { value: "#0A84FF", type: "color" }, base: { value: "4", type: "spacing" } },
      light: { bg: { value: "rgba({blue}, 0.5)", type: "color" }, gap: { value: "{base} * 4", type: "spacing" } },
      dark: { bg: { value: "{blue}", type: "color" } },
      $themes: [],
      $metadata: { tokenSetOrder: ["core", "light", "dark"] },
    },
  });
  const found = byName(result);
  assert.equal(found["color bg"], "#0A84FF 50% | #0A84FF");
  assert.equal(found["number gap"], "16");
});

test("reads typography, the Figma REST API and plain maps", () => {
  const result = load({
    "type.tokens.json": { body: { $type: "typography", $value: { fontFamily: ["Inter", "sans-serif"], fontSize: { value: 16, unit: "px" }, fontWeight: 400 } } },
    "variables.json": {
      meta: {
        variableCollections: { c: { id: "c", name: "Colors", defaultModeId: "1", modes: [{ modeId: "1", name: "Light" }, { modeId: "2", name: "Dark" }] } },
        variables: {
          a: { id: "a", name: "base/white", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { 1: { r: 1, g: 1, b: 1, a: 1 }, 2: { r: 1, g: 1, b: 1, a: 1 } } },
          b: { id: "b", name: "bg/page", variableCollectionId: "c", resolvedType: "COLOR", valuesByMode: { 1: { type: "VARIABLE_ALIAS", id: "a" }, 2: { r: 0, g: 0, b: 0, a: 1 } } },
        },
      },
    },
    "plain.tokens.json": { brand: { accent: "#FF9500" } },
  });
  const found = byName(result);
  assert.equal(found["number body"], "16");
  assert.equal(found["fontFamily+ body"], "Inter");
  assert.equal(found["color bg/page"], "#FFFFFF | #000000");
  assert.equal(found["color brand/accent"], "#FF9500");
});

test("says which references it couldn't follow, and rejects files it can't read", () => {
  const result = load({ "semantic.tokens.json": figma("Light", { "bg/brand": "{blue.500}" }) });
  assert.deepEqual(result.unresolved, ["bg/brand"]);
  withFiles({ "broken.tokens.json": "{ nope" }, (root) => assert.throws(() => loadTokens(tokenFiles(root)), /broken\.tokens\.json/));
  withFiles({ "resolver.json": { resolutionOrder: [] } }, (root) => assert.throws(() => loadTokens([join(root, "resolver.json")]), /resolver file/));
});
