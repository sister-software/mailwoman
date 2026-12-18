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

# @mailwoman/normalize

Deterministische Textnormalisierung für Postadressen. Bereinigt Unicode-Formen, Zeichensetzung, CJK-Zeichen, Abstände nach Kommas und Leerraum, während eine exakte `offsetMap` zurück zur ursprünglichen Zeichenkette erhalten bleibt.

## Installation

```sh
npm install @mailwoman/normalize
```

## Schnellstart

```ts
import { normalize } from "@mailwoman/normalize"

const result = normalize("123  Main   St.,Mountain View")
console.log(result.normalized) // "123 Main St., Mountain View"
console.log(result.offsetMap[4]) // 5 (character index in raw input)
```

Jede Transformation aktualisiert `offsetMap`, sodass nachgelagerte Tokenizer und Parser stets Bereiche im ursprünglichen Eingabetext des Aufrufers melden.

## Transformationen

`normalize(raw, opts?)` kombiniert reine, deterministische Durchläufe in fester Reihenfolge:

| Durchlauf                                     | Standard | Beschreibung                                                                                  |
| --------------------------------------------- | -------- | --------------------------------------------------------------------------------------------- |
| Unicode NFC (`applyNFC`)                      | Aktiv    | Kanonische Unicode-Zusammensetzung (`skipNFC: true` deaktiviert diesen Schritt)               |
| CJK-Normalisierung (`applyCjkNormalization`)  | Aktiv    | Wandelt Vollbreiten-ASCII und ideografische Leerzeichen um und behandelt das japanische `〒`  |
| Zeichensetzung (`applyPunctuation`)           | Aktiv    | Normalisiert typografische Anführungszeichen und Gedankenstriche, behält Apostrophe bei       |
| Kommaabstand                                  | Aktiv    | Fügt nach einem direkt an Text anschließenden Komma ein Leerzeichen ein                       |
| Leerraum (`collapseWhitespace`)               | Aktiv    | Fasst mehrfache Leerzeichen, Tabulatoren und geschützte Leerzeichen zusammen und trimmt Enden |
| Abkürzungserweiterung (`expandAbbreviations`) | Optional | Erweitert gängige Straßen- und Richtungsabkürzungen bei `expandAbbreviations: true`           |
| Kleinschreibung                               | Optional | Wendet gebietsschemaabhängige Kleinschreibung bei `caseFold: true` an                         |

Sie können auch einzelne Transformationen (`applyNFC`, `applyCjkNormalization`, `applyPunctuation`, `collapseWhitespace`, `expandAbbreviations`) sowie Offset-Hilfsfunktionen (`composeMaps`, `identityMap`) direkt aus `@mailwoman/normalize` importieren.

## Verwandte Pakete

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — strukturelle Abfrageform und Postleitzahlenanalyse
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — mehrstufiger Laufzeit-Pipeline-Koordinator
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
