---
license: cc-by-4.0
language:
  - en
  - fr
  - de
  - ja
  - ko
  - zh
task_categories:
  - token-classification
  - text-classification
tags:
  - gazetteer
  - address-parsing
  - whosonfirst
  - wof
  - mailwoman
  - multi-script
pretty_name: Mailwoman WOF Gazetteer
size_categories:
  - 1M<n<10M
---

<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Repertorio geografico WOF Mailwoman

Repertorio geografico multi-locale con gerarchie amministrative per l'analisi degli indirizzi, derivato da [Who's On First](https://whosonfirst.org/). Distribuisce un database SQLite unificato più sette binari FST (trasduttori a stati finiti) per locale, per ricerche rapide in-process.

- **Codice sorgente**: https://github.com/sister-software/mailwoman
- **Pipeline di build**: [Documento di progettazione WAL + Freeze](https://github.com/sister-software/mailwoman/blob/main/docs/articles/reviews/2026-05-28-sqlite-wal-strategy.md)
- **Licenza**: CC-BY-4.0 (ereditata da WOF upstream)

## Contenuti

### `admin-global-priority.db` (1.09 GB)

Database SQLite unificato per 7 paesi prioritari. Lo schema rispecchia la distribuzione WOF ufficiale di geocode.earth per una compatibilità immediata.

| Tabella                               | Righe      |
| ------------------------------------- | ---------- |
| `spr` (record di singolo luogo)       | 1,288,749  |
| `names` (varianti multilingue)        | 10,233,886 |
| `concordances` (ID tra fonti diverse) | 2,156,440  |
| `place_population`                    | 220,469    |

Paesi: US (449K luoghi), CN (680K), FR (231K), DE (189K), GB (73K), JP (63K), KR (54K).

### `fst/fst-{locale}.bin` — repertori FST per locale

Repertori FST precompilati da utilizzare come prior di emissione di Viterbi nel classificatore neurale [mailwoman](https://huggingface.co/sister-software/mailwoman-en-us). Ogni FST è costruito dal database SQLite globale con varianti di nomi in tutte le lingue (CJK, cirillico, arabo e thailandese supportati).

| Locale | File            | Dimensione | Stati | Luoghi |
| ------ | --------------- | ---------- | ----- | ------ |
| en-US  | `fst-en-us.bin` | 20.9 MB    | 160K  | 449K   |
| en-GB  | `fst-en-gb.bin` | 3.7 MB     | 33K   | 73K    |
| fr-FR  | `fst-fr-fr.bin` | 10.2 MB    | 72K   | 231K   |
| ja-JP  | `fst-ja-jp.bin` | 13.0 MB    | 116K  | 63K    |
| ko-KR  | `fst-ko-kr.bin` | 7.1 MB     | 55K   | 54K    |
| zh-CN  | `fst-zh-cn.bin` | 92.5 MB    | 589K  | 680K   |
| de-DE  | `fst-de-de.bin` | 8.1 MB     | 70K   | 189K   |

Formato binario: V4 (conteggi u32 di archi/luoghi per stato). Decoder: `@mailwoman/resolver-wof-sqlite/fst-serialize`.

## Supporto multi-scrittura

La normalizzazione dei token utilizza sequenze di escape delle proprietà Unicode (`/[\p{P}\p{S}]/gu`) anziché pattern limitati all'ASCII. Le query CJK funzionano:

| Query  | Migliore corrispondenza        |
| ------ | ------------------------------ |
| 東京   | region Tokyo (importance 0.98) |
| 北京   | region Beijing (1.00)          |
| 서울   | region Seoul (0.95)            |
| 大阪   | region Osaka (0.94)            |
| パリ   | region Paris (0.79)            |
| москва | locality Moscow                |

## Provenienza della build

| Campo                  | Valore                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| Fonte                  | Repository amministrativi Who's On First (clonati via `gh repo list whosonfirst-data --limit 1000`) |
| Script di build        | `scripts/build-unified-wof.ts`                                                                      |
| Pipeline di build      | WAL → checkpoint → DELETE → ANALYZE → VACUUM INTO                                                   |
| File GeoJSON elaborati | 1,743,963 (geometrie alternative escluse)                                                           |
| Tempo di build         | 185s su una singola workstation                                                                     |

## Utilizzo (JavaScript)

```js
import { readFile } from "node:fs/promises"

import { deserializeFst } from "@mailwoman/resolver-wof-sqlite/fst-serialize"

const buf = await readFile("./fst-en-us.bin")
const matcher = deserializeFst(buf)
const result = matcher.query("new york")
// → { accepting: [{ placetype: "region", name: "New York", importance: 1.0 }, ...] }
```

## Utilizzo (SQLite diretto)

```sql
SELECT s.name, s.placetype, s.latitude, s.longitude
FROM spr s
JOIN names n ON n.id = s.id
WHERE n.language = 'jpn' AND n.name = '東京'
LIMIT 5;
```

## Aggiornamenti

Ricostruito periodicamente in base agli aggiornamenti di WOF upstream. Le versioni con tag registrano gli hash dei commit dei repository sorgente al momento della build.

## Licenza

CC-BY-4.0. In caso di ridistribuzione, attribuisci Who's On First e aggiungi un link a https://whosonfirst.org/.
