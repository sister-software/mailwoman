/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Canonical table exporter (`mw-formal-tables`): emits deterministic JSON for
  Mailwoman's Lean-verified enums and lookup tables so `formal-tables` can check
  that production TypeScript tables never drift from the proved specifications.
-/

import Lean.Data.Json
import Formal

open Lean
open Formal.Decoder
open Formal.License
open Formal.License.Spdx

private def allComponentTags : List ComponentTag :=
  [ .country, .region, .locality, .dependent_locality, .postcode, .subregion
  , .house_number, .street, .street_prefix, .street_prefix_particle, .street_suffix
  , .intersection_a, .intersection_b, .unit
  , .venue, .attention, .po_box
  , .cedex
  , .prefecture, .municipality, .district, .block, .sub_block, .building_number, .building_name
  , .locality_unit
  ]

private theorem allComponentTags_complete (t : ComponentTag) : t ∈ allComponentTags := by
  cases t <;> decide

private def allLicenseStates : List LicenseState :=
  [.active, .lapsed, .revoked, .review]

private theorem allLicenseStates_complete (s : LicenseState) : s ∈ allLicenseStates := by
  cases s <;> decide

private def allEmailStates : List EmailState :=
  [.pending, .sent, .failed]

private theorem allEmailStates_complete (s : EmailState) : s ∈ allEmailStates := by
  cases s <;> decide

private def allJobStates : List JobState :=
  [.running, .succeeded, .failed, .cancelled]

private theorem allJobStates_complete (s : JobState) : s ∈ allJobStates := by
  cases s <;> decide

private def licenseStateToString : LicenseState → String
  | .active => "active"
  | .lapsed => "lapsed"
  | .revoked => "revoked"
  | .review => "review"

private def emailStateToString : EmailState → String
  | .pending => "pending"
  | .sent => "sent"
  | .failed => "failed"

private def jobStateToString : JobState → String
  | .running => "running"
  | .succeeded => "succeeded"
  | .failed => "failed"
  | .cancelled => "cancelled"

private def obligationToString : Obligation → String
  | .attribution => "attribution"
  | .shareAlike => "share_alike"
  | .sourceOffer => "source_offer"
  | .useRestriction => "use_restriction"
  | .noticePassThrough => "notice_pass_through"
  | .indemnity => "indemnity"
  | .dataResidency => "data_residency"
  | .confidentiality => "confidentiality"
  | .deletionOnTermination => "deletion_on_termination"
  | .thirdPartySoftwareRestriction => "third_party_software_restriction"

private def knownLicenseIDs : List String :=
  [ "AGPL-3.0-only"
  , "AGPL-3.0-or-later"
  , "LicenseRef-Commercial"
  , "ODbL-1.0"
  , "ODC-By-1.0"
  , "CC-BY-SA-4.0"
  , "CC-BY-SA-3.0"
  , "CC-BY-SA-2.0"
  , "OGL-UK-3.0"
  , "CDLA-Permissive-2.0"
  , "CC-BY-4.0"
  , "CC0-1.0"
  , "PDDL-1.0"
  , "DL-DE-ZERO-2.0"
  , "DL-DE-BY-2.0"
  , "LicenseRef-USGov-Public-Domain"
  , "etalab-2.0"
  , "OGDL-Taiwan-1.0"
  , "LicenseRef-INEGI-Terms"
  , "LicenseRef-GEBCO-Operator-Election"
  , "LicenseRef-OurAirports-Public-Domain"
  , "LicenseRef-WhosOnFirst-Mixed"
  , "LicenseRef-KR-Juso-Coordinates-Domestic-Only"
  , "LicenseRef-UPU-POSTCODE-Proprietary"
  , "MIT"
  , "Apache-2.0"
  ]

private def containmentObj (parentFn : ComponentTag → List ComponentTag) : Json :=
  let entries := allComponentTags.filterMap fun t =>
    let ps := parentFn t
    if ps.isEmpty then none
    else some (t.toString, toJson (ps.map ComponentTag.toString))
  Json.mkObj entries

private def obligationsObj : Json :=
  let entries := knownLicenseIDs.filterMap fun id =>
    match knownObligations id with
    | none => none
    | some obs => some (id, toJson (obs.map obligationToString))
  Json.mkObj entries

private def buildTablesJson : Json :=
  Json.mkObj
    [ ("componentTags", toJson (allComponentTags.map ComponentTag.toString))
    , ("singletonTags", toJson ((allComponentTags.filter isSingletonTag).map ComponentTag.toString))
    , ("strictDependents", toJson ((allComponentTags.filter isStrictDependent).map ComponentTag.toString))
    , ("westernParents", containmentObj westernParentOf)
    , ("settlementParents", containmentObj settlementParentOf)
    , ("knownObligations", obligationsObj)
    , ("licenseStates", toJson (allLicenseStates.map licenseStateToString))
    , ("emailStates", toJson (allEmailStates.map emailStateToString))
    , ("jobStates", toJson (allJobStates.map jobStateToString))
    ]

def main : IO Unit := do
  let stdout ← IO.getStdout
  stdout.putStrLn (buildTablesJson.pretty 2)
  stdout.flush
