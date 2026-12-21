import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CHECKS } from "../src/checks.js";
import { figma, run, withFiles } from "./helpers.js";

const file = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const demo = file("examples/demo");
const { version } = JSON.parse(readFileSync(file("package.json"), "utf8"));
delete process.env.GITHUB_STEP_SUMMARY;

const TOKENS = {
  "design/Light.tokens.json": figma("Light", { "bg/primary": "#FFFFFF", "text/primary": "#1C1C1E", "brand/primary": "#0A84FF" }),
  "design/Dark.tokens.json": figma("Dark", { "bg/primary": "#000000", "text/primary": "#FFFFFF", "brand/primary": "#0A84FF" }),
  "design/Mode 1.tokens.json": figma("Mode 1", {
    "spacing/sm": 8,
    "spacing/md": 16,
    "spacing/lg": 24,
    "radius/md": 8,
    "radius/lg": 12,
    "font-size/caption": 12,
    "font-size/body": 16,
    "font-size/title": 20,
    "font/base": "Inter",
  }),
};

const APP = {
  ...TOKENS,
  "ios/App/Palette.swift": `import SwiftUI

enum Palette {
    static let bgPrimary = Color(hex: "#FFFFFF")
    static let textPrimary = Color(hex: "#2C2C2E")
    static let link = Color(hex: "#FF0000")
}
`,
  "ios/App/CardView.swift": `import SwiftUI

struct CardView: View {
    var body: some View {
        Text("Hello")
            .padding(13)
            .font(.custom("Inter-Regular", size: 15))
            .foregroundColor(Color(hex: "#0A84FE"))
            .background(Color(hex: "#123456"))
            .cornerRadius(10)
    }
}
`,
  "android/app/src/main/res/values/colors.xml": `<resources>
    <color name="bg_primary">#FFFFFF</color>
    <color name="text_primary">#1C1C1E</color>
</resources>
`,
};

const ARGS = ["<root>/ios", "<root>/android", "--tokens", "<root>/design"];
const view = (name, lines) => `import SwiftUI

struct ${name}: View {
    var body: some View {
${lines.map((line) => `        ${line}`).join("\n")}
    }
}
`;

/** Runs on files, with <root> standing for their folder in the arguments and the output. */
const check = (files, args, more) =>
  withFiles(files, (root) => {
    const result = run(args.map((arg) => arg.replaceAll("<root>", root)));
    const clean = (text) => text.replaceAll(root, "<root>");
    const found = { ...result, output: clean(result.output), errors: clean(result.errors) };
    return more ? more(found, root) : found;
  });

test("checks the demo app and fails on a token with the wrong value", () => {
  const { code, output } = run([join(demo, "ios"), join(demo, "android"), "--tokens", join(demo, "design/tokens")]);
  assert.equal(code, 1);
  const lines = output.replaceAll(`${demo}/`, "").split("\n");
  assert.ok(lines.includes("error    Palette.bgSecondary is #F5F5F5, but the token bg/secondary is #F2F2F7  token-value"));
  assert.ok(lines.includes("         ios/Harbor/Theme/Palette.swift:5"));
  assert.equal(lines.at(-1), "3 errors, 10 warnings and 2 notes in 10 files, compared with 22 tokens from 3 files.");
});

test("reports every kind of problem in a small app", () => {
  const { code, output } = check(APP, ARGS);
  assert.equal(code, 1);
  assert.equal(
    output,
    `error    Palette.textPrimary is #2C2C2E, but the token text/primary is #1C1C1E  token-value
         <root>/ios/App/Palette.swift:5

warning  #123456 matches no token  unknown-color
         <root>/ios/App/CardView.swift:9

warning  Palette.link is #FF0000, which matches no token  unknown-color
         <root>/ios/App/Palette.swift:6

warning  13 isn't on the spacing scale (nearest: 8 spacing/sm, 16 spacing/md)  spacing
         <root>/ios/App/CardView.swift:6

warning  10 isn't on the corner radius scale (nearest: 8 radius/md, 12 radius/lg)  corner-radius
         <root>/ios/App/CardView.swift:10

warning  15 isn't on the type scale (nearest: 12 font-size/caption, 16 font-size/body)  font-size
         <root>/ios/App/CardView.swift:7

note     #0A84FE is the token brand/primary  hardcoded-color
         <root>/ios/App/CardView.swift:8

1 error, 5 warnings and 1 note in 3 files, compared with 12 tokens from 3 files.`,
  );
});

