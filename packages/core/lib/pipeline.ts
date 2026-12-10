// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Runtime pipeline coordinator — see `stages.md` for the full interface.
 */

export {
	COARSE_PLACER_ANCHOR_WEIGHT,
	HARD_PLACE_COUNTRY_SAFELIST,
	hardCountryFor,
	STREET_CONTEXT_POSITIVE_SCALE,
	NUMBERED_MORPHOLOGY_OPTS,
	streetContextRequirementFor,
	isBareLocalityTree,
	isBarePostcodeTree,
	runPipeline,
} from "#pipeline/runtime-pipeline"

export { DEFAULT_DOMINANT_MINIMUM_SHARE, deriveFocusHints, focusToBounds } from "#pipeline/focus"
export type { DerivedFocusHints } from "#pipeline/focus"

export { EMPTY_SPAN_PROPOSER_LEXICON, proposeSpans } from "#pipeline/span-proposer"
export type { ProposedSpan, ProposedSpanKind, SpanProposerLexicon } from "#pipeline/span-proposer"

export {
	CASE_NORMALIZATIONS,
	caseNormalizationOf,
	ChannelPinSchema,
	ChannelPinsSchema,
	DEFAULT_CASE_NORMALIZATION,
	deriveInputMode,
	InputModeSchema,
	InputModeSelectionSchema,
	POIIntentSchema,
	POIQueryResultSchema,
	POIResultSchema,
	POIScopeConstraintSetSchema,
	POISearchMetadataSchema,
	POISearchScopeDescriptorSchema,
	POISearchScopeSchema,
	POISpatialRelationSchema,
	QueryIntentCode,
	QueryIntentCodeSchema,
	QueryIntentMarkerSchema,
	QueryKindSchema,
	ScopeMobility,
	ScopeMobilitySchema,
	SOFT_CHANNEL_NAMES,
	WORD_CONSISTENCY_SHIP_DEFAULT,
} from "#pipeline/types"

export type {
	AddressClassifier,
	CaseNormalization,
	ChannelPin,
	ChannelPins,
	ClassifierOpts,
	AnchorRegionAncestor,
	AnchorRegionLookupLike,
	FocusHintPolicy,
	FocusPlaceShare,
	FSTMatcherLike,
	InputMode,
	InputModeSelection,
	LocaleDetector,
	LocaleHint,
	PhraseGrouper,
	PhraseKind,
	PhraseProposal,
	PipelineFocus,
	PipelineOpts,
	PipelineTiming,
	PlacetypePairSelection,
	POIIntent,
	POIQueryResult,
	POIResult,
	POIScopeConstraintSet,
	POISearchMetadata,
	POISearchScope,
	POISearchScopeDescriptor,
	POISpatialRelation,
	QueryIntentMarker,
	QueryKind,
	QueryKindResult,
	QueryShapeLite,
	RuntimePipelineStages,
	SoftChannelName,
	StageSource,
	UserLocation,
	VenueHeadLexiconLike,
	VenueHeadPriorOpts,
	VenueHeadStage,
	WordConsistencyOpts,
	WordConsistencySetting,
} from "#pipeline/types"

export type { MachinePreferences } from "#pipeline/preferences"
export type { PipelineResult } from "#pipeline/result"

export { queryShapeMask } from "#pipeline/mask"

export {
	DEFAULT_MASK_PROFILE_MAX_MASKS,
	DEFAULT_MASK_PROFILE_MAX_TAIL_HASHES,
	MASK_PROFILE_HISTOGRAM_BUCKETS,
	MASK_PROFILE_HISTOGRAM_UPPER_BOUNDS_MS,
	MASK_PROFILE_MAX_LABEL_SEQUENCES,
	MaskProfile,
	mergeMaskProfileSnapshots,
	UNMASKED_SHAPE_KEY,
} from "#pipeline/mask/profile"

export type {
	MaskProfileEntry,
	MaskProfileLabelSequenceCount,
	MaskProfileOptions,
	MaskProfileRecordInput,
	MaskProfileShapeGeneration,
	MaskProfileSnapshot,
	MaskProfileStageTiming,
} from "#pipeline/mask/profile"

export { createRequestContext, recordFault, runStage, runStages, StageID, treeRewriteStage } from "#pipeline/stage"

export type {
	PipelineFault,
	PipelineFaultStage,
	PipelineStage,
	RequestContext,
	StageRecord,
	TreeRewriteRecord,
} from "#pipeline/stage"
