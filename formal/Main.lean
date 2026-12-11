/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Native NDJSON differential oracle executable (`mw-formal-oracle`).
  Reads one JSON request per stdin line, executes the verified Lean 4 specification,
  and prints one JSON response per stdout line.
-/

import Lean.Data.Json
import Formal

open Lean
open Formal.Decoder
open Formal.Decoder.Viterbi
open Formal.Evidence
open Formal.Resolver
open Formal.License
open Formal.License.Entitlement
open Formal.Eval
open Formal.Eval.Certificate
open Formal.Text
open Formal.Text.ByteUnits

private def getField (j : Json) (name : String) : Except String Json :=
  j.getObjVal? name

private def getStrField (j : Json) (name : String) : Except String String := do
  (← getField j name).getStr?

private def getBoolField (j : Json) (name : String) : Except String Bool := do
  (← getField j name).getBool?

private def getNatField (j : Json) (name : String) : Except String Nat := do
  (← getField j name).getNat?

private def getIntField (j : Json) (name : String) : Except String Int := do
  (← getField j name).getInt?

private def getOptStrField (j : Json) (name : String) : Except String (Option String) := do
  match j.getObjVal? name with
  | .error _ => pure none
  | .ok .null => pure none
  | .ok v => pure (some (← v.getStr?))

private def getOptIntField (j : Json) (name : String) : Except String (Option Int) := do
  match j.getObjVal? name with
  | .error _ => pure none
  | .ok .null => pure none
  | .ok v => pure (some (← v.getInt?))

private def getStrListField (j : Json) (name : String) : Except String (List String) := do
  let arr ← (← getField j name).getArr?
  arr.toList.mapM Json.getStr?

private def parseBioLabel (s : String) : Except String BioLabel :=
  if s == "O" then
    pure .o
  else if s.startsWith "B-" then
    match ComponentTag.ofString? (s.drop 2).toString with
    | some t => pure (.b t)
    | none => .error s!"unknown tag in label: {s}"
  else if s.startsWith "I-" then
    match ComponentTag.ofString? (s.drop 2).toString with
    | some t => pure (.i t)
    | none => .error s!"unknown tag in label: {s}"
  else
    .error s!"invalid BIO label: {s}"

private def parseCoverageBasis (s : String) : Except String CoverageBasis :=
  match s with
  | "designated" => pure .designated
  | "surveyed" => pure .surveyed
  | "source_present" => pure .source_present
  | _ => .error s!"unknown CoverageBasis: {s}"

private def coverageBasisToString : CoverageBasis → String
  | .designated => "designated"
  | .surveyed => "surveyed"
  | .source_present => "source_present"

private def parseLicenseState (s : String) : Except String LicenseState :=
  match s with
  | "active" => pure .active
  | "lapsed" => pure .lapsed
  | "revoked" => pure .revoked
  | "review" => pure .review
  | _ => .error s!"unknown LicenseState: {s}"

private def licenseStateToString : LicenseState → String
  | .active => "active"
  | .lapsed => "lapsed"
  | .revoked => "revoked"
  | .review => "review"

private def publicLicenseStatusToString : PublicLicenseStatus → String
  | .active => "active"
  | .lapsed => "lapsed"
  | .revoked => "revoked"

private def parsePaymentState (s : String) : Except String PaymentState :=
  match s with
  | "past_due" => pure .past_due
  | "disputed" => pure .disputed
  | "dispute_won" => pure .dispute_won
  | "refunded" => pure .refunded
  | _ => .error s!"unknown PaymentState: {s}"

private def paymentStateToString : PaymentState → String
  | .past_due => "past_due"
  | .disputed => "disputed"
  | .dispute_won => "dispute_won"
  | .refunded => "refunded"

private def parseEmailState (s : String) : Except String EmailState :=
  match s with
  | "pending" => pure .pending
  | "sent" => pure .sent
  | "failed" => pure .failed
  | _ => .error s!"unknown EmailState: {s}"

private def emailStateToString : EmailState → String
  | .pending => "pending"
  | .sent => "sent"
  | .failed => "failed"

private def parseJobState (s : String) : Except String JobState :=
  match s with
  | "running" => pure .running
  | "succeeded" => pure .succeeded
  | "failed" => pure .failed
  | "cancelled" => pure .cancelled
  | _ => .error s!"unknown JobState: {s}"

