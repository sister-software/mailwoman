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

# @mailwoman/geographic-model

Modele conceitos geográficos estáveis, affordances de atividades e mapeamentos de vocabulários externos com proveniência verificável — compilados em artefatos determinísticos de consulta O(1) que nunca misturam pesos de ranqueamento na sua semântica.

## Instalação

```sh
npm install @mailwoman/geographic-model
```

## Início rápido

Carregue o modelo compilado incluído no pacote e consulte conceitos, ancestrais e mapeamentos externos diretamente:

```ts
import { createGeographicModelIndex, toConceptID } from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

const model = await readCompiledGeographicModel()
const index = createGeographicModelIndex(model)

const pharmacy = toConceptID("pharmacy")
index.concept(pharmacy) // ConceptRecord
index.ancestorsOf(pharmacy) // ["establishment", "healthcare_facility", "place"]
index.derivedFactsAbout(pharmacy) // inherited and derived facts with full input provenance
```

## Esquema e compilador

Valide e compile seus próprios documentos de modelo geográfico sem percorrer grafos em tempo de consulta:

- `validateGeographicModelDocument(input)` e `parseGeographicModelDocument(input)` verificam estrutura, referências entre tabelas, ciclos `isA` e reciprocidade inversa, relatando cada problema com localizações JSONPath.
- `compileGeographicModel(input)` materializa fechamentos transitivos de herança `isA` e registra cada entrada que produziu cada fato derivado.
- `serializeCompiledModel(model)` gera JSON canônico, idêntico byte a byte, com chaves ordenadas por ponto de código.
- `loadGeographicModelDirectory(root)` de `@mailwoman/geographic-model/load` combina um diretório de arquivos fonte JSON em um único documento validado.

Conceitos definidos manualmente, observações de origem e fatos derivados usam tipos de identificadores com marcação (branded) separados e excluem campos numéricos de pontuação, mantendo o conhecimento de mundo separado dos modelos de ranqueamento aprendidos.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
