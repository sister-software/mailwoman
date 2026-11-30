/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and smart-constructor soundness proofs for Mailwoman's
  epistemic exclusion guard (`packages/evidence/lib/coverage.ts`).
-/

namespace Formal.Evidence

/-- What a cell's completeness reading rests on (`CoverageBasis` in `coverage.ts`). -/
inductive CoverageBasis where
  | designated
  | surveyed
  | source_present
  deriving DecidableEq, Repr

/-- Only `designated` and `surveyed` cells support an exclusion (`supportsExclusion`). -/
def supportsExclusion : Option CoverageBasis → Bool
  | some .designated => true
  | some .surveyed => true
  | _ => false

structure CoverageScope where
  layer : String
  h3Cell : Nat
  basis : CoverageBasis
  fold : String
  deriving DecidableEq, Repr

structure Exclusion where
  source : String
  vintage : String
  scope : CoverageScope
  deriving DecidableEq, Repr

structure RequireExclusionInput where
  layer : String
  source : String
  vintage : String
  h3Cell : Nat
  /-- `none` = cell absent from `layer_coverage`; `some none` = cell row with null basis. -/
  cell : Option (Option CoverageBasis)
  probeFold : String
  layerFold : String
  country : Option String
  /-- Uppercase ISO-2 country codes covered by this probe, or `none` if unscoped. -/
  countries : Option (List String)
  deriving DecidableEq, Repr

/-- Exact pure model of `requireExclusionBasis` in `packages/evidence/lib/coverage.ts`. -/
def requireExclusionBasis (input : RequireExclusionInput) : Option Exclusion :=
  match input.cell with
  | none => none
  | some basisOpt =>
      if !supportsExclusion basisOpt then
        none
      else if input.probeFold != input.layerFold then
        none
      else
        let countryOk : Bool :=
          match input.countries with
          | none => true
          | some cs =>
              match input.country with
              | none => false
              | some cc => cs.elem cc.toUpper
        if !countryOk then
          none
        else
          match basisOpt with
          | none => none
          | some basis =>
              some {
                source := input.source
                vintage := input.vintage
                scope := {
                  layer := input.layer
                  h3Cell := input.h3Cell
                  basis := basis
                  fold := input.probeFold
                }
              }

/-- Master soundness theorem: every `Exclusion` constructed by `requireExclusionBasis`
    necessarily witnesses a present `designated`/`surveyed` cell, matching fold identities,
    and an admitted country whenever the probe is country-scoped. -/
theorem requireExclusionBasis_sound (input : RequireExclusionInput) (ex : Exclusion)
    (h : requireExclusionBasis input = some ex) :
    (∃ b, input.cell = some (some b) ∧ (b = .designated ∨ b = .surveyed) ∧ ex.scope.basis = b) ∧
    input.probeFold = input.layerFold ∧
    (∀ cs, input.countries = some cs → ∃ cc, input.country = some cc ∧ cc.toUpper ∈ cs) ∧
    ex.scope.layer = input.layer ∧
    ex.scope.h3Cell = input.h3Cell ∧
    ex.scope.fold = input.probeFold := by
  unfold requireExclusionBasis at h
  cases hcell : input.cell with
  | none =>
      simp [hcell] at h
  | some basisOpt =>
      simp only [hcell] at h
      cases hsup : supportsExclusion basisOpt with
      | false =>
          simp [hsup] at h
      | true =>
          simp only [hsup, Bool.not_true, Bool.false_eq_true, ↓reduceIte] at h
          by_cases hfold : input.probeFold = input.layerFold
          · have hfoldB : (input.probeFold != input.layerFold) = false := by
              simp [hfold]
            simp only [hfoldB, Bool.false_eq_true, ↓reduceIte] at h
            cases hbasis : basisOpt with
            | none =>
                simp [supportsExclusion, hbasis] at hsup
            | some b =>
                have hb : b = .designated ∨ b = .surveyed := by
                  cases b with
                  | designated => exact Or.inl rfl
                  | surveyed => exact Or.inr rfl
                  | source_present => simp [supportsExclusion, hbasis] at hsup
                cases hcs : input.countries with
                | none =>
                    simp only [hcs, Bool.not_true, Bool.false_eq_true, ↓reduceIte, hbasis,
                      Option.some.injEq] at h
                    subst h
                    refine ⟨⟨b, rfl, hb, rfl⟩, hfold, ?_, rfl, rfl, rfl⟩
                    intro cs hcontr
                    cases hcontr
                | some cs =>
                    simp only [hcs] at h
                    cases hcc : input.country with
                    | none =>
                        simp [hcc] at h
                    | some cc =>
                        simp only [hcc] at h
                        cases helem : cs.elem cc.toUpper with
                        | false =>
                            rw [helem] at h
                            simp at h
                        | true =>
                            simp only [helem, Bool.not_true, Bool.false_eq_true, ↓reduceIte, hbasis,
                              Option.some.injEq] at h
                            subst h
                            refine ⟨⟨b, rfl, hb, rfl⟩, hfold, ?_, rfl, rfl, rfl⟩
                            intro cs' hcs'
                            injection hcs' with hcsEq
                            subst hcsEq
                            exact ⟨cc, rfl, List.mem_of_elem_eq_true helem⟩
          · have hfoldB : (input.probeFold != input.layerFold) = true := by
              simp [bne_iff_ne, hfold]
            simp [hfoldB] at h

/-- An absent coverage cell ("meaning of zero": unsurveyed) always refuses. -/
theorem requireExclusionBasis_refuses_absent_cell (input : RequireExclusionInput)
    (h : input.cell = none) : requireExclusionBasis input = none := by
  simp [requireExclusionBasis, h]

/-- A `source_present` cell never yields an exclusion. -/
theorem requireExclusionBasis_refuses_source_present (input : RequireExclusionInput)
    (h : input.cell = some (some .source_present)) : requireExclusionBasis input = none := by
  simp [requireExclusionBasis, h, supportsExclusion]

/-- Differing probe and layer fold identities always refuse. -/
theorem requireExclusionBasis_refuses_fold_mismatch (input : RequireExclusionInput)
    (h : input.probeFold ≠ input.layerFold) : requireExclusionBasis input = none := by
  cases hex : requireExclusionBasis input with
  | none => rfl
  | some ex =>
      have ⟨_, hfold, _⟩ := requireExclusionBasis_sound input ex hex
      exact absurd hfold h

/-- A country-scoped probe always refuses when the location's country is unknown (`none`). -/
theorem requireExclusionBasis_refuses_unknown_country_when_scoped (input : RequireExclusionInput)
    (cs : List String) (hcs : input.countries = some cs) (hcc : input.country = none) :
    requireExclusionBasis input = none := by
  cases hex : requireExclusionBasis input with
  | none => rfl
  | some ex =>
      have ⟨_, _, hcountry, _⟩ := requireExclusionBasis_sound input ex hex
      have ⟨cc, hsome, _⟩ := hcountry cs hcs
      rw [hcc] at hsome
      cases hsome

end Formal.Evidence
