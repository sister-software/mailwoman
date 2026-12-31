/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Standalone release-verdict certificate verifier executable (`mw-verify-verdict`).
  Reads a `ReleaseVerdict` JSON document on stdin (or from a file path argument),
  re-verifies all discrete bounds, provenance admissions, digest pins, and global
  prerequisites using exact base-10 arithmetic, and exits 0 on valid verification
  or 1 on any tamper or policy violation.
-/

import Lean.Data.Json
import Formal.Eval.Certificate

open Lean
open Formal.Eval
open Formal.Eval.Certificate

private def parseDecimalOpt (j : Json) (field : String) : Except String (Option Decimal) :=
  match j.getObjVal? field with
  | .error _ => pure none
  | .ok .null => pure none
  | .ok (.num n) => pure (some { mantissa := n.mantissa, exponent := n.exponent })
  | .ok _ => .error s!"{field}: expected JSON number or null"

private def parseOutcomeStr (s : String) : Except String ReleaseOutcome :=
  match s with
  | "pass" => pure .pass
  | "fail" => pure .fail
  | "insufficient_evidence" => pure .insufficient_evidence
  | _ => .error s!"unknown ReleaseOutcome: {s}"

private def outcomeToStr : ReleaseOutcome → String
  | .pass => "pass"
  | .fail => "fail"
  | .insufficient_evidence => "insufficient_evidence"

private def parseProvenanceStr (s : String) : Except String HeldoutProvenance :=
  match s with
  | "verified_unseen" => pure .verified_unseen
  | "unseen_by_candidate" => pure .unseen_by_candidate
  | "known_overlap" => pure .known_overlap
  | "unknown" => pure .unknown
  | _ => .error s!"unknown HeldoutProvenance: {s}"

private def parseCheckKindStr (s : String) : Except String CheckKind :=
  match s with
  | "minimum" => pure .minimum
  | "max_loss" => pure .max_loss
  | "objective" => pure .objective
  | _ => .error s!"unknown check kind: {s}"

private def isOutcomeExplanationReason (s : String) : Bool :=
  (s.startsWith "upper bound " && (s.splitOn " is below ").length > 1) ||
  (s.startsWith "interval [" && (s.splitOn "] crosses ").length > 1)

private def parseCheckCertificate (j : Json) : Except String CheckCertificate := do
  let id ← (← j.getObjVal? "id").getStr?
  let checkKind ← parseCheckKindStr (← (← j.getObjVal? "check").getStr?)
  let threshold ← parseDecimalOpt j "threshold"
  let admittedArr ← (← j.getObjVal? "admitted").getArr?
  let admitted ← admittedArr.toList.mapM fun x => do parseProvenanceStr (← x.getStr?)
  let rows ← (← j.getObjVal? "rows").getNat?
  let groups ← (← j.getObjVal? "groups").getNat?
  let estimate ← parseDecimalOpt j "estimate"
  let lower ← parseDecimalOpt j "lower"
  let upper ← parseDecimalOpt j "upper"
  let claimedOutcome ← parseOutcomeStr (← (← j.getObjVal? "outcome").getStr?)
  let reasonsArr ← (← j.getObjVal? "reasons").getArr?
  let reasons ← reasonsArr.toList.mapM Json.getStr?
  let priorReasonsEmpty :=
    match claimedOutcome with
    | .pass => reasons.isEmpty
    | _ => (reasons.filter (fun r => !isOutcomeExplanationReason r)).isEmpty
  pure {
    id := id
    checkKind := checkKind
    threshold := threshold
    admitted := admitted
    rows := rows
    groups := groups
    estimate := estimate
    lower := lower
    upper := upper
    claimedOutcome := claimedOutcome
    reasonsEmpty := priorReasonsEmpty
  }

