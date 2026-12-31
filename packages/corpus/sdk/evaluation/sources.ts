// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Every evaluation address source, in the order the evaluation-set builder reads them.
 *
 *   The four European and Australasian sources are no longer reserved for evaluation
 *   because each feeds the corpus adapter of the same id.
 *   `inNHPHospitalDirectorySource` (`in-health-1`) is reserved by choice for evaluation only.
 *
 *   Pass `--source <id>` to `heldout/fresh/build.run.ts` to freeze a collection from a reserved subset.
 */

import { auACNCRegisterSource } from "#sdk/au/evaluation/acnc-register"
import { esSanidadCentrosAPSource } from "#sdk/es/evaluation/sanidad-centros-ap"
import type { EvaluationSource } from "#sdk/evaluation/source"
import { inNHPHospitalDirectorySource } from "#sdk/in/evaluation/nhp-hospital-directory"
import { itMIURScuoleSource } from "#sdk/it/evaluation/miur-scuole"
import { nzCharitiesRegisterSource } from "#sdk/nz/evaluation/charities-register"

/**
 * The evaluation address sources that `heldout/fresh/build.ts` can freeze rows from.
 */
export const EVALUATION_SOURCES: readonly EvaluationSource[] = [
	esSanidadCentrosAPSource,
	itMIURScuoleSource,
	auACNCRegisterSource,
	nzCharitiesRegisterSource,
	inNHPHospitalDirectorySource,
]
