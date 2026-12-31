// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Pipeline explorer components, visualizers, hooks and interfaces.
 */

export { About } from "./common/About.tsx"
export { AddressRibbonEditor } from "./pipeline/AddressRibbonEditor.tsx"
export type { AddressRibbonAnnotations, AddressRibbonEditorProps } from "./pipeline/AddressRibbonEditor.tsx"
export { FailureDiagnostic } from "./pipeline/FailureDiagnostic.tsx"
export type { FailureDiagnosticProps } from "./pipeline/FailureDiagnostic.tsx"
export { SpanHighlight } from "./pipeline/SpanHighlight.tsx"
export type { SpanHighlightProps } from "./pipeline/SpanHighlight.tsx"
export { TimingPanel } from "./pipeline/TimingPanel.tsx"
export type { TimingPanelProps } from "./pipeline/TimingPanel.tsx"
export { TreeView } from "./pipeline/TreeView.tsx"
export type { TreeViewProps } from "./pipeline/TreeView.tsx"
export { ViterbiTrellis } from "./pipeline/ViterbiTrellis.tsx"
export type { ViterbiTrellisProps } from "./pipeline/ViterbiTrellis.tsx"
export { VerticalDecodeFlow } from "./pipeline/viterbi/VerticalDecodeFlow.tsx"
export type { VerticalDecodeFlowProps } from "./pipeline/viterbi/VerticalDecodeFlow.tsx"
export type { ViterbiTrellisPiece, ViterbiTrellisTrace } from "#pipeline/viterbi/engine"

export { CandidatePicker } from "./pipeline/CandidatePicker.tsx"
export type { CandidatePickerProps } from "./pipeline/CandidatePicker.tsx"
export { ComponentTable } from "./pipeline/ComponentTable.tsx"
export type { ComponentTableProps } from "./pipeline/ComponentTable.tsx"
export { ConfidenceCell } from "./pipeline/ConfidenceCell.tsx"
export type { ConfidenceCellProps } from "./pipeline/ConfidenceCell.tsx"
export { buildParsePayload } from "#pipeline/copy"
export { PIPELINE_DEFAULT_ADDRESS, PIPELINE_PRESETS } from "#pipeline/presets"
export { PipelineExplorer } from "./pipeline/PipelineExplorer.tsx"
export type { PipelineExplorerProps } from "./pipeline/PipelineExplorer.tsx"
export { QueryForm } from "./pipeline/QueryForm.tsx"
export type { QueryFormProps } from "./pipeline/QueryForm.tsx"
export { ResolvedPlace } from "./pipeline/ResolvedPlace.tsx"
export type { ResolvedPlaceProps } from "./pipeline/ResolvedPlace.tsx"

export type { PipelineLoadingState, PipelinePanels, PipelineRuntime } from "#pipeline/types"

export { useParsePipeline } from "#pipeline/useParsePipeline"
export type { UseParsePipeline, UseParsePipelineOptions } from "#pipeline/useParsePipeline"
