<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/locale-hint

Schnelle, wörterbuchfreie Locale-Erkennung für Adressabfragen. Leiten Sie ein gewichtetes `LocaleHint` aus der Schriftzusammensetzung, Postleitzahlenformaten und Vorgaben des Aufrufers ab, ohne Ortsnamen-Wörterbücher zu laden.

## Installation

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## Schnellstart

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## Funktionsweise der Rangfolge

`detectLocale(shape, opts?)` wird synchron ausgeführt und gibt ein `LocaleHint` zurück, das das ausgewählte `locale`, die `confidence`, gewichtete `alternatives`, erkannte `script`-Anteile und `source` enthält:

1. **Expliziter Hinweis des Aufrufers (`opts.hint`):** Hat immer Vorrang mit `source: "caller"` und Konfidenz `1`, während `alternatives` weiterhin aus der Struktur der Eingabe befüllt werden.
2. **Umgebungs-Locale (`opts.environmentLocale`):** Hat Vorrang mit `source: "environment"`, wenn kein expliziter Hinweis übergeben wird.
3. **Strukturelle Erkennung:** Bewertet nicht-lateinische Schriften (`scoreByScript`) und charakteristische Postleitzahlenformen (`scoreByPostcode`).
4. **System-Fallback (`opts.machinePreferences`):** Greift nur, wenn weder Schrift- noch Postleitzahlenmerkmale zutrafen.

## Exporte

- `detectLocale(shape, opts?)` — primärer synchroner Detektor, der `LocaleHint` zurückgibt
- `scoreByScript(shape)` — schriftbasierter Bewerter für Locale-Kandidaten
- `scoreByPostcode(shape)` — postleitzahlenformatbasierter Bewerter für Locale-Kandidaten
- `scoreFallback(shape)` — Standard-Fallback-Bewerter für Kandidaten

## Verwandt

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` erzeugt die `QueryShape`-Eingabe
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — klassifiziert die Abfrageart aus normalisierter Eingabe und `QueryShape`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — `LocaleHint`-Typ und Pipeline-Koordinator
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Offenlegung des Quellcodes — siehe [mailwoman.post/license](https://mailwoman.post/license).
