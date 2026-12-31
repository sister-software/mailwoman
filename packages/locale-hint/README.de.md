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
