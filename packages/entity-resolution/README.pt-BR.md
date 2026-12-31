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
