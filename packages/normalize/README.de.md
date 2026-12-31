<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-active.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
