<p align="center">
  <a href="./README.md"><img src="docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>Analise, geocodifique e associe endereços — totalmente offline.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="versão no npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Testes" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licença" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="versão do Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>Demo ao vivo</strong></a> ·
  <a href="https://mailwoman.post/developers">Desenvolvedores</a> ·
  <a href="https://mailwoman.post/start">Primeiros passos</a> ·
  <a href="https://mailwoman.post/pricing">Preços</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="Sessão de terminal: npx mailwoman parse transforma um endereço em texto livre em componentes JSON estruturados" width="760">
</p>

O Mailwoman é uma plataforma offline de inteligência de endereços para análise multilíngue,
geocodificação e correspondência de registros. Transforma endereços internacionais não
estruturados em campos estruturados (número, unidade, logradouro, localidade, região,
código postal, país), resolve coordenadas até telhados e entradas de edifícios onde
cadastros nacionais ou privados oferecem esses dados e associa registros duplicados dentro
da sua própria infraestrutura — sem taxas por consulta e sem APIs de terceiros.

Um único pacote npm inclui o modelo global quantizado de ~22 MiB com cobertura de mais de
215 regiões nos alfabetos latino e CJK. Roda localmente em Node.js, contêineres isolados e
navegadores (por meio de um kernel Rust WebAssembly SIMD de ~122 KiB que carrega o modelo
de ~22 MiB), com geocodificação do planeta inteiro sobre camadas de dados SQLite locais em
menos de 1 GB de RAM — sem clusters de busca de 128 GB nem instalações de vários gigabytes
do libpostal.

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## Feito para a sua equipe

- **Gestores de logística e operações:** Reduza falhas de entrega antes de iniciar a
  roteirização. Extraia nomes comerciais, apartamentos e observações de entrega de linhas
  de remessa desorganizadas, sinalize caixas postais e resultados de baixa precisão antes
  do despacho, monte tabelas privadas de depósitos localmente e geocodifique manifestos
  diários sem cobrança por parada.
- **Executivos e líderes de segurança:** Substitua faturas imprevisíveis por consulta,
  cláusulas de exclusão de coordenadas em 30 dias e subprocessadores externos de dados por
  uma única licença fixa por empresa. Mantenha coordenadas enriquecidas permanentemente nos
  seus próprios data warehouses com zero tráfego externo de dados de clientes.
- **Provedores de serviços públicos:** Audite cadastros municipais e nacionais de endereços
  offline, publique feeds incrementais de alterações, disponibilize endpoints GIS padrão
  OGC API dentro de redes isoladas e documente automaticamente o licenciamento de cada
  conjunto de dados sem enviar registros de cidadãos para nuvens externas.
- **Desenvolvedores que trabalham com dados de endereços:** Entregue uma única stack leve
  (modelo de ~22 MiB e camadas de dados SQLite em menos de 1 GB de RAM) em Node.js,
  Cloudflare Workers ou navegadores, faça correspondência de registros duplicados
  localmente ou aponte clientes existentes de Nominatim, Photon e libpostal para servidores
  HTTP locais drop-in.

## Instalação

```sh npm2yarn
npm install mailwoman
```

Isso instala a CLI, o runtime neural e o modelo global de ~22 MiB com cobertura dos
alfabetos latino e CJK. Para resolução de coordenadas, adicione
`@mailwoman/resolver-wof-sqlite` e baixe camadas locais de dados geográficos com
`mailwoman data pull`.

> [!IMPORTANT]
> Requer Node.js `^24.24 || >=26.15.1`.

## CLI