private def parseCertificate (j : Json)
    (expectedPublishedSha expectedCandidateSha : Option String) : Except String ReleaseCertificate := do
  let specVersion ← (← j.getObjVal? "specVersion").getStr?
  let claimedOutcome ← parseOutcomeStr (← (← j.getObjVal? "outcome").getStr?)
  let reasonsArr ← (← j.getObjVal? "reasons").getArr?
  let reasons ← reasonsArr.toList.mapM Json.getStr?
  let vocabularyFails := reasons.any (fun r => (r.splitOn "gold edges at a character-class change").length > 1)
  let checksArr ← (← j.getObjVal? "checks").getArr?
  let checks ← checksArr.toList.mapM parseCheckCertificate
  let infObj ← j.getObjVal? "inference"
  let inferenceRule ← match infObj.getObjVal? "rule" with
    | .ok .null => pure none
    | .ok v => pure (some (← v.getStr?))
    | .error _ => pure none
  let rowsByLoc ← infObj.getObjVal? "rowsByWeightsLocale"
  let unrecordedLocaleRows ← match rowsByLoc.getObjVal? "unrecorded" with
    | .ok v => v.getNat?
    | .error _ => pure 0
  let statsObj ← j.getObjVal? "statistics"
  let confidenceLevel ← parseDecimalOpt statsObj "confidenceLevel"
  let percentile ← parseDecimalOpt statsObj "percentile"
  let rowsIndependent ← (← statsObj.getObjVal? "rowsIndependent").getBool?
  let grouping ← (← statsObj.getObjVal? "grouping").getStr?
  let artObj ← j.getObjVal? "artifacts"
  let publishedSha ← (← artObj.getObjVal? "published").getStr?
  let candidateSha ← (← artObj.getObjVal? "candidate").getStr?
  pure {
    specVersion := specVersion
    claimedOutcome := claimedOutcome
    globalReasonsEmpty := reasons.isEmpty
    vocabularyFails := vocabularyFails
    checks := checks
    inferenceRule := inferenceRule
    unrecordedLocaleRows := unrecordedLocaleRows
    confidenceLevel := confidenceLevel
    percentile := percentile
    rowsIndependent := rowsIndependent
    grouping := grouping
    publishedSha := publishedSha
    candidateSha := candidateSha
    expectedPublishedSha := expectedPublishedSha
    expectedCandidateSha := expectedCandidateSha
  }

private def parseFlags (args : List String)
    (file : Option String := none)
    (pubSha : Option String := none)
    (candSha : Option String := none) :
    Except String (Option String × Option String × Option String) :=
  match args with
  | [] => pure (file, pubSha, candSha)
  | "--published-sha" :: v :: rest =>
      if v.isEmpty then .error "--published-sha must not be empty"
      else parseFlags rest file (some v) candSha
  | "--candidate-sha" :: v :: rest =>
      if v.isEmpty then .error "--candidate-sha must not be empty"
      else parseFlags rest file pubSha (some v)
  | path :: rest =>
      if path.startsWith "--" then
        .error s!"unknown flag: {path}"
      else
        parseFlags rest (some path) pubSha candSha

def main (args : List String) : IO UInt32 := do
  let (fileOpt, pubSha, candSha) ← match parseFlags args with
    | .ok parsed => pure parsed
    | .error msg =>
        IO.println (Json.mkObj [("ok", toJson false), ("error", toJson msg)]).compress
        return 1
  let raw ← match fileOpt with
    | some path => IO.FS.readFile path
    | none => (← IO.getStdin).readToEnd
  let outcome : Except String ReleaseOutcome := do
    let parsed ← Json.parse raw
    let cert ← parseCertificate parsed pubSha candSha
    verifyReleaseCertificate cert
  match outcome with
  | .ok verdict =>
      IO.println (Json.mkObj [("ok", toJson true), ("outcome", toJson (outcomeToStr verdict))]).compress
      return 0
  | .error msg =>
      IO.println (Json.mkObj [("ok", toJson false), ("error", toJson msg)]).compress
      return 1
