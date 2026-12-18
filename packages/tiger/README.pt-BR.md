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
