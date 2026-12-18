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

# @mailwoman/soil

Consulte distribuições de capacidade de uso do solo USDA NRCS SSURGO em qualquer coordenada dos Estados Unidos. Este pacote fornece um leitor SQLite indexado por H3 e o pipeline de construção para `soil.db`, preservando misturas de solo multicomponente, datas de levantamento e estados explícitos de ausência.

## Instalação

```sh
npm install @mailwoman/soil
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

```ts
import { SoilCapabilityLookup } from "@mailwoman/soil"

using lookup = new SoilCapabilityLookup({
	databasePath: "/path/to/soil.db",
})

const reading = lookup.lookup(41.5868, -93.625)

if (reading.kind === "designated" && reading.distribution) {
	console.log(reading.distribution.topClass, reading.distribution.topClassShare, reading.distribution.classShares)
	console.log(reading.surveyArea?.areaSymbol, reading.surveyArea?.saverest, reading.surveyArea?.surveySourceDate)
}
```

## Recursos

- **Distribuições de capacidade ponderadas por área:** A maioria das unidades cartográficas SSURGO contém vários componentes de solo. Cada célula H3 de resolução 9 armazena `classShares`, `topClass`, `topClassShare`, `otherShare` e `mappedShare`, para que quem consulta sempre veja que parcela de uma célula corresponde à classe predominante.
- **Cinco estados de leitura distintos:** Separa terras classificadas como impróprias para cultivo (classe `"8"` em `classShares`) de `unratedShare`, `notRateableShare` (água e rocha), `noDataShare` (`NOTCOM`/`NOTPUB`) e `unknown` fora da cobertura levantada.
- **Proveniência de levantamento com dupla data:** Registra por área de levantamento tanto a data anual de atualização tabular do NRCS (`saverest`) quanto a data do levantamento de campo subjacente (`surveySourceDate`), o título e as escalas cartográficas.
- **Vocabulário literal de terras agrícolas condicionais:** Preserva integralmente as strings de terras agrícolas do NRCS junto com `FarmlandScope` (`farmlandScope`) para distinguir terras agrícolas de primeira qualidade definidas nacionalmente das designações estaduais e locais.
- **Limites explícitos do produto:** Cada leitura inclui as ressalvas do NRCS de uso exclusivo para planejamento em `reading.limits`, pois os dados SSURGO não substituem ensaios de solo em campo.

## Construir o banco de dados

Construa e verifique uma área de levantamento ou um estado inteiro em relação ao USDA Soil Data Access usando a CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Build and verify one county survey area
mailwoman gazetteer build soil --area IA153 --verify

# Build and verify an entire state
mailwoman gazetteer build soil --region IA --verify
```

## Atribuição de dados

Os dados de levantamento de solos são informações públicas publicadas pelo U.S. Department of Agriculture, Natural Resources Conservation Service (USDA NRCS SSURGO). Cada banco de dados construído armazena o crédito solicitado pela agência em `layer_manifest.attribution`:

> U.S. Department of Agriculture, Natural Resources Conservation Service.

## Licença

Com licença dupla sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
