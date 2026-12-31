/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and coherence proofs for Mailwoman's script router
  (`packages/neural/lib/classifier/script-router.ts` and
   `packages/neural/lib/weights/families.ts`):
  declaration-order independence of `familyForSegment` when declared families have
  pairwise-disjoint `routingScripts`, abstention-extension monotonicity of
  `routeFamilyWithLeadingRun` and `routeFamilyWithPostcode`, confidence-threshold
  filtering (`0.9` / 900 bps), and exclusion of families lacking `routingScripts`.
-/

namespace Formal.Router.ScriptRouter

/-- Rule that selected a routing decision (`RouteSource` in `families.ts`). -/
inductive RouteSource where
  | caller
  | script
  | scriptSegment
  | locale
  deriving DecidableEq, Repr

/-- Routing decision (`RoutingDecision` in `families.ts`). -/
structure RoutingDecision where
  family : Option String
  source : RouteSource
  confidenceBps : Nat
  deriving DecidableEq, Repr

/-- One declared weights family with its optional list of routing scripts. -/
structure FamilyDecl where
  family : String
  routingScripts : Option (List String)
  deriving DecidableEq, Repr

/-- Pairwise disjointness of `routingScripts` across distinct family declarations
    (enforced by the `weights-family` repository check). -/
def DisjointRoutingScripts (families : List FamilyDecl) : Prop :=
  ∀ f1 ∈ families, ∀ f2 ∈ families,
    ∀ s1 s2, f1.routingScripts = some s1 → f2.routingScripts = some s2 →
      ∀ sc, sc ∈ s1 → sc ∈ s2 → f1.family = f2.family

/-- Whether a single comma segment is non-empty and every script token in it belongs
    to `routing`. -/
def segmentMatchesScripts (seg : List String) (routing : List String) : Bool :=
  !seg.isEmpty && seg.all (fun sc => routing.elem sc)

/-- Whether any comma segment of the input matches `routing` (`carriesFamilySegmentFor`). -/
def carriesFamilySegmentFor (segments : List (List String)) (routing : List String) : Bool :=
  segments.any (fun seg => segmentMatchesScripts seg routing)

/-- First declared family claiming a comma segment of `segments` (`familyForSegment` in
    `script-router.ts`). -/
def familyForSegment (families : List FamilyDecl) (segments : List (List String)) :
    Option String :=
  match families with
  | [] => none
  | f :: rest =>
      match f.routingScripts with
      | none => familyForSegment rest segments
      | some rs =>
          if carriesFamilySegmentFor segments rs then some f.family
          else familyForSegment rest segments

/-- Core text router (`routeFamilyForText` in `script-router.ts`):
    1. Whole-input script hint (`wholeScriptFamily`), else
    2. Comma-segment script rule (`familyForSegment`), else
    3. Abstain (`family = none`, `source = .caller`). -/
def routeFamilyForText (families : List FamilyDecl) (wholeScriptFamily : Option String)
    (segments : List (List String)) : RoutingDecision :=
  match wholeScriptFamily with
  | some fam => { family := some fam, source := .script, confidenceBps := 1000 }
  | none =>
      match familyForSegment families segments with
      | some fam => { family := some fam, source := .scriptSegment, confidenceBps := 1000 }
      | none => { family := none, source := .caller, confidenceBps := 1000 }

/-- First declared family whose `routingScripts` contains `leadingScript`. -/
def familyForLeadingScript (families : List FamilyDecl) (leadingScript : Option String) :
    Option String :=
  match leadingScript with
  | none => none
  | some sc =>
      match families with
      | [] => none
      | f :: rest =>
          match f.routingScripts with
          | none => familyForLeadingScript rest (some sc)
          | some rs =>
              if rs.elem sc then some f.family
              else familyForLeadingScript rest (some sc)

/-- Experimental leading-run router (`routeFamilyWithLeadingRun` in `script-router.ts`):
    runs `routeFamilyForText`, and only on abstention checks whether the leading token's
    script belongs to a declared family's `routingScripts`. -/
