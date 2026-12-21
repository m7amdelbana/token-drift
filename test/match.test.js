import assert from "node:assert/strict";
import { test } from "node:test";
import { createMatcher } from "../src/match.js";
import { fontKey, keysOf, words } from "../src/names.js";

const token = (name, kind = "color", extra = {}) => ({ name, path: name.split("/"), kind, uses: new Set(extra.uses ?? []), code: extra.code ?? {}, variants: [] });

test("splits names into words", () => {
  assert.deepEqual(words("AppColors.primary500"), ["app", "color", "primary", "500"]);
  assert.deepEqual(words("text_primary-bg"), ["text", "primary", "bg"]);
  assert.deepEqual(words("Background/Grey"), ["bg", "gray"]);
  assert.deepEqual(keysOf(["AppColors", "textPrimary"], "color").map((key) => key.key), ["textprimary"]);
  assert.deepEqual(keysOf(["color", "bg", "brand"], "color").map((key) => key.key), ["bgbrand", "brand"]);
});

test("matches font names to families", () => {
  for (const name of ["Inter-SemiBold", "inter_bold", "Inter", "InterVariable"]) assert.equal(fontKey(name), "inter", name);
  for (const name of ["SF Pro Text", "SFProDisplay-Bold", ".AppleSystemUIFont", "Roboto", "sans-serif-medium", "system"]) assert.equal(fontKey(name), "system", name);
  assert.equal(fontKey("AvenirNext-DemiBold"), fontKey("Avenir Next"));
});

test("matches code names to design tokens", () => {
  const tokens = [
    token("color/text/primary"),
    token("color/bg/brand"),
    token("color/bg/primary"),
    token("neutral/gray/100"),
    token("blue/gray/100"),
    token("orange/200"),
    token("spacing/md", "number", { uses: ["spacing"] }),
    token("radius/md", "number", { uses: ["radius"] }),
    token("color/accent", "color", { code: { ios: ["Theme", "accentTint"], android: ["accent_tint"] } }),
  ];
  const match = createMatcher(tokens, { "Legacy.brandBlue": "color/bg/brand" });
  const names = (path, platform = "ios", families = ["color"]) => match(path, platform, families)?.tokens.map((item) => item.name) ?? [];
  assert.deepEqual(names(["AppColors", "textPrimary"]), ["color/text/primary"]);
  assert.deepEqual(names(["text_primary"], "android"), ["color/text/primary"]);
  assert.deepEqual(names(["primaryText"]), ["color/text/primary"]);
  assert.deepEqual(names(["Colors", "Background", "brand"]), ["color/bg/brand"]);
  assert.deepEqual(names(["MyAppBgBrand"]), ["color/bg/brand"]);
  assert.deepEqual(names(["Palette", "orange200"]), ["orange/200"]);
  assert.deepEqual(names(["myapp_bg"], "android"), []);
  assert.deepEqual(names(["gray100"]), []);
  assert.deepEqual(names(["Theme", "accentTint"]), ["color/accent"]);
  assert.deepEqual(names(["accent_tint"], "android"), ["color/accent"]);
  assert.deepEqual(names(["Legacy", "brandBlue"]), ["color/bg/brand"]);
  assert.deepEqual(names(["Colors", "Old", "textPrimary"]), []);
  assert.deepEqual(names(["Spacing", "md"], "ios", ["spacing"]), ["spacing/md"]);
  assert.deepEqual(names(["Dimens", "md"], "ios", ["spacing", "radius", "fontSize"]), []);
});
