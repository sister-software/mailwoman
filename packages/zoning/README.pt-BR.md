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

# @mailwoman/zoning

Consulte os planos de zoneamento adotados pelas autoridades locais da Irlanda em qualquer coordenada. Este pacote fornece um leitor SQLite indexado por H3 e um pipeline de construção local para `zoning-ireland.db`, retornando o código de zona estatutário literal de cada autoridade, o mapeamento nacional Generalised Zoning Type, os metadados do plano e sua janela de validade.

## Instalação

```sh
npm install @mailwoman/zoning
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

```ts
import { ZoningLookup } from "@mailwoman/zoning"

using lookup = new ZoningLookup({
	databasePath: "/path/to/zoning-ireland.db",
})

const reading = lookup.lookup(53.3498, -6.2603)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.jurisdiction.name, zone.localCode, zone.crosswalk?.code, zone.plan.validTo)
	}
}
```

## Recursos

- **Leituras somente por presença (`designated` vs. `unknown`):** Retorna `designated` quando um ou mais polígonos de planos adotados contêm o ponto, ou `unknown` caso contrário. Um polígono ausente nunca afirma que o terreno não possui zoneamento. Somente um polígono explicitamente não zoneado define `unzoned: true`.
- **Códigos locais literais mais mapeamentos por polígono:** Preserva o `localCode` estatutário de cada autoridade local ao lado do código genérico nacional `IE-GZT` (`crosswalk`), pois um mesmo código local pode mapear para vários tipos genéricos entre diferentes polígonos.
- **Metadados completos do plano e sobreposições:** Retorna todos os polígonos sobrepostos quando um Local Area Plan se sobrepõe a um Development Plan, juntamente com `plan.level` (`DP`, `LAP`, `SDZ`), `validFrom`, `validTo` e `currentPlan`.
- **Cobertura em toda a Irlanda:** Representa 30 das 31 autoridades locais da República da Irlanda a partir da exportação nacional do MyPlan.ie (Donegal County Council não está incluído na exportação publicada).

## Construir o banco de dados

Construa e verifique `zoning-ireland.db` localmente com a CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Build the national layer from the published MyPlan.ie export
mailwoman gazetteer build zoning

# Verify against the Department's live feature service
mailwoman gazetteer build zoning --verify
```

## Licenciamento e atribuição de dados

Este pacote npm distribui apenas código. Os bancos de dados `zoning-ireland.db` construídos são **somente para construção local** (`tier: build-local`, `license: NOASSERTION`) e não são redistribuídos porque os avisos publicados no MyPlan.ie e no `data.gov.ie` fazem referência a direitos autorais de terceiros (`© Tailte Éireann. All rights reserved. License No. 2023/OSi_NMA_073`).

O Department of Housing, Local Government and Heritage declara que os dados de Generalised Zoning Types não constituem definições legais do zoneamento estatutário das autoridades locais. Sempre verifique os limites vinculantes de zoneamento diretamente com a autoridade local competente.

## Licença

Com licença dupla sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
