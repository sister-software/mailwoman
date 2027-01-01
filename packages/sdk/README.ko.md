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

# @mailwoman/sdk

Mailwoman SDK, 브라우저 위젯, 엣지 런타임에서 공유하는 Node 비의존 MIT 기본 유틸리티, 표준 UI 로캘 목록, 타입화된 HTTP 계약 패키지입니다.

## 설치

```sh
npm install @mailwoman/sdk
```

## 사용법

```ts
import { MAILWOMAN_UI_LOCALES, type MailwomanUILocale } from "@mailwoman/sdk"

const defaultLocale: MailwomanUILocale = MAILWOMAN_UI_LOCALES[0]
```

## 라이선스

`MIT` 라이선스로 배포됩니다([`LICENSE`](./LICENSE) 참고). 핵심 Mailwoman 런타임 패키지는 `AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스를 유지합니다([mailwoman.post/license](https://mailwoman.post/license) 참고).
