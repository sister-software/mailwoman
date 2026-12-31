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

# @mailwoman/license

Evalúa qué operaciones permiten las licencias de datos geoespaciales de terceros, resume las obligaciones de las expresiones SPDX y trabaja con tokens de licencia de plataforma de Mailwoman, concesiones de entrenamiento y manifiestos de procedencia de modelos — con `zod` como única dependencia en tiempo de ejecución.

## Instalación

```sh
npm install @mailwoman/license
```

## Inicio rápido

```ts
import { LicenseAction } from "@mailwoman/license/actions"
import { summarizeLicense } from "@mailwoman/license/obligations"
import { evaluateLicense } from "@mailwoman/license/tree"

summarizeLicense("ODbL-1.0 AND CC-BY-4.0").obligations
// ["attribution", "share_alike"]

const verdict = evaluateLicense(
	{ action: LicenseAction.Ingest, offering: null, sources: [{ source: "example", licenseID: "example-license" }] },
	{ licenses: [] }
)
// { verdict: "unknown", sources: [{ problems: ['license "example-license" is not declared in the register'], … }], … }
```

## Módulos principales

Pasa tu propio registro de fuentes y decisiones de licencia al evaluador. Las subrutas separan las reglas de derechos sobre datos del licenciamiento del producto:

- **Derechos de datos y SPDX** — `decision`, `operations`, `actions`, `tree`, `obligations`, `expression`, `record`, `policy`, `admission`, `reservation`, `refusals`, `mixed` y `quote` (incluido `quoteRow()` para censurar filas de forma segura en registros y documentación).
- **Datos de licencia del producto** — `product/token`, `product/trust`, `product/entitlement`, `product/provenance`, `product/agreement`, `product/plans`, `product/expiry` y `product/dates` definen la clave de plataforma `mwl1`, la concesión de entrenamiento `mwt1`, el registro de confianza y los esquemas de procedencia de `TRAINING.json`.

Los resúmenes de licencias son una ayuda técnica y no constituyen asesoramiento legal.

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
