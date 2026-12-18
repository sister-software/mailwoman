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

# @mailwoman/variant-aliases

Ordnet regionale Umgangssprache und lokale Markennamen anhand des Gebietsschemas (Locale) des Aufrufers kanonischen Einrichtungskategorien und Anzeigenamen von Marken zu. Macht in Australien aus `servo` `fuel`, in Japan aus `マクド` `McDonald's` und in Québec aus `PFK` `KFC` — ganz ohne externe Abhängigkeiten zur Nachschlagezeit.

## Installation

```sh
npm install @mailwoman/variant-aliases
```

## Schnellstart

```ts
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

const matches = lookupVariantAliases("servo", "en-AU")

for (const { alias, confidence } of matches) {
	const value = alias.kind === "amenity" ? alias.category : alias.brand
	console.log(value, confidence) // fuel 1
}
```

Ein Einrichtungs-Alias löst auf eine Kategorie wie `fuel` auf. Ein Marken-Alias löst auf einen Anzeigenamen wie `McDonald's` auf.

## Locale-Abgleich

`lookupVariantAliases` entfernt umgebende Leerzeichen, wandelt die Eingabe in Kleinbuchstaben um und gleicht die gesamte Zeichenfolge mit der gebündelten Aliastabelle ab. Es werden niemals Teilzeichenketten aus längeren Anfragen extrahiert oder fehlertolerante (Fuzzy-)Abgleiche angewendet.

| Locale-Beziehung          | Konfidenz    |
| ------------------------- | ------------ |
| Exaktes Locale-Tag        | `1`          |
| Gemeinsames Sprach-Subtag | `0.5`        |
| Unterschiedliche Sprache  | Kein Treffer |

Der Locale-Vergleich unterscheidet Groß- und Kleinschreibung; übergeben Sie daher einheitlich geschriebene BCP-47-Tags wie `en-AU` oder `fr-CA`. Beispielsweise findet `servo` bei einer Abfrage mit `en-US` dennoch den Eintrag für `en-AU` über den Sprach-Fallback mit einer Konfidenz von `0.5`.

## API

- `lookupVariantAliases(text, locale)` gibt passende Aliase absteigend sortiert von der höchsten zur niedrigsten Konfidenz zurück.
- `resolveLocaleScope(locales, locale)` wertet den Locale-Geltungsbereich direkt aus. Eine Locale-Liste mit Wert `null` ist uneingeschränkt, während ein eingeschränkter Eintrag ohne erkanntes Locale `null` zurückgibt.
- `getAllAliases()` gibt alle gebündelten, schreibgeschützten Aliasdatensätze zurück.
- `VARIANT_ALIAS_VERSION` identifiziert die Version der gebündelten Tabelle.

Für eine vollständige Kategorie- und Markentaxonomie-Suche siehe [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## Lizenz

Doppellizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Verpflichtungen zur Quellcode-Weitergabe — siehe [mailwoman.post/license](https://mailwoman.post/license).
