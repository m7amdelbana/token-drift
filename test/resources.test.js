import assert from "node:assert/strict";
import { test } from "node:test";
import { readAndroidXml } from "../src/android.js";
import { format } from "../src/color.js";
import { assetName, readColorSet, readInterfaceBuilder } from "../src/ios.js";

const show = (value) => (value && typeof value === "object" ? format(value) : String(value));
const definitions = (list) => list.map((item) => `${item.path.join("/")} ${item.scheme ?? "any"} ${item.type === "ref" ? `ref ${item.parts.join(".")}` : show(item.value)}`);
const uses = (list) => list.map((use) => `${use.line} ${use.kind} ${show(use.value)}`);

test("reads colours and sizes from Android values, and night values as dark", () => {
  const values = `<resources>
    <color name="primary_500">#FF0A84FF</color>
    <color name="text_primary">@color/primary_500</color>
    <color name="white">@android:color/white</color>
    <item name="scrim" type="color">#80000000</item>
    <dimen name="spacing_md">16dp</dimen>
    <dimen name="hairline">1px</dimen>
    <style name="Body"><item name="android:textSize">15sp</item></style>
</resources>`;
  const found = readAndroidXml(values, "app/src/main/res/values/colors.xml");
  assert.deepEqual(definitions(found.definitions), ["primary_500 any #0A84FF", "text_primary any ref primary_500", "white any #FFFFFF", "scrim any #000000 50%", "spacing_md any 16"]);
  assert.deepEqual(uses(found.uses), ["8 fontSize 15"]);
  const night = readAndroidXml('<resources><color name="surface">#1C1C1E</color></resources>', "app/src/main/res/values-night/colors.xml");
  assert.deepEqual(definitions(night.definitions), ["surface dark #1C1C1E"]);
  assert.deepEqual(readAndroidXml('<resources><color name="a">#FF0000</color></resources>', "app/src/main/res/values-sw600dp/colors.xml").definitions, []);
});

test("finds hardcoded values in layouts and drawables, on the attribute's line", () => {
  const layout = `<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:app="http://schemas.android.com/apk/res-auto"
    xmlns:tools="http://schemas.android.com/tools"
    android:padding="12dp"
    android:background="#F5F5F5"
    tools:background="#FF0000">
    <TextView
        android:textSize="17sp"
        android:fontFamily="@font/inter_bold"
        android:layout_height="44dp" />
    <com.google.android.material.card.MaterialCardView app:cardCornerRadius="10dp" app:contentPadding="9dp" />
</LinearLayout>`;
  assert.deepEqual(uses(readAndroidXml(layout, "app/src/main/res/layout/item.xml").uses), [
    "4 spacing 12",
    "5 color #F5F5F5",
    "8 fontSize 17",
    "9 fontFamily inter_bold",
    "11 radius 10",
    "11 spacing 9",
  ]);
  const shape = '<shape xmlns:android="http://schemas.android.com/apk/res/android"><corners android:radius="6dp"/><solid android:color="#0A84FF"/><padding android:left="5dp"/></shape>';
  assert.deepEqual(uses(readAndroidXml(shape, "app/src/main/res/drawable/bg.xml").uses), ["1 radius 6", "1 color #0A84FF", "1 spacing 5"]);
  const vector = '<vector xmlns:android="http://schemas.android.com/apk/res/android"><path android:fillColor="#FF123456"/></vector>';
  assert.deepEqual(readAndroidXml(vector, "app/src/main/res/drawable/icon.xml").uses, []);
});

test("reads colour sets from asset catalogs, with dark appearances and namespaces", () => {
  const colorSet = JSON.stringify({
    colors: [
      { idiom: "universal", color: { "color-space": "srgb", components: { red: "0x0A", green: "0x84", blue: "0xFF", alpha: "1.000" } } },
      { idiom: "universal", appearances: [{ appearance: "luminosity", value: "dark" }], color: { "color-space": "display-p3", components: { red: "0.251", green: "0.612", blue: "1.000", alpha: "1.000" } } },
      { idiom: "universal", appearances: [{ appearance: "contrast", value: "high" }], color: { "color-space": "srgb", components: { red: "0", green: "0", blue: "255", alpha: "1" } } },
    ],
  }, null, 2);
  const name = assetName("App/Assets.xcassets/Brand/Primary.colorset/Contents.json", new Set(["App/Assets.xcassets/Brand"]));
  assert.equal(name, "Brand/Primary");
  assert.equal(assetName("App/Assets.xcassets/Colors/Primary.colorset/Contents.json", new Set()), "Primary");
  assert.deepEqual(definitions(readColorSet(colorSet, name)), ["Brand/Primary any #0A84FF", "Brand/Primary dark #409CFF (Display P3)"]);
  assert.deepEqual(readColorSet(colorSet, name).map((item) => item.line), [5, 23]);
  assert.deepEqual(readColorSet("{ broken", "A"), []);
});

test("finds colours, fonts, spacing and corner radius in storyboards and XIBs", () => {
  const xib = `<?xml version="1.0" encoding="UTF-8"?>
<document type="com.apple.InterfaceBuilder3.CocoaTouch.XIB" version="3.0">
    <objects>
        <view id="1">
            <subviews>
                <label text="Hi" id="2"><fontDescription key="fontDescription" name="Avenir-Heavy" family="Avenir" pointSize="15"/>
                    <color key="textColor" red="0.039" green="0.518" blue="1" alpha="1" colorSpace="custom" customColorSpace="sRGB"/></label>
                <label text="Hey" id="6"><fontDescription key="fontDescription" type="system" pointSize="17"/></label>
                <stackView spacing="10" id="3"/>
            </subviews>
            <color key="backgroundColor" white="1" alpha="1" colorSpace="custom" customColorSpace="genericGamma22GrayColorSpace"/>
            <color key="tintColor" name="Primary"/>
            <constraints>
                <constraint firstItem="2" firstAttribute="leading" secondItem="1" secondAttribute="leading" constant="18" id="4"/>
                <constraint firstAttribute="height" constant="44" id="5"/>
            </constraints>
            <userDefinedRuntimeAttributes><userDefinedRuntimeAttribute type="number" keyPath="layer.cornerRadius"><integer key="value" value="12"/></userDefinedRuntimeAttribute></userDefinedRuntimeAttributes>
        </view>
    </objects>
    <resources><namedColor name="Primary"><color red="0.039" green="0.518" blue="1" alpha="1" colorSpace="custom" customColorSpace="sRGB"/></namedColor></resources>
</document>`;
  assert.deepEqual(uses(readInterfaceBuilder(xib).uses), [
    "6 fontSize 15",
    "6 fontFamily Avenir-Heavy",
    "7 color #0A84FF",
    "8 fontSize 17",
    "8 fontFamily system",
    "9 spacing 10",
    "11 color #FFFFFF",
    "14 spacing 18",
    "17 radius 12",
  ]);
  assert.deepEqual(readInterfaceBuilder("<document><objects>").uses, []);
});
