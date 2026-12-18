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

# @mailwoman/sentencepiece-wasm

Google SentencePiece v0.2.2 compilado para WebAssembly com deslocamentos nativos de bytes UTF-8 e zero dependências em tempo de execução. Distribua o carregador ESM e o binário `.wasm` em qualquer lugar onde Node.js ou navegadores sejam executados.

Para um runtime Rust-para-WebAssembly menor (~80 KB) e mais rápido, compatível com modelos unigrama do SentencePiece, veja [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf).

## Instalação

```sh
npm install @mailwoman/sentencepiece-wasm
```

## Início rápido

```ts
import createSentencePiece from "@mailwoman/sentencepiece-wasm"

const sp = await createSentencePiece()
const processor = new sp.SentencePieceProcessor()

try {
	const status = processor.loadFromSerializedProto(modelBytes)
	if (status) throw new Error(status)

	const result = processor.encodeWithOffsets("1600 Amphitheatre Parkway")
	if (result.error) throw new Error(result.error)

	console.log(result.pieces, result.ids, result.begins, result.ends)
} finally {
	processor.delete()
}
```

Passe os bytes `Uint8Array` brutos de um arquivo `tokenizer.model` para `loadFromSerializedProto`. Reutilize um único `SentencePieceProcessor` carregado entre chamadas e chame `delete()` ao terminar para liberar a memória heap do WebAssembly.

## Deslocamentos e decodificação

- **Deslocamentos de bytes UTF-8:** `encodeWithOffsets` retorna `pieces`, `ids`, `begins` e `ends`. Os deslocamentos medem bytes UTF-8 na string de entrada em vez de unidades de código UTF-16.
- **Relato de erros:** `loadFromSerializedProto` retorna `""` em caso de sucesso ou uma mensagem de erro em caso de falha. `encodeWithOffsets` relata falhas de codificação em `result.error`.
- **Decodificar IDs:** Passe um `IntVector` para `decodeIDs` e exclua o vetor em seguida:

```ts
const ids = new sp.IntVector()

try {
	for (const id of result.ids) ids.push_back(id)
	console.log(processor.decodeIDs(ids))
} finally {
	ids.delete()
}
```

O carregador resolve `sentencepiece.wasm` ao lado de `sentencepiece.mjs` via `import.meta.url`. Empacotadores também podem referenciar `@mailwoman/sentencepiece-wasm/sentencepiece.wasm` diretamente.

## Relacionados

- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — tokenizador compacto de subpalavras de Rust para WebAssembly
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — classificador neural de endereços do Mailwoman
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license). O Google SentencePiece v0.2.2 upstream é licenciado sob Apache-2.0 (veja `LICENSE.sentencepiece` no pacote publicado).
