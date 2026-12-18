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

# @mailwoman/evidence

Mantén separado lo que una fuente de datos observó de lo que un modelo infirió. Este paquete ligero proporciona tipos de TypeScript, esquemas Zod y constructores para observaciones, relaciones, probabilidades previas, exclusiones verificadas por cobertura y proyecciones de derivación.

## Instalación

```sh
npm install @mailwoman/evidence
```

## Inicio rápido

```ts
import { Assertion, EvidenceSchema, observation, prior, relation } from "@mailwoman/evidence"

const observed = observation("example-register", null, { locality: "Paris" })
const membership = relation({
	source: "example-register",
	vintage: "2026-01-01",
	relationship: "locality belongs to region",
	assertion: Assertion.Authoritative,
})
const preference = prior("example-model", "locality", 0.8)

EvidenceSchema.parse(observed)
console.log(membership.score) // null
console.log(preference.kind) // "prior"
```

## Modelo de evidencia

| Tipo          | Qué representa                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------- |
| `observation` | Un valor recuperado de una fuente identificada, con una fecha de edición o `null` si no tiene fecha.          |
| `relation`    | Un vínculo autorizado o inferido entre entidades. Las relaciones autorizadas rechazan puntuaciones numéricas. |
| `prior`       | Un peso probabilístico que orienta el ordenamiento sin probar ni excluir a un candidato.                      |
| `exclusion`   | Evidencia negativa construida mediante `requireExclusionBasis()` solo cuando la cobertura permite el rechazo. |

El punto de entrada raíz también exporta `EpistemicStatus`, `Assertion`, `AssertedProposition`, `StatementKind`, `foldIdentity()`, `projectDerivation()` y `buildRegionClaim()`.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación del código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
