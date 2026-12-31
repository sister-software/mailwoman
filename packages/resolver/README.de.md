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

# @mailwoman/resolver

Lösen Sie geparste `AddressTree`-Spannen in reale Orte, Koordinaten und administrative Hierarchien auf. `@mailwoman/resolver` verantwortet das Ranking von Kandidaten, geografische Kohärenzprüfungen und die Spezifitätsreihenfolge, bleibt dabei jedoch unabhängig von einer bestimmten Datenbank oder einem bestimmten Transportweg.

## Installation

```sh
npm install @mailwoman/resolver
```

## Schnellstart

Kombinieren Sie `createWOFResolver` mit einem beliebigen `ResolverBackend`, etwa [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) in Node oder [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) im Browser:

```ts
import { createWOFResolver } from "@mailwoman/resolver"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFCandidateTableLookup({ databasePath: "/path/to/candidate.db" })
const resolver = createWOFResolver(backend)

const resolved = await resolver.resolveTree(tree)
```

`resolveTree` liefert einen neuen `AddressTree` zurück, in dem zugeordnete Knoten `lat`, `lon`, eine quellpräfixierte `placeID` (wie `wof:85940195`) sowie Resolver-Metadaten enthalten. Nicht zugeordnete Spannen bleiben unverändert.

## Backend-unabhängiges Design

`createWOFResolver` akzeptiert jedes Objekt, das `ResolverBackend` aus `@mailwoman/core/resolver` erfüllt. Verwenden Sie `RemoteResolver` aus `@mailwoman/resolver`, um die Baumauflösung per HTTP zu delegieren, wenn kein lokaler Gazetteer verfügbar ist.

Zwei Invarianten gelten über alle Backends hinweg:

- **Fehlende Koordinaten bleiben abwesend.** Nicht verortete Gazetteer-Einträge (`0, 0`) schreiben niemals `lat` oder `lon`, sodass `node.lat != null` stets eine reale Position anzeigt.
- **Unaufgelöste Spannen bleiben unaufgelöst.** Der Resolver erfindet niemals einen Schwerpunkt und verwirft keine geparste Spanne, deren Suche fehlschlägt.

## Kohärenz und Ranking

Eine unabhängige Auflösung pro Spanne erzeugt geografische Widersprüche bei gleichnamigen Orten. Der Resolver führt baumweite Durchläufe aus, um konsistente Ergebnisse sicherzustellen:

| Unterpfad                                        | Rolle                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------- |
| `@mailwoman/resolver/resolve`                    | Top-down-Baumdurchlauf von `createWOFResolver`                                  |
| `@mailwoman/resolver/admin/winner`               | `adminLadderForNodes` und `resolvedSpecificity` zur Auswahl des führenden Ortes |
| `@mailwoman/resolver/admin/containment`          | Partitionierung von Kandidaten nach administrativer Zugehörigkeit               |
| `@mailwoman/resolver/postcode/country-coherence` | Prüfung der Postleitzahl-Struktur auf Übereinstimmung mit dem abgeleiteten Land |
| `@mailwoman/resolver/postcode/shape-coherence`   | Ausschluss unplausibler Postleitzahl-Spannen anhand der Ländersyntax            |
| `@mailwoman/resolver/span-rescore`               | Nutzung aufgelöster Nachbarknoten als Evidenz für mehrdeutige Spannen           |
| `@mailwoman/resolver/street/evidence`            | Ranking von Ortschaften anhand von Treffern auf Straßenebene                    |
| `@mailwoman/resolver/plausibility`               | Erkennung aufgelöster Koordinaten außerhalb des erwarteten Landes               |
| `@mailwoman/resolver/remote-resolver`            | HTTP-Client `RemoteResolver`                                                    |

Die Spezifität von Postleitzahlen passt sich an das Postsystem des jeweiligen Landes an: feingranulare Postleitzahlen (wie britische Unit-Postcodes, niederländische PC6 und kanadische urbane LDUs) sowie feine deutsche Postleitzahlen rangieren vor Ortschaften, während gröbere Gebiets-Postleitzahlen darunter rangieren.

## Verwandte Pakete

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — SQLite-Who's-On-First-Backend für Node.js
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — Browser-Who's-On-First-Backend über WebAssembly und HTTP-Ranges
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — Typen `AddressTree` und `ResolverBackend`
- [Mailwoman-Dokumentation](https://mailwoman.post)

## Lizenz

Doppelt lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz befreit von den AGPL-Quellcode-Weitergabepflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