```sh
# Analisar um endereço em componentes
mailwoman parse "350 5th Ave, New York, NY 10118"

# Outros formatos de saída
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # ou: xml, outline

# Resolver componentes para um lugar Who's On First + coordenada (requer um banco gazetteer)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Geocodificar (coordenada administrativa/de código postal)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

## Biblioteca

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

O [README do pacote `mailwoman`](./packages/mailwoman/README.pt-BR.md) descreve o uso da
biblioteca e da CLI do pacote. O guia de [primeiro parse](https://mailwoman.post/start)
mostra uma chamada executada do parser, e a
[referência da biblioteca](https://mailwoman.post/reference/library) lista as interfaces
publicadas.

## Servidores drop-in

Se você já opera uma stack de geocodificação, três servidores HTTP falam os formatos de
rede que seus clientes já utilizam hoje. Eles não precisam de PostgreSQL, Elasticsearch nem
de uma importação com `osm2pgsql`:

| Pacote                                         | Protocolo                                                      | Como iniciar                     |
| ---------------------------------------------- | -------------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`, `/reverse`, `/status`                   | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Preenchimento automático Photon — `/api`, `/reverse` (GeoJSON) | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`, `/expand` (sem necessidade de gazetteer) | `npx @mailwoman/libpostal serve` |

Aponte `Nominatim(domain="localhost:8080")` do geopy para o primeiro servidor e a
geocodificação direta e reversa continuará funcionando. A API retorna um bloco `annotations`
no estilo OpenCage com fuso horário IANA, UN/LOCODE, códigos NUTS da UE, formatos de
coordenadas, horários solares e moeda. [`@mailwoman/annotations`](./packages/annotations) compõe esse
bloco. Um endpoint hospedado compatível com Photon está disponível para avaliação:

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

Especificações OpenAPI 3.1 para os três servidores acompanham cada pacote e estão em
[mailwoman.post/openapi](https://mailwoman.post/openapi/photon.json).

## Comparação

Esta tabela compara o que cada sistema precisa para rodar. Ela não compara precisão. O
Mailwoman começou como um fork do Pelias Parser e oferece servidores drop-in compatíveis em
protocolo com os outros três.

|                                       | Mailwoman                                                  | libpostal                | Nominatim                      | Photon                          |
| ------------------------------------- | ---------------------------------------------------------- | ------------------------ | ------------------------------ | ------------------------------- |
| Tamanho e infraestrutura              | Modelo ~22 MiB + gazetteer SQLite                          | Pacote de dados multi-GB | PostgreSQL + importação planet | Índice Elasticsearch/OpenSearch |
| Roda no navegador                     | Sim (WASM)                                                 | Não                      | Não                            | Não                             |
| Parse → componentes rotulados         | Sim, com pontuações por nó (calibração isotônica opcional) | Sim                      | —                              | —                               |
| Geocodificação direta + reversa       | Sim (gazetteer Who's On First)                             | Não (apenas parse)       | Sim                            | Sim                             |
| Preenchimento automático / type-ahead | Sim (API compatível com Photon)                            | Não                      | Não                            | Sim                             |
| Anotações (fuso, moeda, …)            | Sim, bloco no estilo OpenCage                              | Não                      | Não                            | Não                             |

## Como funciona

O trabalho se divide em duas partes:

- **O modelo aprende a gramática de endereços.** Um transformer byte-stem determinístico de
  22,6M de parâmetros (~22 MiB em int8) executa classificação de tokens BIO em um esquema
  postal de 49 rótulos para identificar logradouros, unidades, localidades e códigos
  postais sem alucinações generativas.
- **O gazetteer fornece conhecimento geográfico.** Um banco SQLite do Who's On First com
  rastreamento de proveniência resolve os componentes analisados para lugares reais e
  coordenadas.

O conhecimento do gazetteer chega ao modelo na inferência como _atributos de entrada suaves_
(âncoras). Esses atributos informam a decisão do modelo sem nunca sobrescrevê-la. Se você
conhece RAG no mundo dos LLMs, isto é RAG para classificação de tokens. Cada componente
analisado registra uma pontuação bruta de rótulo vinda do decodificador neural, e uma tabela
opcional de calibração isotônica (`createCalibrator`) pode mapear pontuações brutas para
frequências observadas em uma versão correspondente do modelo. O parser padrão em Node.js
não aplica tabela de calibração (veja [O que uma pontuação de confiança pode
informar](https://mailwoman.post/explanation/confidence-and-limits)).

Para a versão completa, leia [O que é o Mailwoman](https://mailwoman.post/product).

## Cobertura de locales

O modelo global unificado byte-stem lida com os alfabetos latino e CJK em uma única cabeça
de 49 rótulos. Os alvos de suporte são declarados em
[`packages/codex/lib/support/targets.json`](./packages/codex/lib/support/targets.json), onde
cada país e alfabeto listado é respaldado por casos de avaliação aprovados e verificações de
lançamento:

| Profundidade de suporte | Países (alfabetos de entrada)                                                             | Evidência                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Ponto de endereço**   | US (`en-Latn`), FR (`fr-Latn`), NO (`nb-Latn`)                                            | Casos completos de pipeline, cadastros nacionais de pontos de endereço e requisitos de lançamento (`v25`/`v26`) |
| **Logradouro**          | CA (`en-Latn`), IN (`en-Latn`), BR (`pt-Latn`), MX (`es-Latn`), ZA (`en-Latn`)            | Casos de avaliação em nível de logradouro e requisitos de avaliação reservados por país                         |
| **Localidade**          | GB, NZ, DE, ES, IT, AT, AU, BE, CH, NL, PL, PT, SE, UY (latino), além de US (`ja-Jpan`)   | Casos em nível de localidade, painéis de coordenadas por país e requisitos de lançamento reservados             |
| **Código postal / CJK** | JP (`ja-Jpan`), além de análise unificada byte-stem e painéis de coordenadas para KR e TW | Casos de código postal JP e painéis de 20.000 coordenadas para JP, KR e TW                                      |

A [demo no navegador](https://mailwoman.post/demo) serve o mesmo modelo global. As medições
por país e os detalhes de cobertura estão na [declaração de escopo](./docs/articles/reference/support.mdx)
e nos [relatórios de avaliação](./docs/records/evals/).

## Pontos de interesse e consultas espaciais para agentes

Nem toda consulta é um endereço. "Restaurantes chineses em Londres" é uma busca por área, e
"quais países europeus têm mais restaurantes chineses per capita?" é uma agregação espacial
comparativa. O Mailwoman resolve buscas de estabelecimentos individuais contra `poi.db` (uma
camada espacial selada do Overture Places) e responde a rankings por cidade, região e país
contra `poi-rollups.db` (construído ao lado de `poi.db` com `mailwoman gazetteer build poi rollups`).
Categorias sem uma fonte com licença permissiva, como hidrantes e caixas de correio,
abstêm-se intencionalmente em vez de devolver um resultado vazio que pareça uma resposta.

[`@mailwoman/mcp`](./packages/mcp) expõe sete ferramentas padrão somente leitura via stdio
para Codex CLI, Claude Code e outros clientes MCP: `mailwoman_parse`, `mailwoman_geocode`,
`mailwoman_places_in_bbox`, `mailwoman_poi_search`, `mailwoman_poi_aggregate`,
`mailwoman_overpass_export` e `mailwoman_layer_manifest`. `mailwoman_poi_aggregate` reporta
contagens observadas de limite inferior com base em `source_present`, denominadores
canônicos de população do Who's On First, participação na categoria par
(`chinese_restaurant / restaurant`), metadados explícitos de pertencimento transcontinental
e hipóteses abdutivas estruturadas (`fact`, `deduction`, `estimate`, `hypothesis`) sempre
que cobertura desigual ou granularidade taxonômica possam distorcer rankings.

```sh
# Buscar estabelecimentos individuais em um lugar ou próximo a ele
mailwoman poi "gas station near Springfield, IL" --db poi.db

