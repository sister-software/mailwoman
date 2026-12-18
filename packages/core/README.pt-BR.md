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

# @mailwoman/core

A espinha dorsal de tempo de execução do analisador de endereços [Mailwoman](https://mailwoman.post). Ele fornece o coordenador de pipeline por estágios, o decodificador de BIO para árvore, serializadores, primitivas de tokenização e resolução de caminhos das raízes de dados.

A maioria das aplicações instala diretamente o pacote principal [`mailwoman`](https://www.npmjs.com/package/mailwoman). Use `@mailwoman/core` quando montar pipelines de análise personalizados ou criar ferramentas em torno de valores `AddressTree` decodificados.

## Instalação

```sh
npm install @mailwoman/core
```

## Início rápido

Decodifique tokens BIO rotulados em um `AddressTree` estruturado e serialize-o para JSON:

```ts
import { buildAddressTree, decodeAsJSON } from "@mailwoman/core/decoder"

const tree = buildAddressTree("1600 Amphitheatre Pkwy, Mountain View, CA 94043", [
	{ piece: "1600", label: "B-house_number", start: 0, end: 4, confidence: 0.99 },
	{ piece: "Amphitheatre", label: "B-street", start: 5, end: 17, confidence: 0.98 },
	{ piece: "Pkwy", label: "I-street", start: 18, end: 22, confidence: 0.97 },
	{ piece: "Mountain", label: "B-locality", start: 24, end: 32, confidence: 0.99 },
	{ piece: "View", label: "I-locality", start: 33, end: 37, confidence: 0.99 },
	{ piece: "CA", label: "B-region", start: 39, end: 41, confidence: 0.99 },
	{ piece: "94043", label: "B-postcode", start: 42, end: 47, confidence: 0.99 },
])

console.log(decodeAsJSON(tree))
```

Componha seus próprios estágios de tempo de execução com `runPipeline`:

```ts
import { runPipeline } from "@mailwoman/core/pipeline"
import { normalize } from "@mailwoman/normalize"

const result = await runPipeline("1600 Amphitheatre Pkwy, Mountain View, CA 94043", {
	normalize,
})

console.log(result.normalized.normalized, result.timing)
```

## Exportações de subcaminho

| Subcaminho                     | Finalidade                                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `@mailwoman/core/pipeline`     | `runPipeline`, executores de estágio, `RequestContext`, rastreamento de falhas e tipos de pipeline       |
| `@mailwoman/core/decoder`      | `buildAddressTree`, `decodeAsJSON`, `decodeAsTuples`, `decodeAsXML`, `createCalibrator` e `validateTree` |
| `@mailwoman/core/tokenization` | `Span`, `Graph`, `TextFragment` e auxiliares de normalização de spans                                    |
| `@mailwoman/core/resolver`     | `ResolverBackend`, `ResolveOpts`, `ResolvedPlace` e codecs de IDs de lugares                             |
| `@mailwoman/core/data-root`    | Construtores de caminhos sensíveis ao ambiente para raízes de dados, cache e temporárias                 |
| `@mailwoman/core/layers`       | Esquemas de manifestos de camadas espaciais e auxiliares de proveniência                                 |
| `@mailwoman/core/types`        | `Classification`, `ClassificationsMatchMap` e tipos compartilhados de mapeamento                         |

## Raízes de dados

`@mailwoman/core/data-root` separa os dados em quatro raízes para que builds, caches e snapshots permaneçam isolados:

| Tipo               | Variável de ambiente   | Papel                                                        |
| ------------------ | ---------------------- | ------------------------------------------------------------ |
| Temporário         | `MAILWOMAN_TEMP_ROOT`  | Arquivos efêmeros de preparação de build                     |
| Fonte atual        | `MAILWOMAN_CACHE_ROOT` | Fontes upstream recarregáveis e caches de download           |
| Fonte de snapshot  | `MAILWOMAN_DATA_ROOT`  | Snapshots upstream datados e somente leitura em `snapshots/` |
| Artefato compilado | `MAILWOMAN_DATA_ROOT`  | Artefatos reproduzíveis de gazetteer, endereços e corpus     |

## Relacionados

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — a CLI completa e a API de análise de alto nível
- [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) — normalização determinística de entradas
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — runtime do classificador neural para Node, navegadores e Workers
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Licenciado duplamente sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
