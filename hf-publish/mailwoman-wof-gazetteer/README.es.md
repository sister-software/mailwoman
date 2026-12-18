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
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Nomenclátor WOF de Mailwoman

Nomenclátor multirregional de jerarquías administrativas para el análisis de direcciones, derivado de [Who's On First](https://whosonfirst.org/). Incluye una base de datos SQLite unificada además de siete binarios FST (transductores de estados finitos) por configuración regional para búsquedas rápidas en proceso.

- **Código fuente**: https://github.com/sister-software/mailwoman
- **Canalización de compilación**: [Documento de diseño WAL + Freeze](https://github.com/sister-software/mailwoman/blob/main/docs/articles/reviews/2026-05-28-sqlite-wal-strategy.md)
- **Licencia**: CC-BY-4.0 (heredada de WOF aguas arriba)

## Contenido

### `admin-global-priority.db` (1.09 GB)

Base de datos SQLite unificada para 7 países prioritarios. El esquema refleja la distribución oficial WOF de geocode.earth para compatibilidad directa.

| Tabla                              | Filas      |
| ---------------------------------- | ---------- |
| `spr` (registros de lugar único)   | 1,288,749  |
| `names` (variantes multilingües)   | 10,233,886 |
| `concordances` (IDs entre fuentes) | 2,156,440  |
| `place_population`                 | 220,469    |

Países: US (449K lugares), CN (680K), FR (231K), DE (189K), GB (73K), JP (63K), KR (54K).

### `fst/fst-{locale}.bin` — nomenclátores FST por configuración regional

Nomenclátores FST precompilados para su uso como probabilidades a priori de emisión de Viterbi en el clasificador neuronal [mailwoman](https://huggingface.co/sister-software/mailwoman-en-us). Cada FST se construye a partir de la base SQLite global con variantes de nombres en todos los idiomas (compatible con CJK, cirílico, árabe y tailandés).

| Región | Archivo         | Tamaño  | Estados | Lugares |
| ------ | --------------- | ------- | ------- | ------- |
| en-US  | `fst-en-us.bin` | 20.9 MB | 160K    | 449K    |
| en-GB  | `fst-en-gb.bin` | 3.7 MB  | 33K     | 73K     |
| fr-FR  | `fst-fr-fr.bin` | 10.2 MB | 72K     | 231K    |
| ja-JP  | `fst-ja-jp.bin` | 13.0 MB | 116K    | 63K     |
| ko-KR  | `fst-ko-kr.bin` | 7.1 MB  | 55K     | 54K     |
| zh-CN  | `fst-zh-cn.bin` | 92.5 MB | 589K    | 680K    |
| de-DE  | `fst-de-de.bin` | 8.1 MB  | 70K     | 189K    |

Formato binario: V4 (conteos u32 de aristas/lugares por estado). Decodificador: `@mailwoman/resolver-wof-sqlite/fst-serialize`.

## Compatibilidad con múltiples escrituras

La normalización de tokens utiliza escapes de propiedades Unicode (`/[\p{P}\p{S}]/gu`) en lugar de patrones limitados a ASCII. Las consultas CJK funcionan:

| Consulta | Mejor coincidencia             |
| -------- | ------------------------------ |
| 東京     | region Tokyo (importance 0.98) |
| 北京     | region Beijing (1.00)          |
| 서울     | region Seoul (0.95)            |
| 大阪     | region Osaka (0.94)            |
| パリ     | region Paris (0.79)            |
| москва   | locality Moscow                |

## Procedencia de la compilación

| Campo                       | Valor                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Fuente                      | Repositorios administrativos de Who's On First (clonados vía `gh repo list whosonfirst-data --limit 1000`) |
| Script de compilación       | `scripts/build-unified-wof.ts`                                                                             |
| Canalización de compilación | WAL → checkpoint → DELETE → ANALYZE → VACUUM INTO                                                          |
| Archivos GeoJSON procesados | 1,743,963 (geometrías alternativas excluidas)                                                              |
| Tiempo de compilación       | 185s en una sola estación de trabajo                                                                       |

## Uso (JavaScript)

```js
import { readFile } from "node:fs/promises"

import { deserializeFst } from "@mailwoman/resolver-wof-sqlite/fst-serialize"

const buf = await readFile("./fst-en-us.bin")
const matcher = deserializeFst(buf)
const result = matcher.query("new york")
// → { accepting: [{ placetype: "region", name: "New York", importance: 1.0 }, ...] }
```

## Uso (SQLite directo)

```sql
SELECT s.name, s.placetype, s.latitude, s.longitude
FROM spr s
JOIN names n ON n.id = s.id
WHERE n.language = 'jpn' AND n.name = '東京'
LIMIT 5;
```

## Actualizaciones

Se recompila periódicamente a medida que cambia WOF aguas arriba. Las versiones etiquetadas registran los hashes de confirmación de los repositorios fuente en el momento de la compilación.

## Licencia

CC-BY-4.0. Al redistribuir, atribuya a Who's On First y enlace a https://whosonfirst.org/.
