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

# @mailwoman/ancestrie

Versiegeln Sie einen gerankten Token-Autocomplete-Trie und seine gesamte Eltern-Kind-Hierarchie in einer einzigen kompakten Binärdatei. Ein einziger Präfixdurchlauf liefert gerankte Fortsetzungen, Aliase, Nutzdaten und die vollständige Enthaltenseins-Abstammung in Node oder im Browser – ganz ohne Laufzeitabhängigkeiten und ohne Server.

## Installation

```sh
npm install @mailwoman/ancestrie
```

## Schnellstart

Erstellen und versiegeln Sie ein Binärartefakt überall – der Builder enthält keine Node-Importe:

```ts
import { Ancestrie, AncestrieBuilder, autocomplete } from "@mailwoman/ancestrie"

const normalizeToken = (t: string) => t.toLowerCase()
const builder = new AncestrieBuilder({ normalizeToken })

builder.add({ tokens: ["united", "states"], id: 100, parentIDs: [], rank: 0.99 })
builder.add({ tokens: ["new", "york"], id: 10, parentIDs: [100], rank: 0.95 })
builder.add({ tokens: ["new", "york"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })
builder.add({ tokens: ["nyc"], id: 11, parentIDs: [10], rank: 0.9, payload: { kind: "city" } })

const bytes = builder.seal({ metadata: { builtAt: new Date().toISOString() } })
const trie = Ancestrie.from(bytes)

const { suggestions } = autocomplete(trie, ["new", "yor"], { dedupe: true, normalizeToken })
// suggestions[0]: { id: 11, rank: 0.9, chain: [10, 100], payload: { kind: "city" }, … }
```

## Hierarchieabfragen

Beim Versiegeln weist `AncestrieBuilder` Pre-Order- und Post-Order-Intervallmarkierungen über den primären Elternknoten jedes Eintrags (`parentIDs[0]`) zu und bewahrt zugleich die vollständige `parentIDs`-Liste unverändert auf. Enthaltenseinsprüfungen laufen in O(1) und Nachkommen-Scans lesen einen zusammenhängenden Bereich:

```ts
trie.walk(["new", "york"]) // { stateID, accepted: true, depth: 2 }
trie.ancestorsOf(11) // [10, 100] (nearest parent first)
trie.contains(100, 11) // true
trie.descendantsOf(10) // [11]
```

## Highlights

- **Browser- und Edge-fähig** – direkt aus `fetch(...).then((r) => r.arrayBuffer())` über `DataView` ladbar.
- **Domänenunabhängig** – verwenden Sie eigene Tokens, IDs, JSON-Nutzdaten und eine eigene `normalizeToken`-Funktion.
- **Deterministische Builds** – `seal()` erzeugt unabhängig von der Einfügereihenfolge byte-identische `ANCT`-Binärdateien.
- **Ausgewogene Expansion** – `autocomplete()` verarbeitet vollständige Tokens und ein unvollständiges letztes Token in einem Durchgang und begrenzt die Expansion pro Zweig, sodass dichte Teilbäume niemals höher gerankte Geschwister verdrängen.

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Pflichten zur Quellcode-Offenlegung – siehe [mailwoman.post/license](https://mailwoman.post/license).
