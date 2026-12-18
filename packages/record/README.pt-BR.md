<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
// { canonicalKey: "1600 amphitheatre pkwy mountain view ca 94043", formatted: "…", geocode: null, … }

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
