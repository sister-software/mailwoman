<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/sdk

Primitivas MIT sin dependencias de Node, configuraciones regionales canónicas de interfaz y contratos HTTP tipados para SDKs, widgets de navegador y entornos edge de Mailwoman.

## Instalación

```sh
npm install @mailwoman/sdk
```

## Uso

```ts
import { MAILWOMAN_UI_LOCALES, type MailwomanUILocale } from "@mailwoman/sdk"

const defaultLocale: MailwomanUILocale = MAILWOMAN_UI_LOCALES[0]
```

## Licencia

Licenciado bajo `MIT` (consulte [`LICENSE`](./LICENSE)). Los paquetes centrales de Mailwoman mantienen la licencia dual `AGPL-3.0-only OR LicenseRef-Commercial` (consulte [mailwoman.post/license](https://mailwoman.post/license)).