private def jobStateToString : JobState → String
  | .running => "running"
  | .succeeded => "succeeded"
  | .failed => "failed"
  | .cancelled => "cancelled"

private def handleContainmentParents (req : Json) : Except String Json := do
  let modeStr ← getStrField req "mode"
  let mode ← match modeStr with
    | "western" => pure ContainmentMode.western
    | "settlement" => pure ContainmentMode.settlement
    | _ => .error s!"unknown containment mode: {modeStr}"
  let spansArr ← (← getField req "spans").getArr?
  let spans ← spansArr.toList.mapM fun sj => do
    let id ← getNatField sj "id"
    let tagStr ← getStrField sj "tag"
    let tag ← match ComponentTag.ofString? tagStr with
      | some t => pure t
      | none => .error s!"unknown ComponentTag: {tagStr}"
    let start ← getNatField sj "start"
    let stop ← getNatField sj "stop"
    pure ({ id := id, tag := tag, start := start, stop := stop } : Span)
  let out := spans.map fun sp =>
    let parentJson := match findParent mode sp spans with
      | none => Json.null
      | some p => toJson p.id
    let root := rootOf mode spans sp
    Json.mkObj [
      ("id", toJson sp.id),
      ("parentID", parentJson),
      ("rootID", toJson root.id)
    ]
  pure (Json.arr out.toArray)

private def handleCardinalityRepeats (req : Json) : Except String Json := do
  let piecesArr ← (← getField req "pieces").getArr?
  let pieces ← piecesArr.toList.mapM fun pj => do
    let labelStr ← getStrField pj "label"
    let label ← parseBioLabel labelStr
    let counted ← getBoolField pj "counted"
    pure ({ label := label, counted := counted } : LabeledPiece)
  let repeats := repeatsSingletonTag pieces
  let emitted := (emitSpanTags pieces).map ComponentTag.toString
  pure (Json.mkObj [
    ("repeats", toJson repeats),
    ("emittedTags", toJson emitted)
  ])

private def handleEvidenceRequireExclusion (req : Json) : Except String Json := do
  let layer ← getStrField req "layer"
  let source ← getStrField req "source"
  let vintage ← getStrField req "vintage"
  let h3Cell ← getNatField req "h3Cell"
  let cell : Option (Option CoverageBasis) ← match req.getObjVal? "cell" with
    | .error _ => pure none
    | .ok .null => pure none
    | .ok cj =>
        match cj.getObjVal? "basis" with
        | .error _ => pure (some none)
        | .ok .null => pure (some none)
        | .ok bj => pure (some (some (← parseCoverageBasis (← bj.getStr?))))
  let probeFold ← getStrField req "probeFold"
  let layerFold ← getStrField req "layerFold"
  let country ← getOptStrField req "country"
  let countries : Option (List String) ← match req.getObjVal? "countries" with
    | .error _ => pure none
    | .ok .null => pure none
    | .ok arrJson =>
        let arr ← arrJson.getArr?
        pure (some (← arr.toList.mapM Json.getStr?))
  let input : RequireExclusionInput := {
    layer := layer
    source := source
    vintage := vintage
    h3Cell := h3Cell
    cell := cell
    probeFold := probeFold
    layerFold := layerFold
    country := country
    countries := countries
  }
  match requireExclusionBasis input with
  | none => pure Json.null
  | some ex =>
      pure (Json.mkObj [
        ("source", toJson ex.source),
        ("vintage", toJson ex.vintage),
        ("scope", Json.mkObj [
          ("layer", toJson ex.scope.layer),
          ("h3Cell", toJson ex.scope.h3Cell),
          ("basis", toJson (coverageBasisToString ex.scope.basis)),
          ("fold", toJson ex.scope.fold)
        ])
      ])

private def handleResolverOutcomeSatisfies (req : Json) : Except String Json := do
  let requested ← getStrField req "requested"
  let member ← getStrField req "member"
  pure (toJson (outcomeSatisfies requested member))

