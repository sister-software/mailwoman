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

# @mailwoman/dossier

Monte dossiês prediais auditáveis e referenciados a uma data específica a partir de registros imobiliários, leituras de camadas espaciais e declarações de disponibilidade de provedores. Cada conclusão cita os registros de origem que a fundamentam, e cada lacuna aparece como uma questão explicitamente não resolvida acompanhada do registro necessário para resolvê-la.

## Instalação

```sh
npm install @mailwoman/dossier
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

```ts
import { buildDossier, renderReport, reportLines, validateRecords, type DossierRecords } from "@mailwoman/dossier"

const records: DossierRecords = {
	sources: [
		{
			id: "permit-2025",
			publisher: "City Buildings Department",
			title: "Building permit",
			url: null,
			observedAt: "2025-05-10",
			availableAt: "2025-05-12",
			retrievedAt: "2026-01-15",
		},
	],
	entities: [
		{
			id: "building:harbor-house",
			kind: "building",
			label: "Harbor House",
			externalIDs: [],
		},
	],
	aliases: [],
	containment: [],
	claims: [],
	counts: [],
	events: [],
	relations: [],
	windows: [],
	availability: [],
	readings: [],
	filings: [],
}

const issues = validateRecords(records)
const dossier = buildDossier(records, { asOf: "2025-06-30" })
const lines = reportLines(dossier)
const markdown = renderReport(dossier)
```

## Capacidades

- **Admissão estrita por `asOf`:** Admite registros estritamente pela data `availableAt` da fonte, de modo que um dossiê histórico nunca vaze informações publicadas após a data de corte.
- **Validação prévia (`validateRecords`):** Captura referências pendentes de entidades, fontes ou alegações, IDs duplicados, datas ISO malformadas e coordenadas fora de faixa antes de construir o dossiê, além de sinalizar como avisos datas de disponibilidade ausentes ou fontes não declaradas.
- **Alegações com fonte e derivações:** Acompanha alegações observadas, derivadas e inferidas em oito eixos independentes e admite alegações derivadas apenas quando toda alegação pré-requisito for admitida.
- **Posicionamento e leituras de camada:** Anexa leituras de camadas espaciais por sujeito predial explícito ou por pertinência admitida a uma extensão (`census-block:<GEOID>`, célula H3 ou código postal), listando leituras sem correspondência em `unplaced`.
- **Análise de exceções de atendibilidade (`explainCheck`):** Distingue ausências levantadas de incógnitas `source_present` e constrói hipóteses estruturadas (`identity`, `access`, `capacity`, `installation`, `route`) com evidências de apoio, conflitantes e ausentes.
- **Relatórios citados (`reportLines`, `renderReport`):** Emite registros de linha tipados (`conclusion`, `absence`, `question`, `guidance`, `derivation`, `source`) acompanhados de Markdown correspondente em que cada conclusão cita suas fontes admitidas.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
