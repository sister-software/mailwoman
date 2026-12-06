---
summary: Japanese addresses run largest-to-smallest in Japanese script, organize locations by prefecture, municipality, district, and numbered block rather than street names, and reverse order when romanized in Latin script.
sample:
  postcode: "100-0013"
  region: "東京都"
  locality: "千代田区"
  dependent_locality: "霞が関"
  house_number: "1丁目3-2"
relatedResearch:
  - title: "Why Japanese addresses break Western parsers"
    to: "/research/2026/05/28/japanese-address-hierarchy"
---

## Local addressing customs

Japan uses an area-and-block addressing system rather than street names. In Japanese script, an address starts with the seven-digit postcode preceded by the `〒` postal mark, followed by the prefecture (`都道府県`), city or special ward (`市区町村`), town or district (`町名`), city block (`丁目` and `番`), and building number (`号`).

Within the 23 special wards of Tokyo and designated cities, wards act as sub-municipal administrative tiers between the city and the district. Kyoto also preserves grid-intersection conventions (`上る`, `下る`, `東入`, `西入`) relative to intersecting thoroughfares.

## Language and formatting quirks

Script changes component order. Japanese script prints largest-unit-first without commas, whereas international Latin-script addresses reverse the hierarchy into smallest-unit-first order (`1-3-2 Kasumigaseki, Chiyoda-ku, Tokyo 100-0013`).

Writers mix kanji numerals (`一丁目`), full-width Arabic digits (`１−３−２`), and hyphenated shorthand (`1-3-2`) for chome, ban, and go numbers. The `〒` prefix marks the postcode unambiguously even when a venue name leads the line.

## Open geographic data

Japanese administrative hierarchies and block boundaries come from national open registers and Who's On First records. Mailwoman guarantees postcode-depth support for `ja-Jpan` input in Japan and renders separate local and Latin layout templates from its codex.
