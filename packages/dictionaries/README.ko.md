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

# @mailwoman/dictionaries

업스트림 다운로드를 직접 관리하지 않고도 Node에서 번들된 다국어 주소 사전과 국가별 우편 메타데이터에 접근할 수 있습니다. 사전 파일 경로를 직접 확인하거나 함수 호출 한 번으로 언어별 불용어를 읽을 수 있습니다.

## 설치

```sh
npm install @mailwoman/dictionaries
```

## 빠른 시작

```ts
import { readLibPostalSingleWordStopwords, resourceDictionaryPath, sslAddressSpecsPath } from "@mailwoman/dictionaries"

const stopwords = await readLibPostalSingleWordStopwords("fr")
// Set { "la", "le", "des", … }

const streetTypesFile = resourceDictionaryPath("libpostal", "en", "street_types.txt")
const countryMetadataDir = sslAddressSpecsPath().toString()
```

## 번들 데이터

- **libpostal 사전** — `libpostal` 아래의 언어별 도로 유형, 방위어, 호실·단위 용어 및 불용어.
- **Google libaddressinput 메타데이터** — `sslAddressSpecsPath()`를 통한 국가별 주소 형식 및 우편번호 명세.
- **큐레이션된 참조 테이블** — `internal` 아래의 보조 우편 및 지명 테이블.

모든 경로 도우미는 패키지 매니페스트를 통해 경로를 해석하므로, 로컬 체크아웃과 설치된 `node_modules`에서 동일하게 동작합니다.

## 데이터 출처 표시

- [libpostal](https://github.com/openvenues/libpostal) 사전 — MIT (© 2015 openvenues).
- Google [libaddressinput](https://github.com/google/libaddressinput) 주소 메타데이터 — Apache-2.0.
- [Who's On First](https://whosonfirst.org/) 파생 참조 테이블 — [whosonfirst.org/docs/licenses](https://www.whosonfirst.org/docs/licenses/)를 참고하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스가 적용됩니다. 상업용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
