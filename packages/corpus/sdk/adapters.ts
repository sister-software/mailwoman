// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Adapter registry bootstrap.
 *
 *   The module registers every built-in adapter with `defaultAdapterRegistry` when loaded.
 *   The CLI (`commands/corpus/list.tsx`, `commands/corpus/run.tsx`) imports it once at startup.
 *
 *   Each adapter has its own directory, and the publisher decides which parent it sits under.
 *   An adapter reading one country's publisher lives under that country,
 *   at `lib/<iso2>/adapters/<id>/`: G-NAF under `au`, Digitaal Vlaanderen under `be`,
 *   ČÚZK under `cz`, Klimadatastyrelsen under `dk`, Maa- ja Ruumiamet under `ee`,
 *   Ryhti under `fi`, BAN, FINESS and the Annuaire de l'éducation under `fr`,
 *   ANAC under `it`, the Administration du cadastre et de la topographie under `lu`,
 *   the State Address Register under `lv`, Kartverket's Matrikkelen under `no`, EMUiA under
 *   `pl`, Romania's school network under `ro`, and the FCC and USGov readers under `us`.
 *
 *   A national publisher stays there even when its own files cover that state's
 *   dependencies, because the publisher is what the adapter reads: BAN covers France
 *   and ten overseas jurisdictions, Matrikkelen covers Norway and Svalbard,
 *   and Ryhti's one national file covers Åland beside the Finnish mainland.
 *
 *   Flanders is the counter-case.
 *   Its adapter sits under `be` and covers the Flemish Region only, because Brussels
 *   and Wallonia publish the INSPIRE theme through their own services,
 *   so Belgium needs three adapters rather than one.
 *
 *   Spain needs four, for the same reason.
 *   `es-catastro` reads the Dirección General del Catastro's 52 provinces.
 *
 *   `es-bizkaia`, `es-gipuzkoa` and `es-navarra` read the foral cadastres.
 *   Those cadastres state their own terms.
 *   The national feed links them rather than serving them.
 *
 *   An adapter reading a publisher that's not any one country's lives here, at `lib/adapters/<id>/`.
 *   That's the aggregators, `./openaddresses/`, `./osm/`, `./overture/`,
 *   `./geonames/` and `./wof/`, plus `./po-box/`.
 *
 *   A new adapter joins the `BUILTIN_ADAPTERS` list below.
 *   A test that needs a pristine registry constructs its own `InMemoryAdapterRegistry`
 *   rather than mutating the default.
 *
 *   The WOF adapters keep their canonical ids, `wof-admin` and `wof-postalcode`,
 *   so existing `mailwoman corpus build` callsites continue to work.
 *   `./wof/admin/json/` and `./wof/postalcode-json/` hold the implementations.
 */

