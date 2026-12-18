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
