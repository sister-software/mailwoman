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
