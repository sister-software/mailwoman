<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/nuts-lookup

Resolva qualquer latitude e longitude da União Europeia para a sua hierarquia de regiões estatísticas Eurostat NUTS (níveis 1, 2 e 3) offline em milissegundos. Executa consultas de ponto-em-polígono em um banco de dados local `node:sqlite` e integra-se diretamente ao [`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations).

## Instalação

```sh
npm install @mailwoman/nuts-lookup
```

## Início rápido

Construa um banco de dados SQLite de consulta a partir de um arquivo GeoJSON NUTS do [Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco) e consulte pela CLI ou pelo Node:

```sh
npx @mailwoman/nuts-lookup build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
npx @mailwoman/nuts-lookup --db nuts.db -- 52.52 13.405
# {"nuts":{"level1":"DE3","level2":"DE30","level3":"DE300"}}
```

```ts
import { NUTSLookup, makeNUTSAnnotator } from "@mailwoman/nuts-lookup"

using lookup = new NUTSLookup({ databasePath: "nuts.db" })
lookup.explore(52.52, 13.405)
// { level1: "DE3", level2: "DE30", level3: "DE300" }

const annotator = makeNUTSAnnotator(lookup)
```

Como os códigos NUTS são aninhados por prefixo (`DE3` → `DE30` → `DE300`), `explore()` localiza o polígono continente mais específico e deriva os níveis superiores automaticamente. Coordenadas fora da cobertura NUTS da UE retornam `null`.

## Atribuição de dados

Construído a partir de arquivos de limites NUTS do Eurostat GISCO (© EuroGeographics para os limites administrativos). Este pacote não inclui dados de limites. Construa o banco de dados a partir do download GeoJSON do Eurostat.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
