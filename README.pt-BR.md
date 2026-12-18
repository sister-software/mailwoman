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

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>Um parser de endereços postais calibrado e aumentado por recuperação.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="versão no npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Testes" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licença" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="versão do Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>Demo ao vivo</strong></a> ·
  <a href="https://mailwoman.post">Documentação e blog</a> ·
  <a href="https://mailwoman.post/start">Primeiros passos</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="Sessão de terminal: npx mailwoman parse transforma um endereço em texto livre em componentes JSON estruturados" width="760">
</p>

O Mailwoman transforma endereços postais em texto livre em componentes estruturados (número,
logradouro, localidade, região, código postal, país) e os resolve em coordenadas usando um
gazetteer aberto. É um pequeno encoder transformer (~30M de parâmetros) que realiza
classificação de tokens BIO em um esquema de 33 rótulos. Ele **não é** um LLM e nenhuma
parte dele é generativa. Ele executa reconhecimento convencional de entidades, um método
adequado para cadeias curtas e estruturadas.

Ele roda em Node.js e no navegador, sem Elasticsearch nem uma instalação de vários gigabytes
do libpostal. O modelo tem cerca de 30 MB. Ele resolve coordenadas a partir de um gazetteer
SQLite no nível mais fino disponível: administrativo, código postal, logradouro ou lote/teto
(registros nacionais dos EUA e da França).

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## Instalação

```sh npm2yarn
npm install mailwoman
```

Isso instala a CLI, o runtime neural e os pesos do modelo para inglês dos EUA. Para
endereços franceses, adicione `@mailwoman/neural-weights-fr-fr`. Para resolução de
coordenadas, adicione `@mailwoman/resolver-wof-sqlite`.

> [!IMPORTANT]
> Requer Node.js ≥ 24.18.0.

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

