import assert from "node:assert/strict";
import { test } from "node:test";
import { ciede2000, difference, displayP3, format, hex, hsb, parseCss, sameColor } from "../src/color.js";

test("CIEDE2000 matches the published test data", () => {
  const pairs = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, 0, 0], [50, -1, 2], 2.3669],
    [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
    [[50, -0.001, 2.49], [50, 0.0011, -2.49], 4.7461],
    [[50, 2.5, 0], [73, 25, -18], 27.1492],
    [[50, 2.5, 0], [50, 3.1736, 0.5854], 1.0],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
    [[22.7233, 20.0904, -46.694], [23.0331, 14.973, -42.5619], 2.0373],
    [[90.9257, -0.5406, -0.9208], [88.6381, -0.8985, -0.7239], 1.5381],
    [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
  ];
  for (const [one, two, expected] of pairs) assert.ok(Math.abs(ciede2000(one, two) - expected) < 0.0001, `${one} ${two}`);
});

test("reads CSS colours", () => {
  const cases = {
    "#0A84FF": "#0A84FF",
    "#fff": "#FFFFFF",
    "#0A84FF80": "#0A84FF 50%",
    "rgb(10, 132, 255)": "#0A84FF",
    "rgba(10 132 255 / 50%)": "#0A84FF 50%",
    "hsl(0 100% 50%)": "#FF0000",
    "oklch(0.6279554 0.2576833 29.2338)": "#FF0000",
    "rgba(#0A84FF, 0.5)": "#0A84FF 50%",
    transparent: "#000000 0%",
  };
  for (const [text, expected] of Object.entries(cases)) assert.equal(format(parseCss(text)), expected, text);
  for (const text of ["linear-gradient(red, blue)", "#12345", "rgb(1, 2)"]) assert.equal(parseCss(text), undefined, text);
});

test("converts Display P3 and HSB, and keeps P3 colours that sRGB can't show", () => {
  assert.equal(format(displayP3(0.5, 0.5, 0.5)), "#808080");
  assert.equal(format(displayP3(1, 0, 0)), "#FF0000 (Display P3)");
  assert.equal(format(hsb(0, 0, 1)), "#FFFFFF");
  assert.equal(format(hex("FF0A84FF", { alphaFirst: true })), "#0A84FF");
});

test("compares colours", () => {
  assert.ok(sameColor(parseCss("#0A84FF"), parseCss("#0B84FF")));
  assert.ok(!sameColor(parseCss("#0A84FF"), parseCss("#0A84FF80")));
  assert.ok(sameColor(parseCss("#00000000"), parseCss("#FFFFFF00")));
  assert.equal(difference(parseCss("#0A84FF"), parseCss("#0A84FF80")), Infinity);
  assert.ok(Math.abs(difference(parseCss("#0A84FF"), parseCss("#0A7FFF")) - 1.8) < 0.05);
});