import { defaultAdapterRegistry } from "#adapters/registry"
import { cordisAdapter } from "#sdk/adapters/cordis/adapter"
import { geonamesAdapter } from "#sdk/adapters/geonames/adapter"
import { geonamesFeaturesAdapter } from "#sdk/adapters/geonames/features/adapter"
import { geonamesPostalAdapter } from "#sdk/adapters/geonames/postal/adapter"
import { gleifAdapter } from "#sdk/adapters/gleif/adapter"
import { openaddressesAdapter } from "#sdk/adapters/openaddresses/adapter"
import { osmAdapter } from "#sdk/adapters/osm/adapter"
import { overtureAdapter } from "#sdk/adapters/overture/adapter"
import { overturePlacesINAdapter } from "#sdk/adapters/overture/places-in/adapter"
import { wofAdminAdapter } from "#sdk/adapters/wof/admin/json/adapter"
import { wofPostalcodeAdapter } from "#sdk/adapters/wof/postalcode-json/adapter"
import { auACNCRegisterAdapter } from "#sdk/au/adapters/acnc-register/adapter"
import { gnafAdapter } from "#sdk/au/adapters/gnaf/adapter"
import { azerbaijanPlacesAdapter } from "#sdk/az/adapters/opendata/adapter"
import { brusselsAdapter } from "#sdk/be/adapters/brussels/adapter"
import { vlaanderenAdapter } from "#sdk/be/adapters/vlaanderen/adapter"
import { wallonieAdapter } from "#sdk/be/adapters/wallonie/adapter"
import { gbpaAdapter } from "#sdk/bs/adapters/gbpa/adapter"
import { czCuzkAdapter } from "#sdk/cz/adapters/cuzk/adapter"
import { dkInspireAdapter } from "#sdk/dk/adapters/inspire/adapter"
import { adsAdapter } from "#sdk/ee/adapters/ads/adapter"
import { esBizkaiaAdapter } from "#sdk/es/adapters/bizkaia/adapter"
import { esCatastroAdapter } from "#sdk/es/adapters/catastro/adapter"
import { esGipuzkoaAdapter } from "#sdk/es/adapters/gipuzkoa/adapter"
import { esNavarraAdapter } from "#sdk/es/adapters/navarra/adapter"
import { esSanidadCentrosAPAdapter } from "#sdk/es/adapters/sanidad-centros-ap/adapter"
import { ryhtiAdapter } from "#sdk/fi/adapters/ryhti/adapter"
import { adressurFaroeAdapter } from "#sdk/fo/adapters/adressur/adapter"
import { annuaireEducationAdapter } from "#sdk/fr/adapters/annuaire-education/adapter"
import { banAdapter } from "#sdk/fr/adapters/ban/adapter"
import { finessAdapter } from "#sdk/fr/adapters/finess/adapter"
import { laPostePoincontAdapter } from "#sdk/fr/adapters/laposte-poincont/adapter"
import { gbOSOpenAdapter } from "#sdk/gb/adapters/os-open/adapter"
import { guamAddressPointsAdapter } from "#sdk/gu/adapters/bsp/adapter"
import { isleOfManLandRegistryAdapter } from "#sdk/im/adapters/land-registry/adapter"
import { itANACAdapter } from "#sdk/it/adapters/anac/adapter"
import { itMIURScuoleAdapter } from "#sdk/it/adapters/miur-scuole/adapter"
import { llvLiechtensteinAdapter } from "#sdk/li/adapters/llv/adapter"
import { bdAdressesAdapter } from "#sdk/lu/adapters/bd-adresses/adapter"
import { varisAdapter } from "#sdk/lv/adapters/varis/adapter"
import { optNCAgencesAdapter } from "#sdk/nc/adapters/opt-nc/adapter"
import { nlKadasterAdapter } from "#sdk/nl/adapters/kadaster/adapter"
import { matrikkelenAdapter } from "#sdk/no/adapters/matrikkelen/adapter"
import { nzCharitiesRegisterAdapter } from "#sdk/nz/adapters/charities-register/adapter"
import { emuiaAdapter } from "#sdk/pl/adapters/emuia/adapter"
import { reteaScolaraAdapter } from "#sdk/ro/adapters/retea-scolara/adapter"
import { skInspireAdapter } from "#sdk/sk/adapters/inspire/adapter"
import { fccBdcAdapter } from "#sdk/us/adapters/fcc-bdc/adapter"
import { stateHiSchoolsAdapter } from "#sdk/us/adapters/state/hi-schools/adapter"
import { stateIaContractorsAdapter } from "#sdk/us/adapters/state/ia-contractors/adapter"
import { stateNyNotariesAdapter } from "#sdk/us/adapters/state/ny-notaries/adapter"
import { stateTxNotariesAdapter } from "#sdk/us/adapters/state/tx-notaries/adapter"
import { tigerAdapter } from "#sdk/us/adapters/tiger/adapter"
import { usgovHrsaFqhcAdapter } from "#sdk/us/adapters/usgov/hrsa-fqhc/adapter"
import { usgovImlsPlsAdapter } from "#sdk/us/adapters/usgov/imls-pls/adapter"
import { USGovIRSBMFAdapter } from "#sdk/us/adapters/usgov/irs-bmf/adapter"
import { usgovNADAdapter } from "#sdk/us/adapters/usgov/nad/adapter"
import { usgovNPPESAdapter } from "#sdk/us/adapters/usgov/nppes/adapter"
import { usgovUSGSStructuresAdapter } from "#sdk/us/adapters/usgov/usgs-structures/adapter"
import { ideUruguayAdapter } from "#sdk/uy/adapters/ide/adapter"
import type { CorpusAdapter } from "#types"

