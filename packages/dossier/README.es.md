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