def routeFamilyWithLeadingRun (families : List FamilyDecl) (wholeScriptFamily : Option String)
    (segments : List (List String)) (leadingScript : Option String) : RoutingDecision :=
  let shipped := routeFamilyForText families wholeScriptFamily segments
  match shipped.family with
  | some _ => shipped
  | none =>
      match familyForLeadingScript families leadingScript with
      | some fam => { family := some fam, source := .script, confidenceBps := 1000 }
      | none => shipped

/-- Minimum postcode confidence in basis points (`0.9` = 900 bps, `POSTCODE_ROUTE_CONFIDENCE`). -/
def postcodeRouteConfidenceBps : Nat := 900

/-- Experimental postcode router (`routeFamilyWithPostcode` in `script-router.ts`):
    runs `routeFamilyForText`, and only on abstention admits a postcode candidate whose
    confidence is `≥ 900` bps and whose resolved family declares `routingScripts`. -/
def routeFamilyWithPostcode (families : List FamilyDecl) (wholeScriptFamily : Option String)
    (segments : List (List String)) (postcodeCandidate : Option (FamilyDecl × Nat)) :
    RoutingDecision :=
  let shipped := routeFamilyForText families wholeScriptFamily segments
  match shipped.family with
  | some _ => shipped
  | none =>
      match postcodeCandidate with
      | none => shipped
      | some (fam, confBps) =>
          if confBps < postcodeRouteConfidenceBps then
            shipped
          else
            match fam.routingScripts with
            | none => shipped
            | some _ => { family := some fam.family, source := .locale, confidenceBps := confBps }

/-! ### Declaration-Order Independence Theorems -/

private theorem familyForSegment_some_mem {families : List FamilyDecl}
    {segments : List (List String)} {fam : String}
    (hSome : familyForSegment families segments = some fam) :
    ∃ f ∈ families, f.family = fam ∧ ∃ rs, f.routingScripts = some rs ∧
      carriesFamilySegmentFor segments rs = true := by
  induction families with
  | nil =>
      simp [familyForSegment] at hSome
  | cons f rest ih =>
      unfold familyForSegment at hSome
      cases hrs : f.routingScripts with
      | none =>
          simp only [hrs] at hSome
          rcases ih hSome with ⟨f', hf', hName, rs', hrs', hCar⟩
          exact ⟨f', List.mem_cons_of_mem f hf', hName, rs', hrs', hCar⟩
      | some rs =>
          simp only [hrs] at hSome
          by_cases hCar : carriesFamilySegmentFor segments rs = true
          · simp only [hCar, ↓reduceIte] at hSome
            injection hSome with hEq
            exact ⟨f, List.mem_cons_self .., hEq, rs, hrs, hCar⟩
          · simp only [hCar, Bool.false_eq_true, ↓reduceIte] at hSome
            rcases ih hSome with ⟨f', hf', hName, rs', hrs', hCar'⟩
            exact ⟨f', List.mem_cons_of_mem f hf', hName, rs', hrs', hCar'⟩

private theorem familyForSegment_none_forall {families : List FamilyDecl}
    {segments : List (List String)}
    (hNone : familyForSegment families segments = none) :
    ∀ f ∈ families, ∀ rs, f.routingScripts = some rs →
      carriesFamilySegmentFor segments rs = false := by
  induction families with
  | nil =>
      intro _ hf
      cases hf
  | cons f rest ih =>
      unfold familyForSegment at hNone
      cases hrs : f.routingScripts with
      | none =>
          simp only [hrs] at hNone
          intro f' hf' rs' hrs'
          simp only [List.mem_cons] at hf'
          rcases hf' with rfl | hInRest
          · rw [hrs] at hrs'
            cases hrs'
          · exact ih hNone f' hInRest rs' hrs'
      | some rs =>
          simp only [hrs] at hNone
          by_cases hCar : carriesFamilySegmentFor segments rs = true
          · simp [hCar] at hNone
          · simp only [hCar, Bool.false_eq_true, ↓reduceIte] at hNone
            intro f' hf' rs' hrs'
            simp only [List.mem_cons] at hf'
            rcases hf' with rfl | hInRest
            · rw [hrs] at hrs'
              injection hrs' with hEq
              subst hEq
              exact Bool.eq_false_iff.mpr hCar
            · exact ih hNone f' hInRest rs' hrs'

