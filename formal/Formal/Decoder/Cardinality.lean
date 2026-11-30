/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and equivalence proofs for the decoder cardinality filter
  (`packages/neural/lib/decode/cardinality-filter.ts`): proves that
  `repeatsSingletonTag` returns `false` if and only if every singleton tag opens
  at most one span under the shared span-boundary specification.
-/

import Formal.Decoder.Containment

namespace Formal.Decoder

/-- Singleton tags (`SINGLETON_TAGS` in `cardinality-filter.ts`). -/
def isSingletonTag : ComponentTag → Bool
  | .street
  | .house_number
  | .locality
  | .postcode
  | .venue
  | .region => true
  | _ => false

/-- Decoded BIO label on one token piece. -/
inductive BioLabel where
  | o
  | b (tag : ComponentTag)
  | i (tag : ComponentTag)
  deriving DecidableEq, Repr

def BioLabel.tag? : BioLabel → Option ComponentTag
  | .o => none
  | .b t => some t
  | .i t => some t

/-- One token piece with its predicted BIO label and whether it is counted. -/
structure LabeledPiece where
  label : BioLabel
  counted : Bool
  deriving DecidableEq, Repr

/-- Stateful loop of `repeatsSingletonTag` matching `cardinality-filter.ts`. -/
def repeatsSingletonTagLoop (opened : List ComponentTag) (previous : Option ComponentTag) :
    List LabeledPiece → Bool
  | [] => false
  | piece :: rest =>
      if !piece.counted then
        repeatsSingletonTagLoop opened previous rest
      else
        match piece.label.tag? with
        | some t =>
            if decide (some t ≠ previous) && isSingletonTag t then
              if opened.elem t then true
              else repeatsSingletonTagLoop (t :: opened) (some t) rest
            else
              repeatsSingletonTagLoop opened (some t) rest
        | none =>
            repeatsSingletonTagLoop opened none rest

/-- Whether a labeled piece sequence opens more than one span of any singleton tag. -/
def repeatsSingletonTag (pieces : List LabeledPiece) : Bool :=
  repeatsSingletonTagLoop [] none pieces

/-- Emits the sequence of opened span tags over the same counted-piece boundary rule:
    uncounted pieces neither open nor close a span, and consecutive counted pieces
    carrying the same tag belong to one span. -/
def emitSpanTagsLoop (previous : Option ComponentTag) : List LabeledPiece → List ComponentTag
  | [] => []
  | piece :: rest =>
      if !piece.counted then
        emitSpanTagsLoop previous rest
      else
        match piece.label.tag? with
        | some t =>
            if decide (some t ≠ previous) then
              t :: emitSpanTagsLoop (some t) rest
            else
              emitSpanTagsLoop (some t) rest
        | none =>
            emitSpanTagsLoop none rest

def emitSpanTags (pieces : List LabeledPiece) : List ComponentTag :=
  emitSpanTagsLoop none pieces

/-- Number of emitted spans with tag `t`. -/
def countTag (t : ComponentTag) (tags : List ComponentTag) : Nat :=
  tags.count t