# Listar lugares administrativos que intersectam uma caixa delimitadora WGS-84
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Construir o banco auxiliar selado poi-rollups.db para rankings entre cidades e países
mailwoman gazetteer build poi rollups
```

Veja o [guia de configuração MCP](https://mailwoman.post/guides/use-mcp), o
[guia de rankings e agregação de POIs](https://mailwoman.post/guides/aggregate-pois) e o
[guia de lugares em caixa delimitadora](https://mailwoman.post/guides/find-places-in-bbox).

## Correspondência de registros, enriquecimento e pacotes do ecossistema

`mailwoman` é o ponto de entrada principal do conjunto de inteligência de endereços
`@mailwoman/*`. Pacotes adicionais cobrem correspondência de registros, formatação,
enriquecimento geográfico e ferramentas para agentes:

| Pacote                                                         | O que faz                                                                                               |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./packages/match)                         | Correspondência de registros geocode-first: bloquear → pontuar → agrupar (Fellegi-Sunter)               |
| [`@mailwoman/entity-resolution`](./packages/entity-resolution) | Resolver registros de endereços desorganizados para entidades geocodificadas, exportar GeoJSON          |
| [`@mailwoman/address-id`](./packages/address-id)               | Chave primária estável de endereço (`<state>.<H3-cell>.<hash>`) para joins e deduplicação               |
| [`@mailwoman/annotations`](./packages/annotations)             | O compositor de anotações no estilo OpenCage por trás dos servidores drop-in                            |
| [`@mailwoman/timezone-lookup`](./packages/timezone-lookup)     | Coordenada → fuso horário IANA (ponto em polígono, `node:sqlite`)                                       |
| [`@mailwoman/un-locode-lookup`](./packages/un-locode-lookup)   | Lugar → códigos comerciais de localização UN/LOCODE                                                     |
| [`@mailwoman/nuts-lookup`](./packages/nuts-lookup)             | Coordenada da UE → regiões estatísticas NUTS                                                            |
| [`@mailwoman/codex`](./packages/codex)                         | Formatador de endereços postais (componentes → string por país) + os dados de referência por trás dele  |
| [`@mailwoman/mcp`](./packages/mcp)                             | Servidor MCP que expõe parse/geocode/busca POI/exportação OverpassQL a agentes via stdio                |
| [`@mailwoman/poi-taxonomy`](./packages/poi-taxonomy)           | Léxico de categorias da detecção de consultas POI: snapshot de taxonomia Overture + tabela de sinônimos |

## Licença

O Mailwoman possui licença dupla:

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** para uso em código aberto. Você
  pode usar, modificar e redistribuir o software, mas precisa compartilhar suas modificações
  e, para serviços de rede, seu código-fonte.
- **Uma licença comercial** para uso fechado/comercial sem a obrigação de compartilhamento
  de código-fonte da AGPL. Entre em contato pelo e-mail `hello@sister.software`.

Notas de versão ficam na [página de releases do GitHub](https://github.com/sister-software/mailwoman/releases).
Um espelho oficial do código-fonte na UE é hospedado no [openCode](https://gitlab.opencode.de/sister-software/mailwoman),
e os pesos pré-treinados do modelo são publicados no [Hugging Face](https://huggingface.co/sister-software).
O Mailwoman também está listado no [Interoperable Europe OSS Catalogue](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)
e documentado na [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman).

A [política de privacidade](https://mailwoman.post/privacy) descreve o que coletamos e o
que não coletamos. Financiadores e patrocinadores podem ler nosso arquivo legível por máquina
[funding.json](https://mailwoman.post/funding.json).
Consulte as [Diretrizes da comunidade](https://mailwoman.post/community-guidelines),
[Diretrizes de extração de dados](https://mailwoman.post/data-extraction-guidelines),
[Remoção por direitos autorais](https://mailwoman.post/copyright-takedown) e
[Remoção de dados](https://mailwoman.post/data-takedown) para procedimentos de governança e
remoção. Relate vulnerabilidades de segurança em privado seguindo
[`SECURITY.md`](./SECURITY.md).

Partes do Mailwoman derivadas do [Pelias Parser](https://github.com/pelias/parser) permanecem
sob a licença MIT, e o Mailwoman inclui dados de terceiros sob seus próprios termos. Veja
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) para a lista completa de atribuições.

---

## Desenvolvimento do Mailwoman

> [!NOTE]
> **Esta seção é para quem trabalha _no_ Mailwoman neste repositório.** Se você só quer
> _usar_ o Mailwoman, os pacotes publicados acima são tudo de que precisa. Você não precisa
> clonar o repositório, compilar nada nem continuar lendo.

O Mailwoman é um monorepo Yarn 4: um pacote principal (`mailwoman`) mais os workspaces com
escopo `@mailwoman/*` que o compõem. Comece por [`CONTRIBUTING.md`](./CONTRIBUTING.md) para o mapa de
orientação (workspaces, o que ler a seguir, pipeline de release) e
[`docs/articles/`](./docs/articles/) para o registro de design.

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b em todos os workspaces
yarn test           # vitest (executa a partir do código-fonte, sem pré-compilar)
```

### O motor de regras legado

O Mailwoman começou como um fork em TypeScript do [Pelias Parser](https://github.com/pelias/parser),
um motor baseado em regras: um tokenizador, um conjunto de classificadores por dicionário e
padrões e um `ExclusiveCartesianSolver` que enumerava soluções consistentes. À medida que o
rotulador neural de sequências amadureceu como o caminho principal de análise, o motor de
regras foi aposentado e a v7.0.0 o removeu do repositório (`@mailwoman/classifiers` e a
implementação `@mailwoman/core/{solver,classification}`). O último release independente é o
pacote congelado `@mailwoman/classifiers@6.x`. Consumidores do pacote publicado usam apenas
o pipeline neural.

### Contribuições

Faça um fork e abra um pull request contra `main` em uma branch dedicada. Inclua
testes unitários. O runbook de trabalho em modelos (quais avaliações uma mudança precisa
aprovar e como adicionar um subconjunto de dados de treino) é
[`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx).

## Agradecimentos

Este projeto se apoia no trabalho da comunidade Pelias, OpenStreetMap, Who's On First,
OpenAddresses e do ecossistema geo aberto em geral. Veja
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
