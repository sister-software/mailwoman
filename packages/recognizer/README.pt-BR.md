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

# @mailwoman/recognizer

Um motor declarativo de gramáticas em WebAssembly que reconhece formatos geográficos estruturados em texto livre. Detecte coordenadas, códigos de grade, identificadores de lugares, rotas rodoviárias, campos estruturais e intenção de consulta com autômatos compilados e payloads tipados e validados.

Importe apenas as famílias de gramáticas de que sua aplicação precisa para manter seu bundle pequeno. O reconhecimento funciona de forma síncrona na primeira chamada sem configuração e resolve automaticamente para imports `.wasm` estáticos no Cloudflare Workers (`workerd`).

## Instalação

```sh
npm install @mailwoman/recognizer
```

## Início rápido

```ts
import { createRecognizer } from "@mailwoman/recognizer"
import { coordinates } from "@mailwoman/recognizer/coordinates"
import { spatial } from "@mailwoman/recognizer/spatial"

const recognizer = createRecognizer([coordinates, spatial])
const { recognitions } = recognizer.recognize("37.7749, -122.4194")

for (const match of recognitions) {
	if (match.validation.status === "validated") {
		console.log(match.kind, match.validation.payload)
	}
}
```

## Famílias de gramáticas

Cada família reside em seu próprio subcaminho de exportação com autômatos compilados e declarações de payload em TypeScript:

| Subcaminho                          | Reconhece                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/recognizer/coordinates` | Pares decimais, pares DMS, pares rotulados, URIs `geo:` e segmentos de coordenadas de mapa                                            |
| `@mailwoman/recognizer/spatial`     | Open Location Codes (Plus Codes), DIGIPIN, Japan Ouranos Spatial ID v1.2 e objetos GeoJSON                                            |
| `@mailwoman/recognizer/identifiers` | Índices de célula H3, geohashes prefixados, Who's On First IDs, Census GEOIDs e referências GNIS                                      |
| `@mailwoman/recognizer/route`       | Designadores de rodovias e rotas específicos por país em nove sistemas de endereçamento                                               |
| `@mailwoman/recognizer/structure`   | Classes de caracteres, composição de escrita, classes de tokens, segmentos e abreviações regionais                                    |
| `@mailwoman/recognizer/intent`      | Conjunções espaciais (`coffee near me`), qualificadores de local, saídas de rota e intenção de viabilidade (TypeScript puro sem WASM) |

## Inicialização e rastreamento

- **Padrão sem configuração:** Importar `@mailwoman/recognizer` não executa nenhum trabalho WebAssembly. A primeira chamada a `recognize()` instancia o motor embarcado de forma síncrona.
- **Pré-carregamento explícito (`init`):** Chame `await init()` quando quiser pré-carregar o binário de forma assíncrona ou fornecer um `WebAssembly.Module` personalizado em ambientes que restringem a compilação síncrona.
- **Diagnósticos e verificações de prefixo:** Passe `{ trace: true }` para `recognize()` para inspecionar os passos do autômato e as rejeições de validação, ou chame `prefixStatus()` para testar correspondências parciais.

## Relacionados

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — família de gramáticas internacionais de códigos postais e `computeQueryShape`
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) — matemática de coordenadas e decodificadores de grade construídos sobre esses reconhecimentos
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
