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

# @mailwoman/flood

Consulte as designações do Flood Map for Planning da Environment Agency para a Inglaterra com precisão em nível de telhado. Este pacote oferece um leitor SQLite rápido indexado com H3 sobre polígonos oficiais sem simplificação e o pipeline de construção para `flood.db`.

## Instalação

```sh
npm install @mailwoman/flood
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

```ts
import { FloodZoneLookup } from "@mailwoman/flood"

using lookup = new FloodZoneLookup({
	databasePath: "/path/to/flood.db",
})

const reading = lookup.lookup(51.5007, -0.1246)
console.log(reading.kind, reading.zoneCode, reading.definition?.label)
```

## Leituras

O leitor mantém rigorosamente separadas zonas designadas, ausências designadas e territórios não mapeados:

| Tipo                 | Significado                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| `designated`         | A Environment Agency atribui `FZ2` ou `FZ3` nesta coordenada, verificada contra anéis sem simplificação.        |
| `designated_absence` | O ponto está dentro da área mapeada da Inglaterra fora de `FZ2` e `FZ3` (Flood Zone 1).                         |
| `unknown`            | O ponto está fora da área de cobertura da Inglaterra (por exemplo, País de Gales, Escócia ou Irlanda do Norte). |

Cada leitura é uma declaração sobre o mapa da autoridade, e não uma avaliação individual de risco de um imóvel. A Flood Zone 1 não faz afirmações sobre águas superficiais, lençol freático, falhas na rede de esgoto ou risco residual atrás de defesas contra enchentes. Cada leitura inclui os limites declarados pela autoridade em `reading.limits`.

## Construir o banco de dados

Instale uma única vez a grade de datum UK OSTN15 para que a reprojeção de OSGB36 para WGS84 mantenha precisão métrica e, em seguida, construa e verifique contra o serviço OGC API Features da Environment Agency usando a CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build flood --verify
```

## Atribuição de dados

Os dados do Flood Map for Planning e o limite da Inglaterra do Office for National Statistics são publicados sob a Open Government Licence v3.0. Toda redistribuição ou exibição pública de resultados de `flood.db` deve incluir ambos os créditos:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

> Contains National Statistics data © Crown copyright and database right 2025. Contains OS data © Crown copyright and database right 2025.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