private def handleResolverPartitionByOutcome (req : Json) : Except String Json := do
  let orderObj ← getField req "order"
  let hint ← getOptStrField orderObj "hint"
  let headOrder ← getStrListField orderObj "headOrder"
  let order : OutcomeOrder := { hint := hint, headOrder := headOrder }
  let posterior : Option (List (String × Int)) ← match req.getObjVal? "posterior" with
    | .error _ => pure none
    | .ok .null => pure none
    | .ok pj =>
        let pairs ← pj.getArr?
        let parsed ← pairs.toList.mapM fun pairJson => do
          let pairArr ← pairJson.getArr?
          if h : pairArr.size = 2 then
            let cc ← pairArr[0].getStr?
            let mass ← pairArr[1].getInt?
            pure (cc, mass)
          else
            .error "posterior entry must be [country, mass]"
        pure (some parsed)
  let rankedArr ← (← getField req "ranked").getArr?
  let ranked ← rankedArr.toList.mapM fun cj => do
    let id ← getStrField cj "id"
    let exactMatch ← getBoolField cj "exactMatch"
    let country ← getOptStrField cj "country"
    let contextAdmits ← getBoolField cj "contextAdmits"
    let layer ← getStrField cj "layer"
    let outcomes ← getStrListField cj "outcomes"
    let sitelinkProminence ← getOptIntField cj "sitelinkProminence"
    pure ({
      id := id
      exactMatch := exactMatch
      country := country
      contextAdmits := contextAdmits
      layer := layer
      outcomes := outcomes
      sitelinkProminence := sitelinkProminence
    } : Candidate)
  let result := partitionByOutcome ranked order posterior
  pure (Json.mkObj [
    ("ids", toJson (result.map (·.id))),
    ("conformanceKeys", toJson (result.map (fun c => conformanceKey c posterior)))
  ])

private def handleLicenseStep (req : Json) : Except String Json := do
  let state ← parseLicenseState (← getStrField req "state")
  let evObj ← getField req "event"
  let kind ← getStrField evObj "kind"
  let event ← match kind with
    | "subscription" =>
        let status ← getStrField evObj "status"
        let deleted ← getBoolField evObj "deleted"
        let graceUntil ← getOptStrField evObj "graceUntil"
        let today ← getStrField evObj "today"
        pure (LicenseEvent.subscription status deleted graceUntil today)
    | "payment-failed" => pure LicenseEvent.paymentFailed
    | "dispute-opened" => pure LicenseEvent.disputeOpened
    | "refund" =>
        let amount ← getIntField evObj "amount"
        let amountRefunded ← getIntField evObj "amountRefunded"
        pure (LicenseEvent.refund amount amountRefunded)
    | "correction" =>
        let toState ← parseLicenseState (← getStrField evObj "to")
        let paymentState ← match (← getOptStrField evObj "paymentState") with
          | none => pure none
          | some ps => pure (some (← parsePaymentState ps))
        pure (LicenseEvent.correction toState paymentState)
    | _ => .error s!"unknown LicenseEvent kind: {kind}"
  let step := licenseMachineTransition state event
  pure (Json.mkObj [
    ("next", toJson (licenseStateToString step.next)),
    ("publicStatus", toJson (publicLicenseStatusToString (publicLicenseStatus step.next))),
    ("subscriptionState", match step.record.subscriptionState with | none => Json.null | some s => toJson s),
    ("paymentState", match step.record.paymentState with | none => Json.null | some p => toJson (paymentStateToString p))
  ])

private def handleEmailStep (req : Json) : Except String Json := do
  let state ← parseEmailState (← getStrField req "state")
  let evObj ← getField req "event"
  let kind ← getStrField evObj "kind"
  let event ← match kind with
    | "sent" => pure (EmailEvent.sent (← getStrField evObj "messageID"))
    | "failed" => pure EmailEvent.failed
    | _ => .error s!"unknown EmailEvent kind: {kind}"
  let step := emailMachineTransition state event
  pure (Json.mkObj [
    ("next", toJson (emailStateToString step.next)),
    ("messageID", match step.messageID with | none => Json.null | some m => toJson m)
  ])

private def handleJobStep (req : Json) : Except String Json := do
  let state ← parseJobState (← getStrField req "state")
  let evObj ← getField req "event"
  let kind ← getStrField evObj "kind"
  let event ← match kind with
    | "close" =>
        let code ← getOptIntField evObj "code"
        let signal ← getOptStrField evObj "signal"
        pure (JobEvent.close code signal)
    | "error" => pure JobEvent.error
    | "cancel" => pure JobEvent.cancel
    | _ => .error s!"unknown JobEvent kind: {kind}"
  let next := jobMachineTransition state event
  pure (Json.mkObj [
    ("next", toJson (jobStateToString next))
  ])

