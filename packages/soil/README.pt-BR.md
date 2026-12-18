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