/-- Single-segment declaration-order independence: when `families₁` and `families₂` are
    permutations of each other with pairwise-disjoint `routingScripts`, `familyForSegment`
    returns the exact same family (or `none`) on every single-segment input regardless of
    declaration order. -/
theorem familyForSegment_single_segment_order_independent
    {families₁ families₂ : List FamilyDecl}
    (hPerm : List.Perm families₁ families₂)
    (hDisjoint : DisjointRoutingScripts families₁)
    (seg : List String) :
    familyForSegment families₁ [seg] = familyForSegment families₂ [seg] := by
  cases h1 : familyForSegment families₁ [seg] with
  | none =>
      cases h2 : familyForSegment families₂ [seg] with
      | none => rfl
      | some fam2 =>
          rcases familyForSegment_some_mem h2 with ⟨f2, hf2, _, rs2, hrs2, hCar2⟩
          have hf2In1 : f2 ∈ families₁ := hPerm.symm.subset hf2
          have hFalse := familyForSegment_none_forall h1 f2 hf2In1 rs2 hrs2
          rw [hCar2] at hFalse
          cases hFalse
  | some fam1 =>
      rcases familyForSegment_some_mem h1 with ⟨f1, hf1, hName1, rs1, hrs1, hCar1⟩
      cases h2 : familyForSegment families₂ [seg] with
      | none =>
          have hf1In2 : f1 ∈ families₂ := hPerm.subset hf1
          have hFalse := familyForSegment_none_forall h2 f1 hf1In2 rs1 hrs1
          rw [hCar1] at hFalse
          cases hFalse
      | some fam2 =>
          rcases familyForSegment_some_mem h2 with ⟨f2, hf2, hName2, rs2, hrs2, hCar2⟩
          have hf2In1 : f2 ∈ families₁ := hPerm.symm.subset hf2
          simp only [carriesFamilySegmentFor, List.any_cons, List.any_nil, Bool.or_false,
            segmentMatchesScripts, Bool.and_eq_true, Bool.not_eq_true'] at hCar1 hCar2
          cases seg with
          | nil => simp at hCar1
          | cons sc rest =>
              have hIn1 : sc ∈ rs1 := List.elem_iff.mp (List.all_eq_true.mp hCar1.2 sc (by simp))
              have hIn2 : sc ∈ rs2 := List.elem_iff.mp (List.all_eq_true.mp hCar2.2 sc (by simp))
              have hFamEq := hDisjoint f1 hf1 f2 hf2In1 rs1 rs2 hrs1 hrs2 sc hIn1 hIn2
              rw [← hName1, ← hName2, hFamEq]

/-- Leading-script declaration-order independence: `familyForLeadingScript` is invariant
    under any permutation of `families` with pairwise-disjoint `routingScripts`. -/
theorem familyForLeadingScript_order_independent
    {families₁ families₂ : List FamilyDecl}
    (hPerm : List.Perm families₁ families₂)
    (hDisjoint : DisjointRoutingScripts families₁)
    (leading : Option String) :
    familyForLeadingScript families₁ leading = familyForLeadingScript families₂ leading := by
  cases leading with
  | none =>
      simp [familyForLeadingScript]
  | some sc =>
      have hEquiv : ∀ (fs : List FamilyDecl),
          familyForLeadingScript fs (some sc) = familyForSegment fs [[sc]] := by
        intro fs
        induction fs with
        | nil => rfl
        | cons f rest ih =>
            simp only [familyForLeadingScript, familyForSegment]
            cases hrs : f.routingScripts with
            | none => exact ih
            | some rs =>
                simp only [carriesFamilySegmentFor, segmentMatchesScripts, List.any_cons,
                  List.any_nil, Bool.or_false, List.isEmpty_cons, Bool.not_false,
                  Bool.true_and, List.all_cons, List.all_nil, Bool.and_true]
                rw [ih]
      rw [hEquiv families₁, hEquiv families₂]
      exact familyForSegment_single_segment_order_independent hPerm hDisjoint [sc]

/-! ### Abstention-Extension Monotonicity Theorems -/

/-- `routeFamilyWithLeadingRun` never changes an existing route: whenever
    `routeFamilyForText` selects a family, `routeFamilyWithLeadingRun` returns the
    exact same `RoutingDecision`. -/
theorem routeFamilyWithLeadingRun_preserves_non_abstention
    (families : List FamilyDecl) (wholeScriptFamily : Option String)
    (segments : List (List String)) (leadingScript : Option String)
    {fam : String}
    (hRouted : (routeFamilyForText families wholeScriptFamily segments).family = some fam) :
    routeFamilyWithLeadingRun families wholeScriptFamily segments leadingScript =
      routeFamilyForText families wholeScriptFamily segments := by
  unfold routeFamilyWithLeadingRun
  simp [hRouted]

/-- `routeFamilyWithPostcode` never changes an existing route: whenever
    `routeFamilyForText` selects a family, `routeFamilyWithPostcode` returns the
    exact same `RoutingDecision`. -/
theorem routeFamilyWithPostcode_preserves_non_abstention
    (families : List FamilyDecl) (wholeScriptFamily : Option String)
    (segments : List (List String)) (postcodeCandidate : Option (FamilyDecl × Nat))
    {fam : String}
    (hRouted : (routeFamilyForText families wholeScriptFamily segments).family = some fam) :
    routeFamilyWithPostcode families wholeScriptFamily segments postcodeCandidate =
      routeFamilyForText families wholeScriptFamily segments := by
  unfold routeFamilyWithPostcode
  simp [hRouted]

/-- `routeFamilyWithPostcode` refuses any postcode candidate below the 0.90 (900 bps)
    unambiguous-format threshold. -/
theorem routeFamilyWithPostcode_below_threshold_abstains
    (families : List FamilyDecl) (wholeScriptFamily : Option String)
    (segments : List (List String)) (fam : FamilyDecl) (confBps : Nat)
    (hAbstain : (routeFamilyForText families wholeScriptFamily segments).family = none)
    (hBelow : confBps < postcodeRouteConfidenceBps) :
    routeFamilyWithPostcode families wholeScriptFamily segments (some (fam, confBps)) =
      routeFamilyForText families wholeScriptFamily segments := by
  unfold routeFamilyWithPostcode
  simp [hAbstain, hBelow]

/-- `routeFamilyWithPostcode` refuses any postcode candidate whose family lacks
    `routingScripts` (e.g. the Latin family, which is reachable only via caller locale). -/
theorem routeFamilyWithPostcode_without_routingScripts_abstains
    (families : List FamilyDecl) (wholeScriptFamily : Option String)
    (segments : List (List String)) (fam : FamilyDecl) (confBps : Nat)
    (hAbstain : (routeFamilyForText families wholeScriptFamily segments).family = none)
    (hNoScripts : fam.routingScripts = none) :
    routeFamilyWithPostcode families wholeScriptFamily segments (some (fam, confBps)) =
      routeFamilyForText families wholeScriptFamily segments := by
  unfold routeFamilyWithPostcode
  by_cases hLt : confBps < postcodeRouteConfidenceBps
  · simp [hAbstain, hLt]
  · simp [hAbstain, hLt, hNoScripts]

end Formal.Router.ScriptRouter