O [README do pacote `mailwoman`](./packages/mailwoman/README.md) descreve o uso da
biblioteca e da CLI do pacote. O guia de [primeiro parse](https://mailwoman.post/start)
mostra uma chamada executada do parser, e a
[referência da biblioteca](https://mailwoman.post/reference/library) lista as interfaces
publicadas.

## Servidores drop-in

Se você já mantém uma pilha de geocodificação, três servidores HTTP falam os formatos de
rede que seus clientes já utilizam hoje. Eles não precisam de PostgreSQL, Elasticsearch nem
de uma importação com `osm2pgsql`:

| Pacote                                         | Protocolo                                                      | Como iniciar                     |
| ---------------------------------------------- | -------------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`, `/reverse`, `/status`                   | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Autocompletar Photon — `/api`, `/reverse` (GeoJSON)            | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`, `/expand` (sem necessidade de gazetteer) | `npx @mailwoman/libpostal serve` |

Aponte `Nominatim(domain="localhost:8080")` do geopy para o primeiro servidor e a
geocodificação direta e reversa continuará funcionando. A API retorna um bloco `annotations`
no estilo OpenCage com fuso horário IANA, UN/LOCODE, códigos NUTS da UE, formatos de
coordenadas, horários solares e moeda. [`@mailwoman/annotations`](./annotations) compõe esse
bloco. Um endpoint hospedado compatível com Photon está disponível para avaliação:

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

Especificações OpenAPI 3.1 para os três servidores acompanham cada pacote e estão em
[mailwoman.post/openapi](https://mailwoman.post/openapi/photon.yaml).

## Comparação

Esta tabela compara o que cada sistema precisa para rodar. Ela não compara precisão. O
Mailwoman começou como um fork do Pelias Parser e oferece servidores drop-in compatíveis em
protocolo com os outros três.

|                                 | Mailwoman                        | libpostal                | Nominatim                      | Photon                          |
| ------------------------------- | -------------------------------- | ------------------------ | ------------------------------ | ------------------------------- |
| Pegada                          | Modelo ~30 MB + gazetteer SQLite | Pacote de dados multi-GB | PostgreSQL + importação planet | Índice Elasticsearch/OpenSearch |
| Roda no navegador               | Sim (WebGPU / WASM)              | Não                      | Não                            | Não                             |
| Parse → componentes rotulados   | Sim, com confiança calibrada     | Sim                      | —                              | —                               |
| Geocodificação direta + reversa | Sim (gazetteer Who's On First)   | Não (apenas parse)       | Sim                            | Sim                             |
| Autocompletar / type-ahead      | Sim (API compatível com Photon)  | Não                      | Não                            | Sim                             |
| Anotações (fuso, moeda, …)      | Sim, bloco no estilo OpenCage    | Não                      | Não                            | Não                             |

## Como funciona

O trabalho se divide em duas partes:

- **O modelo aprende a gramática.** Um rotulador de sequências treinado do zero em um corpus
  diverso de endereços reais e sintéticos decide qual trecho é um logradouro, uma localidade
  ou um código postal.
- **O gazetteer fornece conhecimento geográfico.** Um banco Who's On First com rastreamento
  de proveniência resolve os componentes analisados para lugares reais e coordenadas.

O conhecimento do gazetteer chega ao modelo na inferência como _atributos de entrada suaves_
(âncoras). Esses atributos informam a decisão do modelo sem nunca sobrescrevê-la. Se você
conhece RAG no mundo dos LLMs, isto é RAG para classificação de tokens. Os valores de
confiança retornados pelo parser são probabilidades calibradas: quando ele informa `0.88`,
está correto cerca de 88% das vezes.

Para a versão completa, leia [What Mailwoman Is](https://mailwoman.post/product).

## Cobertura de locales

Uma locale só aparece aqui quando uma avaliação baseada em coordenadas a sustenta.

| Nível                                     | Locales                                                | O que sustenta a classificação                                                                                                |
| ----------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| **1 — primeira classe, com pisos ativos** | US, FR                                                 | Pisos de avaliação por rótulo bloqueiam cada release. Painel de coordenadas FR (n=3000): 100% resolvidos, resolved-p90 6.6 km |
| **2 — treinado + painel de coordenadas**  | IT, PT, PL, AT, CZ, DE, AU, BE, ES, NL, CH, HR, DK, FI | Painéis de coordenadas por locale (n=1000 cada), resolved-p90 ≤ 10 km em todo o conjunto e NL resolved-p50 0.05 km            |
| **3 — treinado, medição reduzida**        | NO, SE                                                 | Painéis de coordenadas existem e os modos de erro restantes seguem em revisão.                                                |

A [demo no navegador](https://mailwoman.post/demo) cobre as mesmas locales. As medições por
país estão na [declaração de escopo](./docs/engineering/SCOPE.mdx) e nos
[relatórios de avaliação](./docs/records/evals/).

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

## Além de parse + geocode

`mailwoman` é o ponto de entrada principal para o conjunto `@mailwoman/*`. Pacotes
adicionais cobrem:

| Pacote                                                | O que faz                                                                                               |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./match)                         | Correspondência de registros geocode-first: bloquear → pontuar → agrupar (Fellegi-Sunter)               |
| [`@mailwoman/entity-resolution`](./entity-resolution) | Resolver registros de endereços bagunçados para entidades geocodificadas, exportar GeoJSON              |
| [`@mailwoman/address-id`](./address-id)               | Chave primária estável de endereço (`<state>.<H3-cell>.<hash>`) para joins e deduplicação               |
| [`@mailwoman/annotations`](./annotations)             | O compositor de anotações no estilo OpenCage por trás dos servidores drop-in                            |
| [`@mailwoman/timezone-lookup`](./timezone-lookup)     | Coordenada → fuso horário IANA (ponto em polígono, `node:sqlite`)                                       |
| [`@mailwoman/un-locode-lookup`](./un-locode-lookup)   | Lugar → códigos comerciais de localização UN/LOCODE                                                     |
| [`@mailwoman/nuts-lookup`](./nuts-lookup)             | Coordenada da UE → regiões estatísticas NUTS                                                            |
| [`@mailwoman/codex`](./codex)                         | Formatador de endereços postais (componentes → string por país) + os dados de referência por trás dele  |
| [`@mailwoman/mcp`](./packages/mcp)                    | Servidor MCP que expõe parse/geocode/busca POI/exportação OverpassQL a agentes via stdio                |
| [`@mailwoman/poi-taxonomy`](./poi-taxonomy)           | Léxico de categorias da detecção de consultas POI: snapshot de taxonomia Overture + tabela de sinônimos |

## Licença

O Mailwoman possui licença dupla:

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** para uso open-source. Você
  pode usar, modificar e redistribuir o software, mas precisa compartilhar suas modificações
  e, para serviços de rede, seu código-fonte.
- **Uma licença comercial** para uso fechado/comercial sem a obrigação de compartilhamento
  de código-fonte da AGPL. Entre em contato pelo e-mail `hello@sister.software`.

Notas de versão ficam na [página de releases do GitHub](https://github.com/sister-software/mailwoman/releases).
Um espelho oficial do código-fonte na UE é hospedado no [openCode](https://gitlab.opencode.de/sister-software/mailwoman),
e os pesos pré-treinados do modelo são publicados no [Hugging Face](https://huggingface.co/sister-software).
O Mailwoman também está listado no [Interoperable Europe OSS Catalogue](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)
e documentado na [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman).

A [política de privacidade](https://mailwoman.post/privacy) informa o que coletamos e o que
não coletamos. Financiadores e patrocinadores podem ler nosso arquivo legível por máquina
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
escopo `@mailwoman/*` que o compõem. Comece por [`AGENTS.md`](./AGENTS.md) para o mapa de
orientação (workspaces, o que ler a seguir, pipeline de release) e
[`docs/records/plan/`](./docs/records/plan/) para o registro de design.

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

Faça um fork e abra um pull request contra `main` em uma branch de funcionalidade. Inclua
testes unitários. O runbook de trabalho em modelos (quais avaliações uma mudança precisa
aprovar e como adicionar um subconjunto de dados de treino) é
[`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx).

## Agradecimentos

Este projeto se apoia no trabalho da comunidade Pelias, OpenStreetMap, Who's On First,
OpenAddresses e do ecossistema geo aberto em geral. Veja
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
