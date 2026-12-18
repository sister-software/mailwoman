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
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using backend = new WOFSQLitePlaceLookup({ databasePath: "/path/to/admin.db" })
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