/-- Generalized loop invariant linking `repeatsSingletonTagLoop` directly to `emitSpanTagsLoop`. -/
private theorem repeatsSingletonTagLoop_iff (opened : List ComponentTag)
    (previous : Option ComponentTag) (pieces : List LabeledPiece) :
    repeatsSingletonTagLoop opened previous pieces = true ↔
      ∃ t, isSingletonTag t = true ∧
        ((t ∈ opened ∧ t ∈ emitSpanTagsLoop previous pieces) ∨
          countTag t (emitSpanTagsLoop previous pieces) ≥ 2) := by
  induction pieces generalizing opened previous with
  | nil =>
      simp [repeatsSingletonTagLoop, emitSpanTagsLoop, countTag]
  | cons piece rest ih =>
      unfold repeatsSingletonTagLoop emitSpanTagsLoop
      cases hcnt : piece.counted with
      | false =>
          simp only [Bool.not_false, ↓reduceIte]
          exact ih opened previous
      | true =>
          simp only [Bool.not_true, Bool.false_eq_true, ↓reduceIte]
          cases htag : piece.label.tag? with
          | none =>
              exact ih opened none
          | some t =>
              by_cases hne : some t ≠ previous
              · have hdec : decide (some t ≠ previous) = true := decide_eq_true hne
                simp only [hdec, Bool.true_and, ↓reduceIte]
                cases hsing : isSingletonTag t with
                | false =>
                    simp only [Bool.false_eq_true, ↓reduceIte]
                    rw [ih opened (some t)]
                    constructor
                    · rintro ⟨u, husing, hcase⟩
                      have hut : u ≠ t := by intro heq; subst heq; simp [hsing] at husing
                      refine ⟨u, husing, ?_⟩
                      rcases hcase with ⟨huo, humem⟩ | hCountGe
                      · exact Or.inl ⟨huo, List.mem_cons_of_mem t humem⟩
                      · right
                        simp only [countTag, List.count_cons, beq_eq_false_iff_ne.mpr (Ne.symm hut),
                          Bool.false_eq_true, ↓reduceIte] at hCountGe ⊢
                        omega
                    · rintro ⟨u, husing, hcase⟩
                      have hut : u ≠ t := by intro heq; subst heq; simp [hsing] at husing
                      refine ⟨u, husing, ?_⟩
                      rcases hcase with ⟨huo, humem⟩ | hCountGe
                      · rw [List.mem_cons] at humem
                        rcases humem with rfl | hrest
                        · exact absurd rfl hut
                        · exact Or.inl ⟨huo, hrest⟩
                      · right
                        simp only [countTag, List.count_cons, beq_eq_false_iff_ne.mpr (Ne.symm hut),
                          Bool.false_eq_true, ↓reduceIte] at hCountGe ⊢
                        omega
                | true =>
                    simp only [↓reduceIte]
                    by_cases hmem : t ∈ opened
                    · have helem : opened.elem t = true := List.elem_eq_true_of_mem hmem
                      simp only [helem, ↓reduceIte, true_iff]
                      exact ⟨t, hsing, Or.inl ⟨hmem, List.mem_cons_self⟩⟩
                    · have helem : opened.elem t = false := by
                        cases h : opened.elem t with
                        | false => rfl
                        | true => exact absurd (List.mem_of_elem_eq_true h) hmem
                      simp only [helem, Bool.false_eq_true, ↓reduceIte]
                      rw [ih (t :: opened) (some t)]
                      constructor
                      · rintro ⟨u, husing, hcase⟩
                        refine ⟨u, husing, ?_⟩
                        rcases hcase with ⟨huo, hurest⟩ | hCountGe
                        · rw [List.mem_cons] at huo
                          rcases huo with rfl | huo'
                          · right
                            have hpos : 1 ≤ (emitSpanTagsLoop (some u) rest).count u :=
                              List.count_pos_iff.mpr hurest
                            simp only [countTag, List.count_cons, beq_self_eq_true, ↓reduceIte]
                            omega
                          · exact Or.inl ⟨huo', List.mem_cons_of_mem t hurest⟩
                        · right
                          simp only [countTag, List.count_cons] at hCountGe ⊢
                          split <;> omega
                      · rintro ⟨u, husing, hcase⟩
                        refine ⟨u, husing, ?_⟩
                        rcases hcase with ⟨huo, humem⟩ | hCountGe
                        · rw [List.mem_cons] at humem
                          rcases humem with rfl | hrest
                          · exact absurd huo hmem
                          · exact Or.inl ⟨List.mem_cons_of_mem t huo, hrest⟩
                        · by_cases hut : u = t
                          · subst hut
                            simp only [countTag, List.count_cons, beq_self_eq_true, ↓reduceIte] at hCountGe
                            have hpos : 0 < (emitSpanTagsLoop (some u) rest).count u := by omega
                            exact Or.inl ⟨List.mem_cons_self, List.count_pos_iff.mp hpos⟩
                          · right
                            simp only [countTag, List.count_cons, beq_eq_false_iff_ne.mpr (Ne.symm hut),
                              Bool.false_eq_true, ↓reduceIte] at hCountGe ⊢
                            omega
              · have hdec : decide (some t ≠ previous) = false := decide_eq_false hne
                simp only [hdec, Bool.false_and, Bool.false_eq_true, ↓reduceIte]
                exact ih opened (some t)

/-- Exact equivalence: `repeatsSingletonTag` fires iff some singleton tag opens at least
    two spans under the shared span-boundary specification. -/
