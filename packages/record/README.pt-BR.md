<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/record

Crie registros limpos em TypeScript puro para correspondência e deduplicação orientadas à geocodificação. Normalize endereços postais, analise nomes de pessoas com títulos, sufixos e partículas de sobrenome e remova designações jurídicas de nomes de organizações com sensibilidade a jurisdição e domínio.

## Instalação

```sh
npm install @mailwoman/record
```

## Início rápido

```ts
import { canonicalizeOrganizationName, parsePersonName, toPostalAddress } from "@mailwoman/record"

const address = toPostalAddress(
	{ house_number: "1600", road: "Amphitheatre Parkway", city: "Mountain View", state: "CA", postcode: "94043" },
	{ country: "US" }
)
// { blockingKey: "hn=1600|st=amphitheatre parkway|loc=mountain view|reg=ca|pc=94043", formatted: "…", geocode: null, … }

parsePersonName("Dr. Elena de la Vega, MD")
// { prefix: "Dr.", given: "Elena", middle: null, family: "Vega", familyParticle: "de la", suffix: "MD", nickname: null }

canonicalizeOrganizationName("Acme Health LLC dba Acme Clinic")
// { raw: "…", canonical: "acme health", designations: ["llc"], dba: "acme clinic" }
```

## Normalizadores

- **Registros de endereço** (`@mailwoman/record/address`) — `toPostalAddress()` combina componentes analisados com uma chave determinística de correspondência e uma string formatada de [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex), e `withGeocode()` anexa coordenadas resolvidas e metadados de hierarquia.
- **Nomes de pessoas** (`@mailwoman/record/name`) — `parsePersonName()` separa prefixos, nomes e nomes do meio, partículas de sobrenome (`van`, `de la`, `von`), sobrenomes, sufixos geracionais e profissionais e apelidos, incluindo a inversão `Last, First`.
- **Nomes de organizações** (`@mailwoman/record/organization`) — `canonicalizeOrganizationName()` extrai cláusulas DBA e remove formas jurídicas (`LLC`, `GmbH`, `SAS`), com pacotes opcionais `{ jurisdiction, domain }` (como `{ domain: "healthcare" }` para preservar abreviações médicas).

Combine esses normalizadores com [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) ou [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution) para vinculação de registros de ponta a ponta.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