test("prints JSON, GitHub annotations, Markdown and SARIF", () => {
  const output = (format) => check(APP, [...ARGS, "--format", format]).output;
  const json = JSON.parse(output("json"));
  assert.equal(json.version, version);
  assert.equal(json.filesChecked, 3);
  assert.deepEqual(json.filesSkipped, []);
  assert.deepEqual(json.tokens, { files: ["Dark", "Light", "Mode 1"].map((mode) => `<root>/design/${mode}.tokens.json`), count: 12, unresolved: [] });
  assert.equal(json.findings.length, 7);
  assert.deepEqual(json.findings[0], {
    check: "token-value",
    severity: "error",
    path: "<root>/ios/App/Palette.swift",
    line: 5,
    column: 30,
    message: "Palette.textPrimary is #2C2C2E, but the token text/primary is #1C1C1E",
  });

  const github = output("github").split("\n");
  assert.equal(github[0], "::error file=<root>/ios/App/Palette.swift,line=5,col=30,title=token-drift%3A token-value::Palette.textPrimary is #2C2C2E, but the token text/primary is #1C1C1E");
  assert.equal(github[6], "::notice file=<root>/ios/App/CardView.swift,line=8,col=30,title=token-drift%3A hardcoded-color::#0A84FE is the token brand/primary");
  assert.equal(github[7], "1 error, 5 warnings and 1 note in 3 files, compared with 12 tokens from 3 files.");

  const markdown = output("markdown").split("\n");
  assert.deepEqual(markdown.slice(0, 6), [
    "### token-drift",
    "",
    "1 error, 5 warnings and 1 note in 3 files, compared with 12 tokens from 3 files.",
    "",
    "| Severity | Check | Problem | Places |",
    "| --- | --- | --- | ---: |",
  ]);
  assert.equal(markdown[6], "| error | `token-value` | Palette.textPrimary is #2C2C2E, but the token text/primary is #1C1C1E | 1 |");

  const sarif = JSON.parse(output("sarif"));
  assert.equal(sarif.version, "2.1.0");
  const [{ tool, results }] = sarif.runs;
  assert.deepEqual(
    tool.driver.rules.map((rule) => rule.id),
    ["corner-radius", "font-size", "hardcoded-color", "spacing", "token-value", "unknown-color"],
  );
  assert.equal(results.length, 7);
  assert.deepEqual(results[0], {
    ruleId: "token-value",
    level: "error",
    message: { text: "Palette.textPrimary is #2C2C2E, but the token text/primary is #1C1C1E" },
    locations: [{ physicalLocation: { artifactLocation: { uri: "<root>/ios/App/Palette.swift" }, region: { startLine: 5, startColumn: 30 } } }],
  });
});

