<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/sdk

零 Node 相依性的 MIT 基礎原語、標準介面語系清單與型別化 HTTP 協定契約，供 Mailwoman SDK、瀏覽器元件與邊緣執行環境共用。

## 安裝

```sh
npm install @mailwoman/sdk
```

## 用法

```ts
import { MAILWOMAN_UI_LOCALES, type MailwomanUILocale } from "@mailwoman/sdk"

const defaultLocale: MailwomanUILocale = MAILWOMAN_UI_LOCALES[0]
```

## 授權條款

採用 `MIT` 授權條款（請見 [`LICENSE`](./LICENSE)）。Mailwoman 核心執行環境套件維持 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權（請見 [mailwoman.post/license](https://mailwoman.post/license)）。