private def parseIntArray (j : Json) : Except String (Array Int) := do
  let arr ← j.getArr?
  arr.mapM Json.getInt?

private def handleViterbiDecode (req : Json) : Except String Json := do
  let labels ← getStrListField req "labels"
  let emitRowsJson ← (← getField req "emissions").getArr?
  let emitRows ← emitRowsJson.toList.mapM parseIntArray
  let transRowsJson ← (← getField req "transitions").getArr?
  let transRows ← transRowsJson.mapM parseIntArray
  let startArr ← parseIntArray (← getField req "startTransitions")
  let endArr ← parseIntArray (← getField req "endTransitions")
  let numLabels := labels.length
  let emissions : List (Nat → Score) := emitRows.map fun row =>
    fun k =>
      match row[k]? with
      | some v => .val v
      | none => .bot
  let transitions : Nat → Nat → Score := fun i j =>
    match bioTransitionMask labels i j, transRows[i]? >>= (fun r => r[j]?) with
    | .val 0, some v => .val v
    | _, _ => .bot
  let startTrans : Nat → Score := fun k =>
    match bioStartMask labels k, startArr[k]? with
    | .val 0, some v => .val v
    | _, _ => .bot
  let endTrans : Nat → Score := fun k =>
    match endArr[k]? with
    | some v => .val v
    | none => .bot
  let res := viterbi numLabels emissions transitions startTrans endTrans
  let scoreJson := match res.score with
    | .bot => Json.null
    | .val x => toJson x
  pure (Json.mkObj [
    ("path", toJson res.path),
    ("score", scoreJson)
  ])

private def handleCalendarDateCheck (req : Json) : Except String Json := do
  let text ← getStrField req "text"
  match parseCalendarDate text with
  | none =>
      pure (Json.mkObj [
        ("valid", toJson false),
        ("expiryMs", Json.null)
      ])
  | some d =>
      pure (Json.mkObj [
        ("valid", toJson true),
        ("expiryMs", toJson (expiryInstantMs d))
      ])

private def refusalToString : EntitlementRefusal → String
  | .missing => "missing"
  | .notATrainingGrant => "not_a_training_grant"
  | .invalid => "invalid"
  | .unknownKey => "unknown_key"
  | .expired => "expired"
  | .notPermitted => "not_permitted"
  | .otherGrant => "other_grant"

private def parseGrantVerification (j : Json) : Except String GrantVerification := do
  let status ← getStrField j "status"
  match status with
  | "unknown_key" => pure .unknownKey
  | "invalid" => pure .invalid
  | "valid" | "expired" =>
      let payloadObj ← getField j "payload"
      let grant ← getStrField payloadObj "grant"
      let expires ← getStrField payloadObj "expires"
      let permStrs ← getStrListField payloadObj "permits"
      let perms := permStrs.filterMap fun s =>
        if s == "train" then some TrainingPermission.train
        else if s == "deploy" then some TrainingPermission.deploy
        else none
      let payload : TrainingGrantPayload := { grant := grant, permits := perms, expires := expires }
      if status == "valid" then pure (.valid payload) else pure (.expired payload)
  | _ => .error s!"unknown verification status: {status}"

private def admissionToJson : EntitlementAdmission → Json
  | .admitted _ => Json.mkObj [("admitted", toJson true), ("refusal", Json.null)]
  | .refused r => Json.mkObj [("admitted", toJson false), ("refusal", toJson (refusalToString r))]

private def handleEntitlementTraining (req : Json) : Except String Json := do
  let v ← parseGrantVerification (← getField req "verification")
  pure (admissionToJson (trainingAdmission v))

private def handleEntitlementDeployment (req : Json) : Except String Json := do
  let v ← parseGrantVerification (← getField req "verification")
  let grantID ← getStrField req "grantID"
  pure (admissionToJson (deploymentAdmission v grantID))

private def releaseOutcomeToString : ReleaseOutcome → String
  | .pass => "pass"
  | .fail => "fail"
  | .insufficient_evidence => "insufficient_evidence"

private def parseReleaseOutcome (s : String) : Except String ReleaseOutcome :=
  match s with
  | "pass" => pure .pass
  | "fail" => pure .fail
  | "insufficient_evidence" => pure .insufficient_evidence
  | _ => .error s!"unknown ReleaseOutcome: {s}"

