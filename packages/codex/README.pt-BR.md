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

# @mailwoman/codex

Formatador de endereços postais por país, validador de layout, construtor de chaves canônicas e biblioteca de referência postal. Cobre 197 países sem chamadas de rede ou bancos de dados e roda em Node, navegadores e edge workers.

## Instalação

```sh
npm install @mailwoman/codex
```

## Início rápido

```ts
import { formatAddress, formatAddressRow } from "@mailwoman/codex/address/format"

formatAddress(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// "1600 Pennsylvania Ave NW\nWashington, DC 20500"

formatAddress({ street: "Willy-Brandt-Straße", house_number: "1", locality: "Berlin", postcode: "10557" }, "DE", {
	singleLine: true,
})
// "Willy-Brandt-Straße 1, 10557 Berlin"

formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", { singleLine: true })
// { raw: "75008 Paris", components: { postcode: "75008", locality: "Paris" }, unplaced: ["region"], script: "latin" }
```

## Formatar, validar e corresponder

- **`formatAddress(components, country, options?)`** (`@mailwoman/codex/address/format`) renderiza linhas de envelope por padrão ou une as linhas segundo a convenção de linha única de cada país quando `singleLine: true` é definido. Componentes ausentes nunca deixam separadores sobrando, e um país desconhecido retorna `""`.
- **`formatAddressRow(components, country, options?)`** (`@mailwoman/codex/address/format`) retorna a string formatada juntamente com os componentes posicionados, quaisquer tags `unplaced` omitidas pelo layout daquele país e a ordem de escrita escolhida.
- **`validateRequiredComponents(components, country, options?)`** (`@mailwoman/codex/address/validate`) verifica se um mapa de componentes atende a todos os campos obrigatórios do layout postal registrado de um país.
- **`canonicalKey(components, options?)`** (`@mailwoman/codex/address/key`) gera uma chave de correspondência determinística, em minúsculas e sem diacríticos para vinculação de registros.
- **`renderAddress(layout, components)`** (`@mailwoman/codex/address/render`) retorna trechos `AddressPiece[]` marcados para destacadores ou renderizadores de interface personalizados.

```ts
import { canonicalKey } from "@mailwoman/codex/address/key"
import { validateRequiredComponents } from "@mailwoman/codex/address/validate"

validateRequiredComponents(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// { status: "valid", country: "US", missing: [], ... }

canonicalKey({
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
})
// "123|main|st|portland|or|97201"
```

## Tabelas de referência por país

A exportação raiz expõe tabelas postais normativas e tipos marcados para os principais sistemas de endereçamento (`us`, `fr`, `gb`, `de`, `ca`, `au`, `jp`, `nz`):

```ts
import { fr, us } from "@mailwoman/codex"

us.matchTrailingSuffix("Amphitheatre Pkwy")
// { canonical: "PARKWAY", matched: "Pkwy" }

fr.departementOfCodePostal("75008")
// "75"
```

| Namespace | Conteúdo                                                                                                                      |
| --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `us`      | Sufixos de logradouro USPS Pub 28, direcionais, designadores de unidade, endereços militares, tipos de ZIP, códigos de estado |
| `fr`      | Auxiliares de código postal da La Poste, regras CEDEX, tabelas de département e région, tipos de logradouro                   |
| `gb`      | Auxiliares de código postal da Royal Mail, nações constituintes, convenções de cidades postais                                |
| `de`      | Auxiliares de Postleitzahl da Deutsche Post, códigos de Bundesland, sufixos de logradouro                                     |
| `ca`      | Auxiliares de código postal do Canada Post, códigos de província, verificações de FSA urbanas e rurais                        |
| `au`      | Auxiliares de código postal do Australia Post e abreviações de estado                                                         |
| `jp`      | Tabelas de prefeituras japonesas e auxiliares de endereço                                                                     |
| `nz`      | Auxiliares de código postal e região da Nova Zelândia                                                                         |

Os esqueletos de linhas de endereço derivam do [libaddressinput](https://github.com/google/libaddressinput) do Google (Apache-2.0) e dos modelos UPU S42.

## Relacionados

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — analisar endereços em texto livre em componentes estruturados
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — validação de sintaxe de códigos postais, detecção de trechos e níveis de granularidade
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — resolver árvores analisadas contra um dicionário geográfico
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