/**
 * Built-in adapters.
 *
 * Order matters, because `corpus build` iterates this list to drive every adapter in turn.
 * The order runs coarse-first (admin, then postcode), then street-level
 * (BAN FR, tiger US, OpenAddresses global), then adversarial-source (FCC BDC US, HRSA fqhc US).
 *
 * The `usgov-samhsa-treatment-locator` adapter is intentionally absent from this list.
 * The samhsa Open Data Foundry bulk CSV it was written against is no longer publicly distributed.
 *
 * Its factory and export remain available so an operator who obtains a compatible CSV can hand-register it.
 * Re-add it here once a stable public source returns.
 */
export const BUILTIN_ADAPTERS: readonly CorpusAdapter[] = [
	wofAdminAdapter,
	wofPostalcodeAdapter,
	geonamesAdapter,
	geonamesFeaturesAdapter,
	geonamesPostalAdapter,
	banAdapter,
	matrikkelenAdapter,
	ryhtiAdapter,
	ideUruguayAdapter,
	llvLiechtensteinAdapter,
	adressurFaroeAdapter,
	isleOfManLandRegistryAdapter,
	gbpaAdapter,
	azerbaijanPlacesAdapter,
	guamAddressPointsAdapter,
	czCuzkAdapter,
	dkInspireAdapter,
	adsAdapter,
	emuiaAdapter,
	vlaanderenAdapter,
	wallonieAdapter,
	brusselsAdapter,
	nlKadasterAdapter,
	bdAdressesAdapter,
	skInspireAdapter,
	esCatastroAdapter,
	esBizkaiaAdapter,
	esGipuzkoaAdapter,
	esNavarraAdapter,
	gbOSOpenAdapter,
	tigerAdapter,
	openaddressesAdapter,
	overtureAdapter,
	overturePlacesINAdapter,
	osmAdapter,
	gnafAdapter,
	fccBdcAdapter,
	usgovHrsaFqhcAdapter,
	usgovNPPESAdapter,
	usgovNADAdapter,
	usgovImlsPlsAdapter,
	USGovIRSBMFAdapter,
	usgovUSGSStructuresAdapter,
	stateIaContractorsAdapter,
	stateTxNotariesAdapter,
	stateNyNotariesAdapter,
	stateHiSchoolsAdapter,
	itANACAdapter,
	reteaScolaraAdapter,
	cordisAdapter,
	varisAdapter,
	finessAdapter,
	annuaireEducationAdapter,
	laPostePoincontAdapter,
	optNCAgencesAdapter,
	esSanidadCentrosAPAdapter,
	itMIURScuoleAdapter,
	auACNCRegisterAdapter,
	nzCharitiesRegisterAdapter,
	gleifAdapter,
]

for (const adapter of BUILTIN_ADAPTERS) {
	if (!defaultAdapterRegistry.get(adapter.id)) {
		defaultAdapterRegistry.register(adapter)
	}
}

export { defaultAdapterRegistry } from "#adapters/registry"

export { BAN_ADAPTER_ID, banAdapter } from "#sdk/fr/adapters/ban/adapter"
export { MATRIKKELEN_ADAPTER_ID, matrikkelenAdapter } from "#sdk/no/adapters/matrikkelen/adapter"
export { FCC_BDC_ADAPTER_ID, FCC_BDC_DEFAULT_LICENSE, fccBdcAdapter } from "#sdk/us/adapters/fcc-bdc/adapter"