theorem repeatsSingletonTag_iff_duplicate_singleton (pieces : List LabeledPiece) :
    repeatsSingletonTag pieces = true ↔
      ∃ t, isSingletonTag t = true ∧ countTag t (emitSpanTags pieces) ≥ 2 := by
  unfold repeatsSingletonTag emitSpanTags
  rw [repeatsSingletonTagLoop_iff]
  simp

/-- Passing the cardinality filter guarantees every singleton tag appears at most once. -/
theorem not_repeatsSingletonTag_iff_at_most_one (pieces : List LabeledPiece) :
    repeatsSingletonTag pieces = false ↔
      ∀ t, isSingletonTag t = true → countTag t (emitSpanTags pieces) ≤ 1 := by
  constructor
  · intro hfalse t hsing
    by_cases hle : countTag t (emitSpanTags pieces) ≤ 1
    · exact hle
    · have hCountGe : countTag t (emitSpanTags pieces) ≥ 2 := by omega
      have htrue := (repeatsSingletonTag_iff_duplicate_singleton pieces).mpr ⟨t, hsing, hCountGe⟩
      rw [hfalse] at htrue
      cases htrue
  · intro hall
    cases hrep : repeatsSingletonTag pieces with
    | false => rfl
    | true =>
        have ⟨t, hsing, hCountGe⟩ := (repeatsSingletonTag_iff_duplicate_singleton pieces).mp hrep
        have hle := hall t hsing
        omega

/-- Result of selecting the highest-ranked cardinality-clean path from k-best candidates. -/
structure CardinalityChoice (α : Type) where
  chosen : α
  rank : Nat
  fellBack : Bool
  deriving DecidableEq, Repr

/-- Pure specification of `decodeWithCardinalityFilter` over a non-empty k-best list. -/
def selectCardinalityClean {α : Type} (pathOf : α → List LabeledPiece)
    (candidates : List α) (hNonEmpty : candidates ≠ []) : CardinalityChoice α :=
  let rec go (idx : Nat) : List α → Option (α × Nat)
    | [] => none
    | c :: rest =>
        if repeatsSingletonTag (pathOf c) == false then some (c, idx)
        else go (idx + 1) rest
  match go 0 candidates with
  | some (c, rank) => { chosen := c, rank := rank, fellBack := false }
  | none =>
      match candidates, hNonEmpty with
      | first :: _, _ => { chosen := first, rank := 0, fellBack := true }

private theorem selectGo_some {α : Type} (pathOf : α → List LabeledPiece)
    (idx : Nat) (xs : List α) (c : α) (rank : Nat)
    (h : selectCardinalityClean.go pathOf idx xs = some (c, rank)) :
    repeatsSingletonTag (pathOf c) = false := by
  induction xs generalizing idx with
  | nil => simp [selectCardinalityClean.go] at h
  | cons x rest ih =>
      simp only [selectCardinalityClean.go] at h
      cases hrep : repeatsSingletonTag (pathOf x) with
      | false =>
          simp only [hrep, beq_self_eq_true, ↓reduceIte, Option.some.injEq, Prod.mk.injEq] at h
          rcases h with ⟨rfl, _⟩
          exact hrep
      | true =>
          simp only [hrep] at h
          exact ih (idx + 1) h

/-- Whenever `selectCardinalityClean` does not fall back, every singleton tag occurs
    at most once in the chosen candidate's emitted spans. -/
theorem selectCardinalityClean_not_fellBack_valid {α : Type}
    (pathOf : α → List LabeledPiece) (candidates : List α) (hNonEmpty : candidates ≠ [])
    (hClean : (selectCardinalityClean pathOf candidates hNonEmpty).fellBack = false) :
    ∀ t, isSingletonTag t = true →
      countTag t (emitSpanTags (pathOf (selectCardinalityClean pathOf candidates hNonEmpty).chosen)) ≤ 1 := by
  unfold selectCardinalityClean at hClean ⊢
  cases hgo : selectCardinalityClean.go pathOf 0 candidates with
  | none =>
      cases candidates with
      | nil => exact absurd rfl hNonEmpty
      | cons first rest =>
          simp [hgo] at hClean
  | some pair =>
      rcases pair with ⟨c, rank⟩
      simp only
      have hfalse := selectGo_some pathOf 0 candidates c rank hgo
      exact (not_repeatsSingletonTag_iff_at_most_one (pathOf c)).mp hfalse

end Formal.Decoder