private def handleVerdictDecideCheck (req : Json) : Except String Json := do
  let priorReasonsEmpty ← getBoolField req "priorReasonsEmpty"
  let threshold ← getOptIntField req "threshold"
  let lower ← getOptIntField req "lower"
  let upper ← getOptIntField req "upper"
  let estimate ← getOptIntField req "estimate"
  let res := decideCheckOutcome {
    priorReasonsEmpty := priorReasonsEmpty
    threshold := threshold
    lower := lower
    upper := upper
    estimate := estimate
  }
  pure (toJson (releaseOutcomeToString res))

private def handleVerdictAggregate (req : Json) : Except String Json := do
  let vocabularyFails ← getBoolField req "vocabularyFails"
  let globalReasonsEmpty ← getBoolField req "globalReasonsEmpty"
  let checkStrs ← getStrListField req "checks"
  let checks ← checkStrs.mapM parseReleaseOutcome
  pure (toJson (releaseOutcomeToString (aggregateVerdict vocabularyFails globalReasonsEmpty checks)))

private def handleTextRetargetSpan (req : Json) : Except String Json := do
  let editStart ← getNatField req "editStart"
  let editEnd ← getNatField req "editEnd"
  let replacementLen ← getNatField req "replacementLen"
  let start ← getNatField req "start"
  let stop ← getNatField req "stop"
  match retargetSpan editStart editEnd replacementLen { start := start, stop := stop } with
  | none => pure Json.null
  | some sp => pure (Json.mkObj [("start", toJson sp.start), ("stop", toJson sp.stop)])

private def parseCharKind (s : String) : Except String CharKind :=
  match s with
  | "space" => pure .space
  | "cjkSingle" => pure .cjkSingle
  | "digit" => pure .digit
  | "word" => pure .word
  | "single" => pure .single
  | _ => .error s!"unknown CharKind: {s}"

private def handleByteUnitsPredicates (req : Json) : Except String Json := do
  let cp ← getNatField req "codepoint"
  pure (Json.mkObj [
    ("isSpace", toJson (isUnicodeSpace cp)),
    ("isUnspacedCjk", toJson (isUnspacedCjkOrKana cp)),
    ("utf16Len", toJson (if cp > 0xFFFF then (2 : Nat) else 1))
  ])

private def handleByteUnitsSegment (req : Json) : Except String Json := do
  let cpsArr ← (← getField req "codepoints").getArr?
  let cps ← cpsArr.toList.mapM Json.getNat?
  let kindsArr ← (← getField req "kinds").getArr?
  let kinds ← kindsArr.toList.mapM fun x => do parseCharKind (← x.getStr?)
  if cps.length != kinds.length then
    .error "codepoints and kinds length mismatch"
  else
    let indexed := (cps.zip kinds).zipIdx
    let chars := indexed.map (fun ((cp, _), _) => Char.ofNat cp)
    let table := cps.zip kinds
    let classify : Char → CharKind := fun ch =>
      match table.find? (fun p => Char.ofNat p.1 == ch) with
      | some (_, k) => k
      | none => .single
    let units := segmentByKind classify chars
    pure (Json.arr (units.map fun u =>
      Json.mkObj [
        ("scalarStart", toJson u.scalarStart),
        ("scalarEnd", toJson u.scalarEnd),
        ("utf16Start", toJson u.utf16Start),
        ("utf16End", toJson u.utf16End)
      ]).toArray)

private def handleByteUnitsPack (req : Json) : Except String Json := do
  let rowsArr ← (← getField req "unitBytes").getArr?
  let unitBytes ← rowsArr.toList.mapM fun rowJson => do
    let arr ← rowJson.getArr?
    arr.toList.mapM fun bJson => do
      let n ← bJson.getNat?
      pure (UInt8.ofNat n)
  let maxLength ← getNatField req "maxLength"
  let byteWindow ← getNatField req "byteWindow"
  pure (toJson (packByteWindow unitBytes maxLength byteWindow))

