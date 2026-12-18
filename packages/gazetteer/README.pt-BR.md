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

# @mailwoman/gazetteer

Leia registros do Who's On First (WOF), compare a especificidade de tipos de lugar, percorra hierarquias administrativas com múltiplos ramos e construa as camadas geográficas que impulsionam o geocodificador do Mailwoman.

Para consultas de lugares em SQLite em tempo de execução, veja [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite). Para resolução de trechos de endereço, veja [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver).

## Instalação

```sh
npm install @mailwoman/gazetteer
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

### Comparar tipos de lugar

```ts
import {
	isAtLeastAsSpecific,
	isStrictlyFiner,
	placetypeSpecificity,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"

isStrictlyFiner("locality", "region") // true
isAtLeastAsSpecific("locality", "locality") // true
placetypeSpecificity("custom") // null
```

Níveis mais altos de especificidade indicam unidades geográficas mais granulares. Ambas as funções auxiliares de comparação retornam `null` quando qualquer um dos tipos de lugar não está classificado.

### Ler um registro WOF local

```ts
import { readWOFFeature, resolveWOFDataDir } from "@mailwoman/gazetteer/whosonfirst/extract-repo"

const dataDir = await resolveWOFDataDir("/data/wof-repos", "admin", "US")

if (dataDir === null) {
	throw new Error("The US administrative repository is missing")
}

const feature = await readWOFFeature(85977539, [dataDir])

if (feature !== null) {
	console.log(feature.properties["wof:name"], feature.properties["wof:placetype"])
}
```

`pluckPlacetypeSpec` e os tipos principais de registro (`WOFFeature`, `WOFProperties`, `ParsedWOFPlacetype`) são exportados tanto pela raiz do pacote quanto por `@mailwoman/gazetteer/whosonfirst/placetypes/admin`.

### Percorrer hierarquias com múltiplos ramos

```ts
import { agreedHierarchyAncestors, hierarchyAncestorsInAnyBranch } from "@mailwoman/gazetteer/whosonfirst/hierarchy"

const branches = [
	{ country_id: 1, region_id: 2, county_id: 3, locality_id: 5 },
	{ country_id: 1, region_id: 2, county_id: 4, locality_id: 5 },
]

agreedHierarchyAncestors(5, branches) // [2, 1]
hierarchyAncestorsInAnyBranch(5, branches) // Map { 1 => "country", 2 => "region", 3 => "county", 4 => "county" }
```

## Construir bancos de dados de gazetteer

Os pipelines de construção em `@mailwoman/gazetteer/tools/*` são expostos pela CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

| Comando                               | Finalidade                                                                                                              |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `mailwoman gazetteer inspect sync`    | Clonar ou atualizar os repositórios de dados Who's On First sob o diretório raiz configurado.                           |
| `mailwoman gazetteer build admin`     | Ingerir dados administrativos do WOF, Overture e GeoNames, enriquecer, indexar e verificar.                             |
| `mailwoman gazetteer build candidate` | Construir o banco de dados de candidatos a partir das camadas administrativas e suplementares.                          |
| `mailwoman gazetteer build fts`       | Construir índices de busca de texto completo em SQLite.                                                                 |
| `mailwoman gazetteer build fst`       | Construir índices compactos de nomes por autômato finito FST v7 (formatos completo e enxuto apenas para decodificador). |
| `mailwoman gazetteer verify`          | Verificar um banco de dados de gazetteer construído quanto ao manifesto e verificações estruturais.                     |

Defina `MAILWOMAN_DATA_ROOT` para escolher onde os bancos de dados construídos são armazenados.

## Atribuição de dados

Este pacote distribui apenas código. Os bancos de dados de gazetteer construídos combinam conjuntos de dados abertos de origem, incluindo Who's On First, GeoNames e Overture Maps, cada um com sua própria licença e requisitos de atribuição registrados no `layer_manifest` de cada banco de dados.

## Pacotes relacionados

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) resolve trechos de endereço analisados contra candidatos do gazetteer.
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) consulta bancos de dados SQLite de lugares no Node.js.
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) fornece o backend SQLite para navegador.
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) fornece dados de referência de países e convenções de endereçamento.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
