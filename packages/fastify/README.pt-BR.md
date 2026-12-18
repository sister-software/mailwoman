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

# @mailwoman/fastify

Adicione análise local de endereços, geocodificação e busca de POI a qualquer aplicativo Fastify 5 com um único registro de plugin — sem precisar de serviço externo de geocodificação.

Registre `@mailwoman/fastify` para montar as rotas `/parse`, `/geocode`, `/poi` e `/health` compatíveis com [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), além de um decorador tipado `fastify.mailwoman` para chamadas programáticas diretas.

## Instalação

```sh
npm install @mailwoman/fastify fastify
```

## Início rápido

```ts
import mailwomanFastify from "@mailwoman/fastify"
import Fastify from "fastify"

const app = Fastify()
await app.register(mailwomanFastify, {
	prefix: "/geo",
	candidateDatabasePath: "/data/wof/candidate.db",
})
await app.listen({ port: 8080 })
```

```sh
curl -sX POST http://localhost:8080/geo/geocode \
  -H "content-type: application/json" \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

## Rotas

Cada rota compartilha os esquemas de requisição e resposta com `@mailwoman/api`:

| Rota            | Corpo / query              | Resposta                                                                                           |
| --------------- | -------------------------- | -------------------------------------------------------------------------------------------------- |
| `POST /parse`   | `{ address, input_mode? }` | Componentes analisados e árvore (`debug` é `null`)                                                 |
| `GET /parse`    | `?address=`                | Igual a `POST /parse`                                                                              |
| `POST /geocode` | `{ address, input_mode? }` | `GeocodeResult` (coordenada, nível de resolução, hierarquia administrativa, candidatos ranqueados) |
| `POST /poi`     | `{ query }`                | Intenção de POI e resultados (`501` quando `poiDatabasePath` não está definido)                    |
| `GET /health`   | —                          | `{ status, uptime_s, version }`                                                                    |

Entradas `address` ou `query` ausentes ou em branco retornam `400 { error, detail }`.

## Decorador programático

Chame o mesmo mecanismo diretamente de qualquer handler do Fastify:

```ts
const parsed = await app.mailwoman.parse("350 5th Ave, New York, NY 10118")
const geo = await app.mailwoman.geocode("Paris", { defaultCountry: "US" })
const poi = await app.mailwoman.poi("coffee near Union Square")
```

`geocode(text, options?)` aceita opções por chamada:

| Opção            | Tipo                                      | Efeito                                                     |
| ---------------- | ----------------------------------------- | ---------------------------------------------------------- |
| `inputMode`      | `"auto"`, `"formatted"` ou `"fragmented"` | Registro de entrada utilizado durante a análise            |
| `bias`           | `Array<{ lat, lon, weight? }>`            | Pontos próximos aos quais o resolvedor prioriza candidatos |
| `parentPlace`    | `{ id, source, strength }`                | Local pai que delimita cada consulta para esta chamada     |
| `defaultCountry` | Código ISO 3166-1 alfa-2                  | Filtro de país aplicado somente a esta chamada             |

## Opções do plugin

O plugin inicializa seu mecanismo sob demanda na primeira requisição e o encerra automaticamente quando o Fastify é desligado.

| Opção                   | Tipo               | Finalidade                                                                                                                 |
| ----------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `candidateDatabasePath` | `string`           | Caminho para `candidate.db`. Habilita sessões completas de geocodificação nas camadas instaladas em `$MAILWOMAN_DATA_ROOT` |
| `resolveDatabasePath`   | `string`           | Banco administrativo WOF de fallback quando nenhum gazetteer de candidatos resolve                                         |
| `poiDatabasePath`       | `string`           | Caminho para `poi.db`. Habilita `POST /poi` e `app.mailwoman.poi`                                                          |
| `locale`                | `string`           | Fixa uma localidade de pesos para este registro (registre duas vezes sob prefixos distintos para múltiplas localidades)    |
| `prefix`                | `string`           | Prefixo de rota como `"/geo"`                                                                                              |
| `pipeline`              | `InjectedPipeline` | Função de análise pré-construída ou dublê de teste. Ignora o carregamento de pesos. Você gerencia o ciclo de vida          |

Quando tanto `candidateDatabasePath` quanto `resolveDatabasePath` são omitidos, o plugin executa apenas com pesos: `/parse` funciona offline e `/geocode` retorna os componentes analisados com `lat` e `lon` definidos como `null`.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
