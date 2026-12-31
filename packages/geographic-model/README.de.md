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

# @mailwoman/geographic-model

Modellieren Sie stabile geografische Konzepte, Handlungsaffordanzen und Zuordnungen zu externen Vokabularen mit nachprüfbarer Provenienz – kompiliert in deterministische O(1)-Nachschlageartefakte, die niemals Ranking-Gewichte in Ihre Semantik einschleusen.

## Installation

```sh
npm install @mailwoman/geographic-model
```

## Schnellstart

Laden Sie das mitgelieferte kompilierte Modell und fragen Sie Konzepte, Oberbegriffe und externe Zuordnungen direkt ab:

```ts
import { createGeographicModelIndex, toConceptID } from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

const model = await readCompiledGeographicModel()
const index = createGeographicModelIndex(model)

const pharmacy = toConceptID("pharmacy")
index.concept(pharmacy) // ConceptRecord
index.ancestorsOf(pharmacy) // ["establishment", "healthcare_facility", "place"]
index.derivedFactsAbout(pharmacy) // inherited and derived facts with full input provenance
```

## Schema und Compiler

Validieren und kompilieren Sie Ihre eigenen Dokumente für geografische Modelle ohne Graphtraversierung zur Abfragezeit:

- `validateGeographicModelDocument(input)` und `parseGeographicModelDocument(input)` prüfen Struktur, tabellenübergreifende Referenzen, `isA`-Zyklen und inverse Reziprozität und melden jedes Problem mit JSONPath-Positionen.
- `compileGeographicModel(input)` materialisiert transitive `isA`-Vererbungshüllen und zeichnet jede Eingabe auf, die zu einem abgeleiteten Fakt geführt hat.
- `serializeCompiledModel(model)` gibt kanonisches, byte-identisches JSON aus, dessen Schlüssel nach Codepunkten sortiert sind.
- `loadGeographicModelDirectory(root)` aus `@mailwoman/geographic-model/load` führt ein Verzeichnis von JSON-Quelldateien zu einem validierten Dokument zusammen.

Manuell gepflegte Konzepte, Quellbeobachtungen und abgeleitete Fakten verwenden getrennte Branded-Bezeichnertypen und schließen numerische Bewertungsfelder aus, sodass Weltwissen klar von gelernten Ranking-Modellen getrennt bleibt.

## Lizenz

Dual lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Pflichten zur Veröffentlichung des Quellcodes auf – siehe [mailwoman.post/license](https://mailwoman.post/license).