test("adds the table to the GitHub job summary", () => {
  withFiles(APP, (root) => {
    const summary = join(root, "summary.md");
    process.env.GITHUB_STEP_SUMMARY = summary;
    try {
      run([`${root}/ios`, `${root}/android`, "--tokens", `${root}/design`, "--format", "github"]);
    } finally {
      delete process.env.GITHUB_STEP_SUMMARY;
    }
    assert.match(readFileSync(summary, "utf8"), /^### token-drift\n\n1 error, 5 warnings and 1 note in 3 files.*\n\n\| Severity \| Check \| Problem \| Places \|\n/);
  });
});

test("runs only the checks asked for, fails on warnings when asked and lists every place with --all", () => {
  const files = { ...APP, "ios/App/List.swift": view("List", ['Text("a").padding(13)', 'Text("b").padding(13)', 'Text("c").padding(13)', 'Text("d").padding(13)']) };
  const only = check(files, [...ARGS, "--only", "spacing, font-size", "--format", "json"]);
  assert.equal(only.code, 0);
  assert.deepEqual([...new Set(JSON.parse(only.output).findings.map((finding) => finding.check))], ["spacing", "font-size"]);
  assert.equal(check(files, [...ARGS, "--only", "spacing", "--fail-on", "warning"]).code, 1);
  assert.equal(check(files, [...ARGS, "--only", "hardcoded-color", "--fail-on", "warning"]).code, 0);
  assert.equal(check(files, [...ARGS, "--fail-on", "never"]).code, 0);

  const spacing = (text) => text.split("\n\n").find((group) => group.includes("spacing scale"));
  assert.equal(
    spacing(check(files, ARGS).output),
    `warning  13 isn't on the spacing scale (nearest: 8 spacing/sm, 16 spacing/md)  spacing
         <root>/ios/App/CardView.swift:6
         <root>/ios/App/List.swift:5
         <root>/ios/App/List.swift:6
         and 2 more places (--all lists them)`,
  );
  assert.equal(
    spacing(check(files, [...ARGS, "--all"]).output),
    `warning  13 isn't on the spacing scale (nearest: 8 spacing/sm, 16 spacing/md)  spacing
         <root>/ios/App/CardView.swift:6
         <root>/ios/App/List.swift:5
         <root>/ios/App/List.swift:6
         <root>/ios/App/List.swift:7
         <root>/ios/App/List.swift:8`,
  );
});

test("reads the config file in the first folder", () => {
  const config = {
    allow: { colors: ["#123456"], radius: [10] },
    names: { "Palette.link": "brand/primary" },
    checks: { "hardcoded-color": "off", spacing: "error" },
    exclude: ["Generated"],
  };
  const files = { ...APP, "ios/.token-drift.json": config, "ios/Generated/Colors.swift": 'import SwiftUI\n\nenum Generated {\n    static let tint = Color(hex: "#ABCDEF")\n}\n' };
  const expected = `error    Palette.textPrimary is #2C2C2E, but the token text/primary is #1C1C1E  token-value
         <root>/ios/App/Palette.swift:5

error    Palette.link is #FF0000, but the token brand/primary is #0A84FF  token-value
         <root>/ios/App/Palette.swift:6

error    13 isn't on the spacing scale (nearest: 8 spacing/sm, 16 spacing/md)  spacing
         <root>/ios/App/CardView.swift:6

warning  15 isn't on the type scale (nearest: 12 font-size/caption, 16 font-size/body)  font-size
         <root>/ios/App/CardView.swift:7

3 errors and 1 warning in 3 files, compared with 12 tokens from 3 files.`;
  assert.deepEqual(check(files, ARGS), { code: 1, output: expected, errors: "" });

  const relative = { ...files, "ios/.token-drift.json": { ...config, tokens: ["../design"] } };
  assert.equal(check(relative, ["<root>/ios", "<root>/android"]).output, expected);
  const elsewhere = { ...APP, "config/drift.json": config };
  assert.equal(check(elsewhere, [...ARGS, "--config", "<root>/config/drift.json"]).output, expected);
});

test("skips places marked with ignore comments", () => {
  const files = {
    ...TOKENS,
    "ios/App/Screen.swift": view("Screen", [
      "VStack(spacing: 13) { // token-drift:ignore spacing",
      '    Text("a").font(.system(size: 15)) // token-drift:ignore font-size,spacing',
      "    // token-drift:ignore-next-line",
      '    Text("b").padding(13)',
      '    Text("c").padding(13) // token-drift:ignore font-size',
      "}",
    ]),
    "ios/App/Skipped.swift": `// token-drift:ignore-file\n${view("Skipped", ['Text("d").padding(13).foregroundColor(Color(hex: "#123456"))'])}`,
    "android/app/src/main/res/layout/screen.xml": `<!-- token-drift:ignore-file -->
<TextView xmlns:android="http://schemas.android.com/apk/res/android"
    android:padding="13dp"
    android:textColor="#123456" />
`,
  };
  assert.equal(
    check(files, ARGS).output,
    `warning  13 isn't on the spacing scale (nearest: 8 spacing/sm, 16 spacing/md)  spacing
         <root>/ios/App/Screen.swift:9

warning  The system font isn't one of the token fonts (Inter)  font-family
         <root>/ios/App/Screen.swift:6

2 warnings in 3 files, compared with 12 tokens from 3 files.`,
  );
});

test("records a baseline, then reports only new problems", () => {
  withFiles(APP, (root) => {
    const args = [`${root}/ios`, `${root}/android`, "--tokens", `${root}/design`];
    const baseline = join(root, "baseline.json");
    assert.deepEqual(run([...args, "--write-baseline", baseline]), { code: 0, output: `Recorded 7 problems in ${baseline}.`, errors: "" });
    const recorded = JSON.parse(readFileSync(baseline, "utf8")).findings;
    assert.equal(recorded.length, 7);
    assert.ok(recorded.includes(`token-value|${root}/ios/App/Palette.swift|Palette.textPrimary is #2C2C2E, but the token text/primary is #1C1C1E`));
    const clean = "No problems in 3 files, compared with 12 tokens from 3 files.";
    assert.deepEqual(run([...args, "--baseline", baseline]), { code: 0, output: clean, errors: "" });

    const card = join(root, "ios/App/CardView.swift");
    writeFileSync(card, `\n\n${readFileSync(card, "utf8")}`);
    assert.equal(run([...args, "--baseline", baseline]).output, clean);

    writeFileSync(card, readFileSync(card, "utf8").replace(".padding(13)", ".padding(13)\n            .padding(13)"));
    writeFileSync(join(root, "ios/App/Extra.swift"), view("Extra", ['Text("x").padding(13)']));
    assert.deepEqual(run([...args, "--baseline", baseline]), {
      code: 0,
      output: `warning  13 isn't on the spacing scale (nearest: 8 spacing/sm, 16 spacing/md)  spacing
         ${root}/ios/App/CardView.swift:9
         ${root}/ios/App/Extra.swift:5

2 warnings in 4 files, compared with 12 tokens from 3 files.`,
      errors: "",
    });
  });
});

test("without token files, compares iOS with Android and the code with the tokens it defines", () => {
  const files = {
    "ios/App/Palette.swift": `import SwiftUI

enum Palette {
    static let textPrimary = Color(hex: "#1C1C1E")
    static let accent = Color(hex: "#FF9500")
}

enum Spacing {
    static let sm: CGFloat = 8
    static let md: CGFloat = 16
    static let lg: CGFloat = 24
}
`,
    "ios/App/Screen.swift": view("Screen", ['Text("a")', '    .foregroundColor(Color(hex: "#1C1C1F"))', '    .background(Color(hex: "#1E1E22"))', "    .padding(12)"]),
    "android/app/src/main/res/values/colors.xml": `<resources>
    <color name="text_primary">#1C1C1E</color>
    <color name="accent">#FF9F0A</color>
</resources>
`,
  };
  assert.deepEqual(check(files, ["<root>/ios", "<root>/android"]), {
    code: 0,
    output: `warning  @color/accent is #FF9F0A on Android, but Palette.accent is #FF9500 on iOS (Palette.swift:5)  platform-value
         <root>/android/app/src/main/res/values/colors.xml:3

warning  #1E1E22 is close to the token Palette.textPrimary #1C1C1E (difference 1.6)  near-color
         <root>/ios/App/Screen.swift:7

warning  12 isn't on the spacing scale (nearest: 8 Spacing.sm, 16 Spacing.md)  spacing
         <root>/ios/App/Screen.swift:8

note     #1C1C1F is the token Palette.textPrimary  hardcoded-color
         <root>/ios/App/Screen.swift:6

3 warnings and 1 note in 3 files, compared with the tokens the code defines (no design token file found).`,
    errors: "",
  });
});

test("explains wrong options, folders, token files and config files", () => {
  const files = {
    ...APP,
    "empty.json": {},
    "broken.json": "{",
    "unknown.json": { colours: [] },
    "severity.json": { checks: { spacing: "loud" } },
    "check.json": { checks: { colour: "off" } },
    "allow.json": { allow: { colors: ["blue-ish"] } },
    "baseline.json": { findings: 3 },
  };
  const cases = [
    [["--format", "xml"], "token-drift: --format must be text, json, github, markdown or sarif"],
    [["--fail-on", "sometimes"], "token-drift: --fail-on must be error, warning or never"],
    [["--only", "colour"], "token-drift: unknown check 'colour' (run with --list-checks)"],
    [["<root>/missing"], "token-drift: '<root>/missing' is not a folder"],
    [["--tokens", "<root>/missing.json", "<root>"], "token-drift: '<root>/missing.json' doesn't exist"],
    [["--tokens", "<root>/empty.json", "<root>"], "token-drift: no colour, size or font tokens in <root>/empty.json"],
    [["--config", "<root>/missing.json", "<root>"], "token-drift: '<root>/missing.json' doesn't exist"],
    [["--config", "<root>/unknown.json", "<root>"], "token-drift: <root>/unknown.json: unknown option 'colours' (use tokens, exclude, nearColor, allow, names, checks)"],
    [["--config", "<root>/severity.json", "<root>"], "token-drift: <root>/severity.json: check 'spacing' must be error, warning, note or off"],
    [["--config", "<root>/check.json", "<root>"], "token-drift: <root>/check.json: unknown check 'colour' (run with --list-checks)"],
    [["--config", "<root>/allow.json", "<root>"], "token-drift: <root>/allow.json: 'blue-ish' in 'allow.colors' isn't a colour"],
    [["--baseline", "<root>/missing.json", "<root>"], "token-drift: '<root>/missing.json' doesn't exist"],
    [["--baseline", "<root>/baseline.json", "<root>"], "token-drift: <root>/baseline.json: not a baseline file"],
  ];
  for (const [args, message] of cases) assert.deepEqual(check(files, args), { code: 2, output: "", errors: message }, args.join(" "));
  const broken = check(files, ["--config", "<root>/broken.json", "<root>"]);
  assert.equal(broken.code, 2);
  assert.match(broken.errors, /^token-drift: <root>\/broken\.json: .*JSON/);
  const unknown = check(files, ["--nope"]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.errors, /^token-drift: Unknown option '--nope'/);
});

test("lists the checks and shows the version and the help", () => {
  const listed = run(["--list-checks"]);
  assert.equal(listed.code, 0);
  assert.deepEqual(
    listed.output.split("\n").map((line) => line.split(/\s+/).slice(0, 2)),
    Object.entries(CHECKS).map(([check, [severity]]) => [check, severity]),
  );
  assert.deepEqual(run(["--version"]), { code: 0, output: version, errors: "" });
  assert.match(run(["--help"]).output, /^Usage: token-drift \[options\] \[folders\.\.\.\]\n/);
  assert.equal(run(["-h"]).code, 0);
});

test("runs as a command and sets the exit code", () => {
  const bin = file("bin/token-drift.js");
  assert.equal(execFileSync(process.execPath, [bin, "--version"], { encoding: "utf8" }), `${version}\n`);
  const failed = spawnSync(process.execPath, [bin, "ios", "android", "--tokens", "design/tokens", "--format", "json"], { cwd: demo, encoding: "utf8" });
  assert.equal(failed.status, 1);
  assert.equal(JSON.parse(failed.stdout).findings[0].path, "android/app/src/main/res/values/colors.xml");
  const wrong = spawnSync(process.execPath, [bin, "--format", "xml"], { encoding: "utf8" });
  assert.deepEqual([wrong.status, wrong.stdout, wrong.stderr], [2, "", "token-drift: --format must be text, json, github, markdown or sarif\n"]);
});
