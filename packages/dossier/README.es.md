<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/dossier

Ensambla expedientes de edificios auditables y referidos a una fecha concreta a partir de registros de propiedad, lecturas de capas espaciales y declaraciones de disponibilidad de proveedores. Cada conclusión cita los registros fuente que la respaldan, y cada laguna aparece como una pregunta explícitamente sin resolver acompañada del registro necesario para resolverla.

## Instalación

```sh
npm install @mailwoman/dossier
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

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

- **Admisión estricta por `asOf`:** Admite registros estrictamente según la fecha `availableAt` de la fuente para que un expediente histórico nunca filtre información publicada después de la fecha de corte.
- **Validación previa (`validateRecords`):** Detecta referencias colgantes de entidades, fuentes o afirmaciones, IDs duplicados, fechas ISO mal formadas y coordenadas fuera de rango antes de construir un expediente, y señala como advertencias las fechas de disponibilidad faltantes o las fuentes sin declarar.
- **Afirmaciones con fuente y derivaciones:** Rastrea afirmaciones observadas, derivadas e inferidas a lo largo de ocho ejes independientes y admite afirmaciones derivadas únicamente cuando cada afirmación previa ha sido admitida.
- **Ubicación y lecturas de capas:** Adjunta lecturas de capas espaciales por sujeto de edificio explícito o por pertenencia admitida a una extensión (`census-block:<GEOID>`, celda H3 o código postal), listando las lecturas sin coincidencia en `unplaced`.
- **Análisis de excepciones de prestabilidad (`explainCheck`):** Distingue ausencias relevadas de incógnitas `source_present` y construye hipótesis estructuradas (`identity`, `access`, `capacity`, `installation`, `route`) con evidencia a favor, en conflicto y faltante.
- **Informes citados (`reportLines`, `renderReport`):** Emite registros de línea tipados (`conclusion`, `absence`, `question`, `guidance`, `derivation`, `source`) junto con el Markdown correspondiente en el que cada conclusión cita sus fuentes admitidas.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación del código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
