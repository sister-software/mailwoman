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

# @mailwoman/tiger

Analise e formate GEOIDs do Censo dos Estados Unidos (US Census), valide códigos FIPS de estados e territórios, monte caminhos de shapefiles TIGER/Line e baixe arquivos nacionais de dicionário geográfico do Censo com tipagem TypeScript completa.

## Instalação

```sh
npm install @mailwoman/tiger
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

```ts
import { FIPSStateCode, formatGeoID, parseGeoID, StateName, TIGERLevel, TIGERStateLevelZIPPath } from "@mailwoman/tiger"

const parsed = parseGeoID("482012231001050")
console.log(parsed?.state_code, parsed?.county_code, parsed?.tract_code, parsed?.block_code)
// "48" "201" "223100" "1050"

console.log(formatGeoID(parsed!)) // "482012231001050"
console.log(StateName.TX, FIPSStateCode.TX) // "Texas" "48"

const zipPath = TIGERStateLevelZIPPath(FIPSStateCode.TX, TIGERLevel.Tract, 2023)
// "/geo/tiger/TIGER2023/TRACT/tl_2023_48_tract.zip"
```

## Recursos

- **Análise e formatação de GEOID:** `parseGeoID`, `parseFIPSBlockGeoID`, `parseFIPSTractGeoID`, `formatGeoID` e `isGeoIDComponent` lidam com identificadores de estado, condado, subdivisão de condado, setor censitário (tract), grupo de blocos e bloco de tabulação de 15 dígitos com tipos TypeScript marcados.
- **Registros de estados e territórios dos Estados Unidos:** Exporta `FIPSStateCode`, `FIPSTerritoryCode`, `AdminLevel1Code`, `StateAbbreviation`, `TerritoryAbbreviation`, `StateName` e predicados de tipo (`isStateFIPSCode`, `isStateAbbreviation`, `isStateLevelAbbreviation`).
- **Tabelas de metadados TIGER:** Inclui códigos tipados de classe de feição MAF/TIGER (`class-code`), descrições de áreas legais/estatísticas (`legal-statistical-area`) e códigos de status funcional (`functional-status`).
- **Manifestos de arquivos TIGER/Line:** Gera caminhos de arquivo canônicos do Census Bureau e manifestos de shapefiles por estado via `TIGERStateLevelFileName`, `TIGERStateLevelZIPPath`, `TIGERNationZIPPath`, `TIGERStateManifest` e `parseTIGERRelease`.
- **SDK de download e dicionário geográfico (`@mailwoman/tiger/sdk/*`):** Baixa shapefiles TIGER/Line e analisa arquivos nacionais de dicionário geográfico do Censo dos EUA (`place`, `cousubs` e `cbsa`) com concordâncias GNIS e GEOID.

## Atribuição de dados

Os arquivos TIGER/Line Shapefiles e Gazetteer Files do US Census Bureau são obras do Governo dos Estados Unidos e estão em domínio público conforme 17 U.S.C. § 105.

## Licença

Com licença dupla sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
