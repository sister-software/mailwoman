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

# @mailwoman/duckdb

호스트 기준 메모리·스레드 제한, 데이터 루트 임시 스필 디렉터리, SQL 이스케이프 함수를 제공하는 `Disposable` 인메모리 DuckDB 연결 래퍼입니다.

## 설치

```sh
npm install @mailwoman/duckdb @duckdb/node-api
```

`@duckdb/node-api`는 선택적 피어 의존성으로 `openDuckDB` 호출 시 지연 로드됩니다.

## 사용법

```ts
import { escapeSQLString, openDuckDB } from "@mailwoman/duckdb"

using db = await openDuckDB()
const reader = await db.runAndReadAll(`SELECT ${escapeSQLString("hello")} AS greeting`)
```

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스입니다. 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
