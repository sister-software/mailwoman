<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.md"><img src="https://mailwoman.post/img/badges/lang-en-active.svg" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/variant-aliases

Map regional slang and local brand names to canonical amenity categories and brand display names using the caller's locale. Turn `servo` into `fuel` in Australia, `マクド` into `McDonald's` in Japan, and `PFK` into `KFC` in Quebec with zero external dependencies at lookup time.

## Install

```sh
npm install @mailwoman/variant-aliases
```

## Quick start

```ts
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

const matches = lookupVariantAliases("servo", "en-AU")

for (const { alias, confidence } of matches) {
	const value = alias.kind === "amenity" ? alias.category : alias.brand
	console.log(value, confidence) // fuel 1
}
```

An amenity alias resolves to a category such as `fuel`. A brand alias resolves to a display name such as `McDonald's`.

## Locale matching

`lookupVariantAliases` trims surrounding whitespace, lowercases the input, and matches the entire phrase against the bundled alias table. It never extracts substrings from a longer query or applies fuzzy matching.

| Locale relationship    | Confidence |
| ---------------------- | ---------- |
| Exact locale tag       | `1`        |
| Shared language subtag | `0.5`      |
| Different language     | No match   |

Locale comparison is case-sensitive, so pass consistently cased BCP 47 tags such as `en-AU` or `fr-CA`. For example, `servo` queried under `en-US` still matches the `en-AU` entry through language fallback at confidence `0.5`.

## API

- `lookupVariantAliases(text, locale)` returns matching aliases ordered from highest to lowest confidence.
- `resolveLocaleScope(locales, locale)` evaluates locale scope matching directly. A `null` locale list is unrestricted, while a scoped entry with no detected locale returns `null`.
- `getAllAliases()` returns all bundled read-only alias records.
- `VARIANT_ALIAS_VERSION` identifies the bundled table version.

For full category and brand taxonomy lookup, see [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
