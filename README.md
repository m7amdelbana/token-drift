# token-drift

[![CI](https://github.com/m7amdelbana/token-drift/actions/workflows/ci.yml/badge.svg)](https://github.com/m7amdelbana/token-drift/actions/workflows/ci.yml)
![Node 18.3+](https://img.shields.io/badge/node-18.3%2B-blue)
[![MIT license](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Find the colours, spacing, corner radius and fonts in your iOS and Android code that don't match your Figma design tokens.**

![Terminal output listing token mismatches found in the demo app](docs/demo.svg)

- **Both platforms in one run:** Swift, SwiftUI, UIKit, asset catalogs, storyboards and XIBs, Kotlin, Java, Jetpack Compose and Android resources
- **Tokens by name:** `Palette.textPrimary` and `@color/text_primary` are compared with `text/primary` in Figma, in light and dark mode
- **Hardcoded values:** colours that are almost a token, sizes that aren't on your spacing scale, fonts outside your type ramp
- **No Figma export yet?** It compares iOS with Android, and the code with the tokens it defines itself
- **Nothing to set up:** no dependencies and no build, only Node 18.3 or later. It reads your files and never changes them

[Quick start](#quick-start) · [Figma export](#get-your-tokens-out-of-figma) · [Checks](#checks) · [Name matching](#how-names-are-matched) · [Pull requests](#check-pull-requests) · [Configuration](#configuration) · [Limits](#limits)

## Quick start

Run it without installing anything. Give the app folders and the folder with your token files:

```sh
npx github:m7amdelbana/token-drift ios android --tokens design/tokens
```

Leave out `--tokens` and it looks for files named like `*.tokens.json` or `tokens.json` inside the app folders. With none, it still compares iOS with Android, and checks each platform's hardcoded values against the colours and scales its own code defines. A scale there comes from step names such as `Spacing.md` or `spacing_lg`, with at least three values.

Want to see it work first? Clone this repo and run `node bin/token-drift.js examples/demo/ios examples/demo/android --tokens examples/demo/design/tokens`.

## Get your tokens out of Figma

1. Open the file with your variables and open the variables table.
2. Right-click a collection and choose **Export modes**, or right-click one mode and choose **Export mode**. Figma saves a `.tokens.json` file for each mode, such as `Light.tokens.json` and `Dark.tokens.json`.
3. Commit the files to a folder such as `design/tokens`, and export again when the design changes.

Figma's own export needs a Professional, Education, Organization, Government or Enterprise plan. These work too:

- **Tokens Studio for Figma:** its JSON, as one file with `$themes` or as one file for each set
- **Figma's REST API:** the response of `GET /v1/files/:key/variables/local`, saved as a file (Enterprise plan)
- **Other exports in the W3C format:** files from plugins or Style Dictionary, with `$value` or `value`
- **A plain JSON object** of names and values, such as `{ "primary": "#0A84FF" }`

A mode named Light or Dark, or a file name with light or dark in it, sets the colour scheme. A mode or file name with iOS or Android in it applies to that platform only. References like `{color.blue.500}` are followed across files.

## Checks

| Check | Default | Finds |
| --- | --- | --- |
| `token-value` | error | A token in code has a different value from the design token |
| `platform-value` | warning | iOS and Android give the same token different values |
| `near-color` | warning | A colour is close to a token colour but not the same |
| `unknown-color` | warning | A colour matches no token |
| `hardcoded-color` | note | A hardcoded colour repeats a token's value |
| `spacing` | warning | A spacing value isn't on the token scale |
| `corner-radius` | warning | A corner radius isn't on the token scale |
| `font-size` | warning | A font size isn't in the token type scale |
| `font-family` | warning | A font isn't one of the token fonts |
| `missing-token` | note | A design token isn't defined in code |

Colours are compared after converting Display P3, OKLCH and other spaces to sRGB, and colours one step apart in a channel count as the same, since that's rounding. `near-color` uses the CIEDE2000 colour difference: below 1 you can't see it, and the default limit is 3. A size check needs at least two values of its kind in the tokens. Values of 1 or less, and corner radii of 100 or more (pills), are never reported. `missing-token` only speaks up when the code already has at least half of the tokens of that kind, so primitives that your code never copies stay quiet.

### What it reads

| | Tokens your code defines | Hardcoded values |
| --- | --- | --- |
| iOS | `static let` and enum constants with `Color`, `UIColor` or `CGFloat` values, colour sets in asset catalogs, references to both | SwiftUI modifiers, UIKit properties, Auto Layout and SnapKit constants, storyboards and XIBs |
| Android | `colors.xml` and `dimens.xml` with `values-night`, Kotlin and Java constants, Compose theme objects | Layouts, drawables and styles, Compose `dp` and `sp` values |

Hex strings, `#colorLiteral`, `UIColor(red:green:blue:alpha:)`, `Color(0xFF0A84FF)`, `UIColor { $0.userInterfaceStyle == .dark ? … }` and other common forms are understood. Tests, previews, samples, `Pods`, build output and vector drawables are skipped.

## How names are matched

- **Same words:** `textPrimary`, `text_primary` and `Text/Primary` all match `text/primary`. So does `primaryText`.
- **Container words don't count:** `AppColors.textPrimary`, `Theme.Colors.textPrimary` and `<color name="text_primary">` match `color/text/primary`. A prefix that no token uses, such as your app's name, is dropped too.
- **Figma's code syntax wins:** set it in Figma for each variable, and the iOS or Android name is matched exactly.
- **A unique ending:** `gray100` matches `neutral/gray/100` when no other token ends that way.
- **Old names are left alone:** names with old, legacy or deprecated in them aren't compared by name.

When the code and Figma name things differently, map them in the [configuration](#configuration).

## Check pull requests

Add `.github/workflows/design-tokens.yml`:

```yaml
name: Design tokens
on: pull_request
permissions:
  contents: read
jobs:
  token-drift:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: m7amdelbana/token-drift@main
        with:
          paths: |
            ios
            android
          tokens: design/tokens
```

Each problem appears once as an annotation on its first place, with the other places listed, and the job summary lists the problems in a table.

| Input | Meaning |
| --- | --- |
| `paths` | App folders to check, one per line. The default is the whole repo |
| `tokens` | Token files or folders, one per line. The default is the token files found in the folders |
| `only` | Run only these checks, separated by commas |
| `fail-on` | `error` (default), `warning` or `never` |
| `config` | Use this config file |
| `baseline` | Hide the problems recorded in this file |

On another CI system, run the command directly. It exits with `0` when nothing fails, `1` when something does and `2` when an option is wrong.

### Add it to an existing app

An app that has drifted for years can show hundreds of problems. Record them once, and only new ones are reported:

```sh
npx github:m7amdelbana/token-drift ios android --tokens design/tokens --write-baseline .token-drift-baseline.json
npx github:m7amdelbana/token-drift ios android --tokens design/tokens --baseline .token-drift-baseline.json
```

A problem stays hidden while its message and file stay the same, even when lines move.

## Configuration

Everything works without a config. To change something, add `.token-drift.json` to the first app folder:

```json
{
  "tokens": ["../design/tokens"],
  "exclude": ["Generated", "*.generated.swift", "App/Legacy"],
  "nearColor": 2,
  "allow": {
    "colors": ["#000000", "#FFFFFF"],
    "spacing": [2],
    "radius": [],
    "fontSizes": [],
    "fonts": ["Font Awesome 6 Free"]
  },
  "names": {
    "Palette.brandBlue": "color/brand/primary",
    "accent_color": "color/brand/primary"
  },
  "checks": {
    "hardcoded-color": "off",
    "near-color": "error"
  }
}
```

| Option | Meaning |
| --- | --- |
| `tokens` | Token files or folders, from the config file's folder |
| `exclude` | Files and folders to skip. A name matches at any depth; a path starts from the app folder |
| `nearColor` | The largest CIEDE2000 difference for `near-color`. The default is 3 |
| `allow` | Colours, sizes and fonts that are never reported |
| `names` | Code names and the tokens they stand for, when the words differ |
| `checks` | Set any check to `error`, `warning`, `note` or `off` |

### Skip one place

```swift
.padding(13) // token-drift:ignore spacing
```

| Comment | Skips |
| --- | --- |
| `token-drift:ignore` | Its own line |
| `token-drift:ignore-next-line` | The line after it |
| `token-drift:ignore-file` | The whole file |

Add one or more check names, separated by commas, or leave them out to skip every check. In XML, put it in a comment: `<!-- token-drift:ignore-file -->`.

## Command options

| Option | Meaning |
| --- | --- |
| `--tokens` | A design token file or folder. Repeat it for more |
| `--format` | `text` (default), `json`, `github`, `markdown` or `sarif` |
| `--only` | Run only these checks, separated by commas |
| `--fail-on` | `error` (default), `warning` or `never` |
| `--all` | List every place, not only the first three of each problem |
| `--config` | Use this config file |
| `--baseline` | Hide the problems recorded in this file |
| `--write-baseline` | Record current problems and exit |
| `--list-checks` | Show every check |

## Limits

- It reads your code without running it, so values built at run time or passed through helpers it can't follow are missed.
- Font sizes and font families are compared. Line height, weight, letter spacing, shadows, gradients and opacity tokens aren't.
- One Figma pixel counts as one iOS point and one Android dp.
- Colours in storyboards saved as generic RGB are compared as sRGB, which is what the designer typed.
- Kotlin Multiplatform code counts as Android. Flutter, React Native and web code aren't read.
- It doesn't fix anything for you.

It points at the places to look at. Whether `13` should become `12` or `16` is still your designer's call.

## Similar tools

- [Buoy](https://github.com/ahoybuoy/buoy) and [Lyse](https://github.com/lyse-labs/lyse) find design system drift in web code, such as React, Vue and Tailwind.
- [tokensync](https://github.com/mauriciomsouza/tokensync) compares Figma variables with CSS and Tailwind tokens.
- [Lumo](https://github.com/OneXeor-Dev/lumo) gives AI coding assistants mobile design checks for SwiftUI and Compose.
- [mobile-rtl-lint](https://github.com/m7amdelbana/mobile-rtl-lint), [web-rtl-lint](https://github.com/m7amdelbana/web-rtl-lint), [applink-doctor](https://github.com/m7amdelbana/applink-doctor) and [store-deadline-check](https://github.com/m7amdelbana/store-deadline-check) are my other tools for app developers.

This project does one thing: it compares native mobile code with design tokens.

## Contributing

Found a wrong result, or a way of writing colours that it misses? [Open an issue](https://github.com/m7amdelbana/token-drift/issues) with the lines that caused it. For a code change, please add a test:

```sh
npm test
npm run screenshot # only if the demo output changed
```

## License

[MIT](LICENSE)
