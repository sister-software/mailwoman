<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/variant-aliases/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
