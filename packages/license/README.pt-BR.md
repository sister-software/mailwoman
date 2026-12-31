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

# @mailwoman/license

Avalia quais operações as licenças de dados geoespaciais de terceiros permitem, resume as obrigações de expressões SPDX e trabalha com tokens de licença da plataforma Mailwoman, concessões de treinamento e manifestos de proveniência de modelos — com `zod` como única dependência em tempo de execução.

## Instalação

```sh
npm install @mailwoman/license
```

## Início rápido

```ts
import { LicenseAction } from "@mailwoman/license/actions"
import { summarizeLicense } from "@mailwoman/license/obligations"
import { evaluateLicense } from "@mailwoman/license/tree"

summarizeLicense("ODbL-1.0 AND CC-BY-4.0").obligations
// ["attribution", "share_alike"]

const verdict = evaluateLicense(
	{ action: LicenseAction.Ingest, offering: null, sources: [{ source: "example", licenseID: "example-license" }] },
	{ licenses: [] }
)
// { verdict: "unknown", sources: [{ problems: ['license "example-license" is not declared in the register'], … }], … }
```

## Principais módulos

Passe seu próprio registro de fontes e decisões de licença para o avaliador. Os subcaminhos separam as regras de direitos de dados do licenciamento de produto:

- **Direitos de dados e SPDX** — `decision`, `operations`, `actions`, `tree`, `obligations`, `expression`, `record`, `policy`, `admission`, `reservation`, `refusals`, `mixed` e `quote` (incluindo `quoteRow()` para redação segura de linhas em logs e documentação).
- **Dados de licença do produto** — `product/token`, `product/trust`, `product/entitlement`, `product/provenance`, `product/agreement`, `product/plans`, `product/expiry` e `product/dates` definem a chave de plataforma `mwl1`, a concessão de treinamento `mwt1`, o registro de confiança e os esquemas de proveniência de `TRAINING.json`.

Os resumos de licenças são um auxílio técnico e não constituem aconselhamento jurídico.

## Licença

Duplamente licenciado sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
