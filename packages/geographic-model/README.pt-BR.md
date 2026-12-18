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
