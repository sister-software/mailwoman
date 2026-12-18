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