private def handleSemiMarkovDecode (req : Json) : Except String Json := do
  let seqLen ← getNatField req "seqLen"
  let numTypes ← getNatField req "numTypes"
  let maxSpan ← getNatField req "maxSpan"
  let k ← getNatField req "k"
  let spanArr ← (← getField req "spanScores").getArr?
  let spanScores : Array (Array (Array Int)) ← spanArr.mapM fun perPosJson => do
    let perPos ← perPosJson.getArr?
    perPos.mapM fun perLenJson => do
      let perLen ← perLenJson.getArr?
      perLen.mapM Json.getInt?
  let transArr ← (← getField req "transitions").getArr?
  let transitions : Array (Array Int) ← transArr.mapM fun rowJson => do
    let row ← rowJson.getArr?
    row.mapM Json.getInt?
  let startArr ← (← getField req "startTransitions").getArr?
  let startTransitions : Array Int ← startArr.mapM Json.getInt?
  let endArr ← (← getField req "endTransitions").getArr?
  let endTransitions : Array Int ← endArr.mapM Json.getInt?
  let grammar : Formal.Decoder.SemiMarkov.SemiMarkovGrammar := {
    numTypes := numTypes
    maxSpan := maxSpan
    spanScore := fun i len t =>
      if len ≥ 1 then
        let v := ((spanScores.getD i #[]).getD (len - 1) #[]).getD t 0
        if i < spanScores.size && (len - 1) < (spanScores.getD i #[]).size &&
           t < ((spanScores.getD i #[]).getD (len - 1) #[]).size then
          .val v
        else
          .bot
      else
        .bot
    trans := fun f t =>
      if f < transitions.size && t < (transitions.getD f #[]).size then
        .val ((transitions.getD f #[]).getD t 0)
      else
        .bot
    startTrans := fun t =>
      if t < startTransitions.size then .val (startTransitions.getD t 0) else .bot
    endTrans := fun t =>
      if t < endTransitions.size then .val (endTransitions.getD t 0) else .bot
  }
  let hyps := Formal.Decoder.SemiMarkov.decodeSegmentationsKBest grammar seqLen k
  let bestScore := Formal.Decoder.SemiMarkov.bestSegmentationScore grammar seqLen
  let bestScoreJson : Json := match bestScore with | .bot => Json.null | .val v => toJson v
  let hypsJson := Json.arr (hyps.map fun h =>
    let roundTrip := Formal.Decoder.SemiMarkov.goldSegments maxSpan
      (Formal.Decoder.SemiMarkov.expandSegments h.segments)
    Json.mkObj [
      ("score", toJson h.score),
      ("segments", Json.arr (h.segments.map fun s =>
        Json.mkObj [
          ("start", toJson s.start),
          ("length", toJson s.length),
          ("typeID", toJson s.typeID)
        ]).toArray),
      ("roundTripExact", toJson (roundTrip == (h.segments, true)))
    ]).toArray
  pure (Json.mkObj [("bestScore", bestScoreJson), ("hypotheses", hypsJson)])

private def obligationToString : Formal.License.Spdx.Obligation → String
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

private def parseObligationStr (s : String) : Except String Formal.License.Spdx.Obligation :=
  match s with
  | "attribution" => pure .attribution
  | "share_alike" => pure .shareAlike
  | "source_offer" => pure .sourceOffer
  | "use_restriction" => pure .useRestriction
  | "notice_pass_through" => pure .noticePassThrough
  | "indemnity" => pure .indemnity
  | "data_residency" => pure .dataResidency
  | "confidentiality" => pure .confidentiality
  | "deletion_on_termination" => pure .deletionOnTermination
  | "third_party_software_restriction" => pure .thirdPartySoftwareRestriction
  | _ => .error s!"unknown Obligation: {s}"

private def handleSpdxEval (req : Json) : Except String Json := do
  let expression ← getStrField req "expression"
  let admittedStrs ← getStrListField req "admitted"
  let admittedList ← admittedStrs.mapM parseObligationStr
  let admittedPred : Formal.License.Spdx.Obligation → Bool := fun o => admittedList.elem o
  match Formal.License.Spdx.parseSpdx expression with
  | none =>
      pure (Json.mkObj [
        ("valid", toJson false),
        ("terms", Json.arr #[]),
        ("obligations", Json.arr #[]),
        ("unrecognized", Json.arr #[]),
        ("branches", Json.arr #[]),
        ("satisfies", toJson false)
      ])
  | some expr =>
      let terms := Formal.License.Spdx.exprTerms expr
      let obs := Formal.License.Spdx.dedupObligations (Formal.License.Spdx.flatUnionObligations expr)
      let unrec := Formal.License.Spdx.unrecognizedIdentifiers expr
      let branches := Formal.License.Spdx.branchObligations expr
      let sat := Formal.License.Spdx.satisfies admittedPred expr
      pure (Json.mkObj [
        ("valid", toJson true),
        ("terms", toJson terms),
        ("obligations", toJson (obs.map obligationToString)),
        ("unrecognized", toJson unrec),
        ("branches", Json.arr (branches.map fun b => toJson (b.map obligationToString)).toArray),
        ("satisfies", toJson sat)
      ])

private def handleResolverCheckOutcomeOptions (req : Json) : Except String Json := do
  let vocab ← getStrListField req "vocabulary"
  let hint ← getOptStrField req "hint"
  let filter : Option (List String) ← match req.getObjVal? "filter" with
    | .error _ => pure none
    | .ok .null => pure none
    | .ok v => do
        let arr ← v.getArr?
        pure (some (← arr.toList.mapM Json.getStr?))
  match Formal.Resolver.Outcome.checkOutcomeOptions vocab hint filter with
  | .ok => pure (Json.mkObj [("ok", toJson true), ("error", Json.null), ("id", Json.null)])
  | .unknownOutcome id =>
      pure (Json.mkObj [("ok", toJson false), ("error", toJson "unknown_outcome"), ("id", toJson id)])
  | .hintOutsideFilter h =>
      pure (Json.mkObj [("ok", toJson false), ("error", toJson "hint_outside_filter"), ("id", toJson h)])

private def parseOutcomeMembershipJson (j : Json) :
    Except String Formal.Resolver.Outcome.OutcomeMembership := do
  let outcome ← getStrField j "outcome"
  let contested ← getBoolField j "contested"
  let sources ← getStrListField j "sources"
  pure { outcome := outcome, contested := contested, sources := sources }

private def handleResolverUnionOutcomes (req : Json) : Except String Json := do
  let aArr ← (← getField req "a").getArr?
  let bArr ← (← getField req "b").getArr?
  let a ← aArr.toList.mapM parseOutcomeMembershipJson
  let b ← bArr.toList.mapM parseOutcomeMembershipJson
  let merged := Formal.Resolver.Outcome.unionOutcomes a b
  pure (Json.arr (merged.map fun m =>
    Json.mkObj [
      ("outcome", toJson m.outcome),
      ("contested", toJson m.contested),
      ("sources", toJson m.sources)
    ]).toArray)

private def handleResolverPartitionByContainment (req : Json) : Except String Json := do
  let rowsArr ← (← getField req "rows").getArr?
  let rows ← rowsArr.toList.mapM fun j => do
    let id ← getNatField j "id"
    let isContained ← getBoolField j "isContained"
    let isExact ← getBoolField j "isExact"
    let stamp : Option Bool ← match j.getObjVal? "containedByQualifier" with
      | .error _ => pure none
      | .ok .null => pure none
      | .ok v => pure (some (← v.getBool?))
    pure (id, isContained, isExact, stamp)
  let reordered := Formal.Resolver.Outcome.partitionByContainment
    (fun r => r.2.1) (fun r => r.2.2.1) rows
  let verdictStr := match Formal.Resolver.Outcome.adminContainmentVerdict (rows.map fun r => r.2.2.2) with
    | .contained => "contained"
    | .noContainedCandidate => "no_contained_candidate"
    | .unavailable => "unavailable"
  pure (Json.mkObj [
    ("ids", toJson (reordered.map fun r => r.1)),
    ("verdict", toJson verdictStr)
  ])

private def routeSourceToString : Formal.Router.ScriptRouter.RouteSource → String
  | .caller => "caller"
  | .script => "script"
  | .scriptSegment => "script-segment"
  | .locale => "locale"

private def decisionToJson (d : Formal.Router.ScriptRouter.RoutingDecision) : Json :=
  Json.mkObj [
    ("family", match d.family with | none => Json.null | some f => toJson f),
    ("source", toJson (routeSourceToString d.source)),
    ("confidenceBps", toJson d.confidenceBps)
  ]

private def handleRouterRoute (req : Json) : Except String Json := do
  let famArr ← (← getField req "families").getArr?
  let families : List Formal.Router.ScriptRouter.FamilyDecl ← famArr.toList.mapM fun j => do
    let family ← getStrField j "family"
    let routingScripts : Option (List String) ← match j.getObjVal? "routingScripts" with
      | .error _ => pure none
      | .ok .null => pure none
      | .ok v => do
          let arr ← v.getArr?
          pure (some (← arr.toList.mapM Json.getStr?))
    pure { family := family, routingScripts := routingScripts }
  let wholeScriptFamily ← getOptStrField req "wholeScriptFamily"
  let segsArr ← (← getField req "segments").getArr?
  let segments : List (List String) ← segsArr.toList.mapM fun s => do
    let arr ← s.getArr?
    arr.toList.mapM Json.getStr?
  let leadingScript ← getOptStrField req "leadingScript"
  let postcodeCandidate : Option (Formal.Router.ScriptRouter.FamilyDecl × Nat) ←
    match req.getObjVal? "postcodeCandidate" with
    | .error _ => pure none
    | .ok .null => pure none
    | .ok v => do
        let family ← getStrField v "family"
        let routingScripts : Option (List String) ← match v.getObjVal? "routingScripts" with
          | .error _ => pure none
          | .ok .null => pure none
          | .ok rs => do
              let arr ← rs.getArr?
              pure (some (← arr.toList.mapM Json.getStr?))
        let confBps ← getNatField v "confidenceBps"
        pure (some ({ family := family, routingScripts := routingScripts }, confBps))
  let base := Formal.Router.ScriptRouter.routeFamilyForText families wholeScriptFamily segments
  let withLead := Formal.Router.ScriptRouter.routeFamilyWithLeadingRun families wholeScriptFamily segments leadingScript
  let withPost := Formal.Router.ScriptRouter.routeFamilyWithPostcode families wholeScriptFamily segments postcodeCandidate
  pure (Json.mkObj [
    ("base", decisionToJson base),
    ("withLeadingRun", decisionToJson withLead),
    ("withPostcode", decisionToJson withPost)
  ])

private def dispatch (line : String) : Json :=
  let outcome : Except String Json := do
    let req ← Json.parse line
    let op ← getStrField req "op"
    match op with
    | "containment_parents" => handleContainmentParents req
    | "cardinality_repeats" => handleCardinalityRepeats req
    | "evidence_require_exclusion" => handleEvidenceRequireExclusion req
    | "resolver_outcome_satisfies" => handleResolverOutcomeSatisfies req
    | "resolver_partition_by_outcome" => handleResolverPartitionByOutcome req
    | "license_step" => handleLicenseStep req
    | "email_step" => handleEmailStep req
    | "job_step" => handleJobStep req
    | "viterbi_decode" => handleViterbiDecode req
    | "calendar_date_check" => handleCalendarDateCheck req
    | "entitlement_training" => handleEntitlementTraining req
    | "entitlement_deployment" => handleEntitlementDeployment req
    | "verdict_decide_check" => handleVerdictDecideCheck req
    | "verdict_aggregate" => handleVerdictAggregate req
    | "text_retarget_span" => handleTextRetargetSpan req
    | "byte_units_predicates" => handleByteUnitsPredicates req
    | "byte_units_segment" => handleByteUnitsSegment req
    | "byte_units_pack" => handleByteUnitsPack req
    | "semi_markov_decode" => handleSemiMarkovDecode req
    | "spdx_eval" => handleSpdxEval req
    | "resolver_check_outcome_options" => handleResolverCheckOutcomeOptions req
    | "resolver_union_outcomes" => handleResolverUnionOutcomes req
    | "resolver_partition_by_containment" => handleResolverPartitionByContainment req
    | "router_route" => handleRouterRoute req
    | _ => .error s!"unknown op: {op}"
  match outcome with
  | .ok res => Json.mkObj [("ok", toJson true), ("result", res)]
  | .error msg => Json.mkObj [("ok", toJson false), ("error", toJson msg)]

def main : IO Unit := do
  let stdin ← IO.getStdin
  let stdout ← IO.getStdout
  repeat do
    let line ← stdin.getLine
    if line.isEmpty then break
    let trimmed := line.trimAscii.toString
    if trimmed.isEmpty then continue
    let response := dispatch trimmed
    stdout.putStrLn response.compress
  stdout.flush