export {
	GEONAMES_POSTAL_ADAPTER_ID,
	GEONAMES_POSTAL_DEFAULT_LICENSE,
	geonamesPostalAdapter,
} from "#sdk/adapters/geonames/postal/adapter"

export { GEONAMES_ADAPTER_ID, GEONAMES_DEFAULT_LICENSE, geonamesAdapter } from "#sdk/adapters/geonames/adapter"
export { GEONAMES_FEATURES_ADAPTER_ID, geonamesFeaturesAdapter } from "#sdk/adapters/geonames/features/adapter"

export {
	OPENADDRESSES_ADAPTER_ID,
	OPENADDRESSES_DEFAULT_LICENSE,
	openaddressesAdapter,
} from "#sdk/adapters/openaddresses/adapter"

export {
	STATE_HI_SCHOOLS_ADAPTER_ID,
	STATE_HI_SCHOOLS_DEFAULT_LICENSE,
	stateHiSchoolsAdapter,
} from "#sdk/us/adapters/state/hi-schools/adapter"

export {
	STATE_IA_CONTRACTORS_ADAPTER_ID,
	STATE_IA_CONTRACTORS_DEFAULT_LICENSE,
	stateIaContractorsAdapter,
} from "#sdk/us/adapters/state/ia-contractors/adapter"

export {
	STATE_NY_NOTARIES_ADAPTER_ID,
	STATE_NY_NOTARIES_DEFAULT_LICENSE,
	stateNyNotariesAdapter,
} from "#sdk/us/adapters/state/ny-notaries/adapter"

export {
	STATE_TX_NOTARIES_ADAPTER_ID,
	STATE_TX_NOTARIES_DEFAULT_LICENSE,
	stateTxNotariesAdapter,
} from "#sdk/us/adapters/state/tx-notaries/adapter"

export { TIGER_ADAPTER_ID, TIGER_DEFAULT_LICENSE, tigerAdapter } from "#sdk/us/adapters/tiger/adapter"

export {
	USGOV_HRSA_FQHC_ADAPTER_ID,
	USGOV_HRSA_FQHC_DEFAULT_LICENSE,
	usgovHrsaFqhcAdapter,
} from "#sdk/us/adapters/usgov/hrsa-fqhc/adapter"

export {
	USGOV_IMLS_PLS_ADAPTER_ID,
	USGOV_IMLS_PLS_DEFAULT_LICENSE,
	usgovImlsPlsAdapter,
} from "#sdk/us/adapters/usgov/imls-pls/adapter"

export {
	USGOV_IRS_BMF_ADAPTER_ID,
	USGOV_IRS_BMF_DEFAULT_LICENSE,
	USGovIRSBMFAdapter,
} from "#sdk/us/adapters/usgov/irs-bmf/adapter"

export { USGOV_NAD_ADAPTER_ID } from "#us/adapters/usgov/nad/address-key"
export { USGOV_NAD_DEFAULT_LICENSE, usgovNADAdapter } from "#sdk/us/adapters/usgov/nad/adapter"

export {
	USGOV_NPPES_ADAPTER_ID,
	USGOV_NPPES_DEFAULT_LICENSE,
	usgovNPPESAdapter,
} from "#sdk/us/adapters/usgov/nppes/adapter"

export {
	USGOV_SAMHSA_ADAPTER_ID,
	USGOV_SAMHSA_DEFAULT_LICENSE,
	usgovSamhsaTreatmentLocatorAdapter,
} from "#sdk/us/adapters/usgov/samhsa-treatment-locator/adapter"

export {
	USGOV_USGS_STRUCTURES_ADAPTER_ID,
	USGOV_USGS_STRUCTURES_DEFAULT_LICENSE,
	usgovUSGSStructuresAdapter,
} from "#sdk/us/adapters/usgov/usgs-structures/adapter"

export { WOF_ADMIN_ADAPTER_ID, wofAdminAdapter } from "#sdk/adapters/wof/admin/json/adapter"
export { WOF_POSTALCODE_ADAPTER_ID, wofPostalcodeAdapter } from "#sdk/adapters/wof/postalcode-json/adapter"
