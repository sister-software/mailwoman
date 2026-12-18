<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/entity-resolution

Deduplique e vincule conjuntos de dados despadronizados de contatos e organizações usando coordenadas resolvidas e identificadores estruturados. Ingira linhas tabulares, execute o pipeline completo de bloqueio, pontuação e agrupamento com um pontuador calibrado e exporte entidades canônicas para GeoJSON ou mapas interativos.

## Instalação

```sh
npm install @mailwoman/entity-resolution
```

## Início rápido

```ts
import { ingestRows, resolveEntities, toGeoJSON } from "@mailwoman/entity-resolution"

const records = await ingestRows(
	rows,
	{ organization: "Provider Name", address: ["Street Address", "City", "State", "ZIP"] },
	{ geocodeAddress }
)

const { entities, candidatePairs, droppedBlocks } = resolveEntities(records)
const featureCollection = toGeoJSON(entities)
```

Passe `geocodeAddress` para `ingestRows()` para que as coordenadas sejam anexadas antes da execução do bloqueio. `resolveEntities()` executa de forma síncrona e ignora entidades não geocodificadas ao exportar com `toGeoJSON()`.

## Padrões do pipeline

- **Bloqueio geo-first** — células de grade espacial expandidas para vizinhos combinadas com chaves canônicas de endereço, telefone e e-mail.
- **Pontuação calibrada** — já inclui ativado por padrão um modelo pré-treinado de árvores gradient-boosted (`DEDUP_GBT_MODEL`) no seu limiar logit recomendado (`DEDUP_GBT_META.recommendedThreshold`), junto com Fellegi-Sunter EM sem rótulos e ponderação por frequência de termos.
- **Clusters e exportação** — agrupamento por ligação simples ou ligação média, `reconcile()` entre conjuntos de dados, `toGeoJSON()` e HTML MapLibre autônomo via `toMapHTML()`.

## Uso via CLI

Execute a resolução de entidades pela CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman registry run --sources config.json --out entities.geojson
mailwoman registry run --sources source-a.json --reconcile source-b.json
```

Veja o [guia de correspondência de registros](https://mailwoman.post/guides/match-records), [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match), [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) e [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) para os blocos de construção de mais baixo nível.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
