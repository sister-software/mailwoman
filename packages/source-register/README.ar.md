<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-active.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<div dir="rtl">

# @mailwoman/source-register

قارئات سجل مصادر العناوين وبيانات المصدر الوصفية وشروط مصادر US situs وفحوصات حقوق بيانات التدريب لمشروع Mailwoman.

## التثبيت

```sh
npm install @mailwoman/source-register
```

## الاستخدام

```ts
import { ingestEligibilityProblems, readAddressSourceRegister } from "@mailwoman/source-register"

const register = readAddressSourceRegister()
const problems = register.sources.flatMap((source) => ingestEligibilityProblems(source))
```

## الترخيص

مرخَّص بترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
