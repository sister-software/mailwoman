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
