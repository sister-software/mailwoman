<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-active.svg" alt="한국어"></a>
</p>

# @mailwoman/sentencepiece-wasm

네이티브 UTF-8 바이트 오프셋을 지원하며 런타임 의존성이 없는 WebAssembly로 컴파일된 Google SentencePiece v0.2.2입니다. Node.js나 브라우저가 실행되는 모든 환경에 ESM 로더와 `.wasm` 바이너리를 배포할 수 있습니다.

SentencePiece unigram 모델과 호환되면서 더 작고(약 80 KB) 빠른 Rust 기반 WebAssembly 런타임이 필요하면 [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf)를 참고하세요.

## 설치

```sh
npm install @mailwoman/sentencepiece-wasm
```

## 빠른 시작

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

`tokenizer.model` 파일의 원시 `Uint8Array` 바이트를 `loadFromSerializedProto`에 전달하세요. 로드된 `SentencePieceProcessor` 인스턴스 하나를 여러 호출에 걸쳐 재사용하고, 사용이 끝나면 `delete()`를 호출해 WebAssembly 힙 메모리를 해제하세요.

## 오프셋 및 디코딩

- **UTF-8 바이트 오프셋:** `encodeWithOffsets`는 `pieces`, `ids`, `begins`, `ends`를 반환합니다. 오프셋은 UTF-16 코드 단위가 아닌 입력 문자열의 UTF-8 바이트를 기준으로 측정합니다.
- **오류 보고:** `loadFromSerializedProto`는 성공 시 `""`을 반환하고 실패 시 오류 메시지를 반환합니다. `encodeWithOffsets`는 인코딩 실패를 `result.error`에 보고합니다.
- **ID 디코딩:** `IntVector`를 `decodeIDs`에 전달한 뒤 벡터를 삭제하세요:

```ts
const ids = new sp.IntVector()

try {
	for (const id of result.ids) ids.push_back(id)
	console.log(processor.decodeIDs(ids))
} finally {
	ids.delete()
}
```

로더는 `import.meta.url`을 통해 `sentencepiece.mjs` 옆의 `sentencepiece.wasm`을 찾습니다. 번들러는 `@mailwoman/sentencepiece-wasm/sentencepiece.wasm`을 직접 참조할 수도 있습니다.

## 관련 패키지

- [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf) — 컴팩트한 Rust 기반 WebAssembly 서브워드 토크나이저
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — Mailwoman 신경망 주소 분류기
- [Mailwoman 문서](https://mailwoman.post)

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요. 업스트림 Google SentencePiece v0.2.2는 Apache-2.0 라이선스가 적용됩니다(배포된 패키지의 `LICENSE.sentencepiece` 참조).
