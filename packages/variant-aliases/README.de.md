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
