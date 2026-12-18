<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/sentencepiece-wasm

Google SentencePiece v0.2.2 compilado a WebAssembly con desplazamientos nativos de bytes UTF-8 y cero dependencias en tiempo de ejecución. Distribuye el cargador ESM y el binario `.wasm` en cualquier entorno donde se ejecuten Node.js o navegadores.

Para un entorno de ejecución Rust a WebAssembly más pequeño (~80 KB) y más rápido compatible con modelos unigrama de SentencePiece, consulta [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf).

## Instalación

```sh
npm install @mailwoman/sentencepiece-wasm
```

## Inicio rápido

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

Pasa los bytes `Uint8Array` sin procesar de un archivo `tokenizer.model` a `loadFromSerializedProto`. Reutiliza una sola instancia cargada de `SentencePieceProcessor` entre llamadas y llama a `delete()` cuando termines para liberar la memoria del montón de WebAssembly.

## Desplazamientos y decodificación

- **Desplazamientos de bytes UTF-8:** `encodeWithOffsets` devuelve `pieces`, `ids`, `begins` y `ends`. Los desplazamientos miden bytes UTF-8 en la cadena de entrada en lugar de unidades de código UTF-16.
- **Notificación de errores:** `loadFromSerializedProto` devuelve `""` en caso de éxito o un mensaje de error en caso de fallo. `encodeWithOffsets` informa los errores de codificación en `result.error`.
- **Decodificar IDs:** Pasa un `IntVector` a `decodeIDs` y elimina el vector después:

```ts
const ids = new sp.IntVector()

try {
	for (const id of result.ids) ids.push_back(id)
	console.log(processor.decodeIDs(ids))
} finally {
	ids.delete()
}
```

El cargador resuelve `sentencepiece.wasm` junto a `sentencepiece.mjs` mediante `import.meta.url`. Los empaquetadores también pueden referenciar `@mailwoman/sentencepiece-wasm/sentencepiece.wasm` directamente.

## Relacionado

- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — tokenizador compacto de subpalabras de Rust a WebAssembly
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — clasificador neuronal de direcciones de Mailwoman
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license). Google SentencePiece v0.2.2 original está bajo licencia Apache-2.0 (consulta `LICENSE.sentencepiece` en el paquete publicado).
