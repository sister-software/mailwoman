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

# @mailwoman/filer

Resolva e faça referência cruzada de declarantes de banda larga e telecomunicações dos EUA entre FCC Registration Numbers (FRNs), IDs de declarante Form 499, IDs de provedor BDC e famílias de holdings corporativas em qualquer data.

## Instalação

```sh
npm install @mailwoman/filer
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

```ts
import { familyRollup, filerLookup, toFRN, type FilerDatabase } from "@mailwoman/filer"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient<FilerDatabase>("/path/to/filer.db", { readOnly: true })

const frn = toFRN("0001753557")

if (frn) {
	const result = await filerLookup(db, { frn, asOf: "2026-01-01" })
	console.log(result.identifiers, result.cluster, result.families)

	const families = await familyRollup(db, { nodeID: result.node.node_id, asOf: "2026-01-01" })
	console.log(families)
}
```

## Recursos

- **Consulta entre identificadores (`filerLookup`):** Consulta por correspondência exata de `frn`, `form499ID` ou `bdcProviderID`, retornando identificadores vinculados da mesma entidade, atributos mais recentes, clusters autoritativos e `primary_frn` derivado.
- **Separação entre vínculos autoritativos e inferidos:** Mantém os relacionamentos oficiais de mesma entidade do FCC Form 499 e BDC estritamente separados de vínculos inferidos por correspondência de nomes ou pelo SEC Exhibit 21 (`inferred_links`), sem jamais misturar os dois.
- **Escopo temporal `asOf`:** Avalia intervalos de validade semiabertos (`valid_from` até `valid_to`) em cada aresta e vínculo para que as consultas reconstruam o grafo exato de declarantes vigente em uma data histórica.
- **Consolidação de famílias corporativas (`familyRollup`):** Inspeciona relações de holding, controladora, subsidiária e gestão independentemente dos clusters de entidade, preservando cada nome de exibição de origem e a contagem de membros distintos.
- **Utilitários FRN com tipo marcado (`toFRN`, `isFRN`, `pickPrimaryFRN`):** Valida e preenche com zeros à esquerda FCC Registration Numbers de 10 dígitos e seleciona um FRN primário a partir de declarações Form 499 recentes.
- **SDK de construção de banco de dados (`@mailwoman/filer/sdk/*`):** Ingere registros de declarantes do FCC Form 499, listas de provedores BDC e divulgações SEC Exhibit 21 em uma tabela de correspondência SQLite `filer.db` selada e com rastreamento de proveniência.

## Atribuição de dados

Os registros de origem provêm de declarações públicas do governo dos EUA publicadas pela Federal Communications Commission (Form 499 Filer Database e Broadband Data Collection Provider List) e pela US Securities and Exchange Commission (EDGAR Exhibit 21).

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
