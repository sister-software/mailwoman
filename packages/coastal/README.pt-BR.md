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

# @mailwoman/coastal

Consulte o National Coastal Erosion Risk Mapping (NCERM) da Environment Agency para a Inglaterra em qualquer coordenada sob um cenário de gestão, horizonte temporal e margem climática escolhidos. Este pacote fornece um leitor SQLite rápido indexado por H3 e o pipeline de construção para `coastal-england.db`.

## Instalação

```sh
npm install @mailwoman/coastal
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

```ts
import { CoastalErosionLookup, DEFAULT_NCERM_SCENARIO } from "@mailwoman/coastal"

using lookup = new CoastalErosionLookup({
	databasePath: "/path/to/coastal-england.db",
})

const reading = lookup.lookup(50.7433, 0.2003, DEFAULT_NCERM_SCENARIO)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.distanceM, zone.defenceType, zone.policy)
	}
}

const instability = lookup.groundInstabilityAt(50.7433, 0.2003)
```

## Leituras e cenários

Cada consulta exige uma chave de cenário e retorna `designated` ou `unknown`. Chaves de cenário não reconhecidas lançam um erro para que um erro de digitação nunca se passe por um resultado vazio.

| Tipo         | Significado                                                                                          |
| ------------ | ---------------------------------------------------------------------------------------------------- |
| `designated` | Um ou mais polígonos oficiais de erosão para o cenário solicitado contêm a coordenada.               |
| `unknown`    | Nenhum polígono de erosão desse cenário contém o ponto. Esta leitura nunca afirma ausência de risco. |

O NCERM não publica uma área de extensão mapeada; portanto, esta camada não possui uma leitura `designated_absence`. Uma coordenada fora de qualquer polígono pode estar no interior ou em um trecho não mapeado do litoral.

Doze cenários abrangem três eixos, identificados sem o prefixo `NCERM_` (por exemplo `NFI_2055_0CC` ou `SMP_2105_95CC`, com `DEFAULT_NCERM_SCENARIO` definido como `NFI_2055_0CC`):

| Eixo               | Valores                                                                                |
| ------------------ | -------------------------------------------------------------------------------------- |
| Cenário de gestão  | `NFI` (sem intervenção futura) ou `SMP` (com Shoreline Management Plans implementados) |
| Horizonte temporal | `2055` (médio prazo) ou `2105` (longo prazo)                                           |
| Margem climática   | `0CC` (dias atuais), `70CC` (70º percentil do UKCP18 RCP8.5), `95CC` (95º percentil)   |

Os polígonos de instabilidade do solo descrevem um risco distinto, residem em sua própria tabela e são expostos apenas por meio de `groundInstabilityAt(latitude, longitude)`.

## Construir o banco de dados

Instale uma vez a grade de datum OSTN15 do Reino Unido para que a reprojeção de OSGB36 para WGS84 mantenha precisão métrica e, em seguida, construa e verifique em relação ao serviço OGC API Features da Environment Agency com a CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build coastal --verify
```

## Atribuição de dados

Os dados NCERM para a Inglaterra são publicados sob a Open Government Licence v3.0. Toda redistribuição ou exibição pública de resultados de `coastal-england.db` deve incluir este crédito:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

A Environment Agency afirma que os dados NCERM não podem fornecer detalhes para propriedades individuais e não fazem nenhuma declaração sobre inundações. Cada leitura inclui as limitações do produto da autoridade em `reading.limits`.

## Licença

Duplamente licenciado sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
