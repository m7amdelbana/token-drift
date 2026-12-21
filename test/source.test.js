import assert from "node:assert/strict";
import { test } from "node:test";
import { format } from "../src/color.js";
import { readSource } from "../src/source.js";

const show = (value) => (value && typeof value === "object" ? format(value) : String(value));
const describe = (item) => {
  if (item.type === "ref") return `ref ${item.parts.join(".")}`;
  if (item.type === "asset") return `asset ${item.name}`;
  return `${item.type} ${show(item.value)}`;
};
const read = (text, language, file) => {
  const { definitions, uses } = readSource(text, language, file);
  return {
    definitions: definitions.map((item) => `${item.line} ${item.path.join(".")} ${item.scheme ?? "any"} ${describe(item)}${item.alpha === undefined ? "" : ` ${item.alpha}`}${item.private ? " private" : ""}`),
    uses: uses.map((use) => `${use.line} ${use.kind} ${show(use.value)}`).sort((one, two) => parseInt(one) - parseInt(two) || (one < two ? -1 : 1)),
  };
};

test("reads Swift colour and size tokens, with dark mode and references", () => {
  assert.deepEqual(read(`import SwiftUI
import UIKit

enum Palette {
    static let brand = Color(hex: "#0A84FF")
    static let text = UIColor(red: 28 / 255, green: 28 / 255, blue: 30 / 255, alpha: 1)
    static let wide = Color(.displayP3, red: 1, green: 0, blue: 0)
    static let paper = UIColor(white: 0.95, alpha: 1)
    static let literal = #colorLiteral(red: 1, green: 0.5843137255, blue: 0, alpha: 1)
    static let surface = UIColor { traits in
        traits.userInterfaceStyle == .dark ? UIColor(white: 0.11, alpha: 1) : .white
    }
    static let accent = Color("Accent")
    static let faded = brand.opacity(0.5)
}

extension Color {
    static let cardBackground = Color(light: Color(hex: "#FFFFFF"), dark: Color(hex: "#1C1C1E"))
}

enum Spacing {
    static let md: CGFloat = 16
    static let lg = 24.0
}
`, "swift", "Theme/Palette.swift").definitions, [
    "5 Palette.brand any color #0A84FF",
    "6 Palette.text any color #1C1C1E",
    "7 Palette.wide any color #FF0000 (Display P3)",
    "8 Palette.paper any color #F2F2F2",
    "9 Palette.literal any color #FF9500",
    "11 Palette.surface dark color #1C1C1C",
    "11 Palette.surface light color #FFFFFF",
    "13 Palette.accent any asset Accent",
    "14 Palette.faded any ref brand 0.5",
    "18 Color.cardBackground light color #FFFFFF",
    "18 Color.cardBackground dark color #1C1C1E",
    "22 Spacing.md any number 16",
    "23 Spacing.lg any number 24",
  ]);
});

test("finds hardcoded values in SwiftUI and UIKit, but not in previews, SF Symbols or fallbacks", () => {
  const { definitions, uses } = read(`import SwiftUI

struct CardView: View {
    var body: some View {
        VStack(spacing: 12) {
            Text("Hi")
                .font(.system(size: 15, weight: .semibold))
                .foregroundColor(Color(red: 0.2, green: 0.2, blue: 0.2))
            Image(systemName: "star")
                .font(.system(size: 30))
        }
        .padding(.horizontal, 20)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color(hex: "#F5F5F5")))
        .font(.custom("Inter-Bold", size: 17))
    }
}

final class CardCell: UITableViewCell {
    let padding: CGFloat = 13
    func setUp() {
        layer.cornerRadius = 6
        stack.spacing = 9
        title.font = UIFont(name: "Avenir-Heavy", size: 19) ?? .systemFont(ofSize: 19)
        title.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 14).isActive = true
        badge.snp.makeConstraints { make in make.top.equalToSuperview().offset(7) }
    }
}

#Preview {
    CardView().padding(99)
}
`, "swift", "Views/CardView.swift");
  assert.deepEqual(definitions, []);
  assert.deepEqual(uses, [
    "5 spacing 12",
    "7 fontFamily system",
    "7 fontSize 15",
    "8 color #333333",
    "12 spacing 20",
    "13 color #F5F5F5",
    "13 radius 10",
    "14 fontFamily Inter-Bold",
    "14 fontSize 17",
    "19 spacing 13",
    "21 radius 6",
    "22 spacing 9",
    "23 fontFamily Avenir-Heavy",
    "23 fontSize 19",
    "24 spacing 14",
    "25 spacing 7",
  ]);
});

test("reads Kotlin and Compose tokens and values", () => {
  assert.deepEqual(read(`package com.example.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

val Blue500 = Color(0xFF0A84FF)
val Scrim = Color(0x80000000)

object AppColors {
    val textPrimary = Color(0xFF1C1C1E)
    val link = Blue500
}

object Spacing {
    val md = 16.dp
    val lg = 24.dp
}

private val LightColors = lightColorScheme(primary = Blue500, background = Color.White)
private val DarkColors = darkColorScheme(primary = Color(0xFF409CFF), background = Color.Black)

@Composable
fun Card(modifier: Modifier = Modifier) {
    Column(modifier.padding(horizontal = 12.dp).clip(RoundedCornerShape(10.dp))) {
        Text("Hi", fontSize = 15.sp, color = Color(0xFF333333))
        Spacer(Modifier.height(18.dp))
    }
}

@Preview
@Composable
fun CardPreview() { Card(Modifier.padding(99.dp)) }
`, "kotlin", "ui/theme/Theme.kt"), {
    definitions: [
      "6 Blue500 any color #0A84FF",
      "7 Scrim any color #000000 50%",
      "10 AppColors.textPrimary any color #1C1C1E",
      "11 AppColors.link any ref Blue500",
      "15 Spacing.md any number 16",
      "16 Spacing.lg any number 24",
      "19 LightColors.primary light ref Blue500 private",
      "19 LightColors.background light color #FFFFFF private",
      "20 DarkColors.primary dark color #409CFF private",
      "20 DarkColors.background dark color #000000 private",
    ],
    uses: ["24 radius 10", "24 spacing 12", "25 color #333333", "25 fontSize 15", "26 spacing 18"],
  });
});

test("reads Java colours and survives broken code", () => {
  const { uses } = read('class A { void b() { paint.setColor(Color.parseColor("#FF5722")); view.setPadding(1, 2 } }', "java", "A.java");
  assert.deepEqual(uses, ["1 color #FF5722"]);
  for (const text of ["static let a = Color(", "val x = ((((", "enum E { case a = ", '"#12'])
    for (const language of ["swift", "kotlin"]) assert.doesNotThrow(() => readSource(text, language, "x"));
});
