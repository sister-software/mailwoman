/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and span-preservation proofs for Mailwoman's single-edit
  monotone span-retargeting primitive (`MonotoneEditMap`), modeling the offset
  arithmetic of `packages/mtf/crates/mtf-sampler/src/augment/splice.rs`.
-/

namespace Formal.Text

/-- Half-open character span `[start, stop)` over a sequence of Unicode scalars. -/
structure CharSpan where
  start : Nat
  stop : Nat
  deriving DecidableEq, Repr

/-- Replaces slice `[editStart, editEnd)` of `raw` with `replacement`. -/
def spliceChars (raw : List Char) (editStart editEnd : Nat) (replacement : List Char) : List Char :=
  raw.take editStart ++ replacement ++ raw.drop editEnd

/-- Extracts the half-open slice `[start, stop)` from a character list. -/
def sliceChars (raw : List Char) (sp : CharSpan) : List Char :=
  (raw.drop sp.start).take (sp.stop - sp.start)

/-- Exact retargeting rule matching `splice_expansion` in `splice.rs` (lines 39–55):
    - Strictly before the edit (`sp.stop ≤ editStart`): unchanged.
    - Strictly after the edit (`editEnd ≤ sp.start`): shifted by `replacementLen - (editEnd - editStart)`.
    - Fully enclosing the edit (`sp.start ≤ editStart ∧ editEnd ≤ sp.stop`): start fixed, stop adjusted.
    - Partially overlapping an edit boundary: returns `none` (un-retargetable error). -/
def retargetSpan (editStart editEnd replacementLen : Nat) (sp : CharSpan) : Option CharSpan :=
  if sp.stop ≤ editStart then
    some sp
  else if editEnd ≤ sp.start then
    some {
      start := sp.start - editEnd + editStart + replacementLen
      stop := sp.stop - editEnd + editStart + replacementLen
    }
  else if sp.start ≤ editStart && editEnd ≤ sp.stop then
    some {
      start := sp.start
      stop := sp.stop - editEnd + editStart + replacementLen
    }
  else
    none

/-- Length of `spliceChars raw editStart editEnd replacement` under valid edit bounds. -/
theorem spliceChars_length (raw : List Char) (editStart editEnd : Nat) (replacement : List Char)
    (he : editStart ≤ editEnd) (hbound : editEnd ≤ raw.length) :
    (spliceChars raw editStart editEnd replacement).length =
      raw.length - editEnd + editStart + replacement.length := by
  unfold spliceChars
  simp only [List.length_append, List.length_take, List.length_drop]
  omega

/-- Retargeting preserves well-formedness (`start ≤ stop`) and bounds (`stop ≤ newLen`). -/
theorem retargetSpan_wellformed {editStart editEnd replacementLen rawLen : Nat}
    {sp sp' : CharSpan}
    (_he : editStart ≤ editEnd)
    (hsp : sp.start ≤ sp.stop)
    (hspBound : sp.stop ≤ rawLen)
    (hres : retargetSpan editStart editEnd replacementLen sp = some sp') :
    sp'.start ≤ sp'.stop ∧ sp'.stop ≤ rawLen - editEnd + editStart + replacementLen := by
  unfold retargetSpan at hres
  by_cases h1 : sp.stop ≤ editStart
  · simp only [h1, ↓reduceIte, Option.some.injEq] at hres
    subst hres
    omega
  · simp only [h1, ↓reduceIte] at hres
    by_cases h2 : editEnd ≤ sp.start
    · simp only [h2, ↓reduceIte, Option.some.injEq] at hres
      subst hres
      dsimp only
      omega
    · simp only [h2, ↓reduceIte] at hres
      by_cases h3 : sp.start ≤ editStart ∧ editEnd ≤ sp.stop
      · have h3B : (decide (sp.start ≤ editStart) && decide (editEnd ≤ sp.stop)) = true := by
          simp [h3.1, h3.2]
        simp only [h3B, ↓reduceIte, Option.some.injEq] at hres
        subst hres
        dsimp only
        omega
      · have h3B : (decide (sp.start ≤ editStart) && decide (editEnd ≤ sp.stop)) = false := by
          cases ha : decide (sp.start ≤ editStart) <;> cases hb : decide (editEnd ≤ sp.stop)
          · rfl
          · rfl
          · rfl
          · exact absurd ⟨of_decide_eq_true ha, of_decide_eq_true hb⟩ h3
        simp [h3B] at hres

/-- Retargeting preserves sortedness and disjointness (`a.stop ≤ b.start → a'.stop ≤ b'.start`). -/
theorem retargetSpan_preserves_disjoint_order {editStart editEnd replacementLen : Nat}
    {a b a' b' : CharSpan}
    (_he : editStart ≤ editEnd)
    (ha : a.start ≤ a.stop)
    (hb : b.start ≤ b.stop)
    (hdisj : a.stop ≤ b.start)
    (hresA : retargetSpan editStart editEnd replacementLen a = some a')
    (hresB : retargetSpan editStart editEnd replacementLen b = some b') :
    a'.stop ≤ b'.start := by
  unfold retargetSpan at hresA hresB
  by_cases ha1 : a.stop ≤ editStart
  · simp only [ha1, ↓reduceIte, Option.some.injEq] at hresA
    subst hresA
    by_cases hb1 : b.stop ≤ editStart
    · simp only [hb1, ↓reduceIte, Option.some.injEq] at hresB
      subst hresB
      exact hdisj
    · simp only [hb1, ↓reduceIte] at hresB
      by_cases hb2 : editEnd ≤ b.start
      · simp only [hb2, ↓reduceIte, Option.some.injEq] at hresB
        subst hresB
        dsimp only
        omega
      · simp only [hb2, ↓reduceIte] at hresB
        by_cases hb3 : b.start ≤ editStart ∧ editEnd ≤ b.stop
        · have hb3B : (decide (b.start ≤ editStart) && decide (editEnd ≤ b.stop)) = true := by
            simp [hb3.1, hb3.2]
          simp only [hb3B, ↓reduceIte, Option.some.injEq] at hresB
          subst hresB
          exact hdisj
        · have hb3B : (decide (b.start ≤ editStart) && decide (editEnd ≤ b.stop)) = false := by
            cases h1 : decide (b.start ≤ editStart) <;> cases h2 : decide (editEnd ≤ b.stop)
            · rfl
            · rfl
            · rfl
            · exact absurd ⟨of_decide_eq_true h1, of_decide_eq_true h2⟩ hb3
          simp [hb3B] at hresB
  · simp only [ha1, ↓reduceIte] at hresA
    by_cases ha2 : editEnd ≤ a.start
    · simp only [ha2, ↓reduceIte, Option.some.injEq] at hresA
      subst hresA
      have hbNot1 : ¬ b.stop ≤ editStart := by omega
      have hb2 : editEnd ≤ b.start := by omega
      simp only [hbNot1, hb2, ↓reduceIte, Option.some.injEq] at hresB
      subst hresB
      dsimp only
      omega
    · simp only [ha2, ↓reduceIte] at hresA
      by_cases ha3 : a.start ≤ editStart ∧ editEnd ≤ a.stop
      · have ha3B : (decide (a.start ≤ editStart) && decide (editEnd ≤ a.stop)) = true := by
          simp [ha3.1, ha3.2]
        simp only [ha3B, ↓reduceIte, Option.some.injEq] at hresA
        subst hresA
        have hbNot1 : ¬ b.stop ≤ editStart := by omega
        have hb2 : editEnd ≤ b.start := by omega
        simp only [hbNot1, hb2, ↓reduceIte, Option.some.injEq] at hresB
        subst hresB
        dsimp only
        omega
      · have ha3B : (decide (a.start ≤ editStart) && decide (editEnd ≤ a.stop)) = false := by
          cases h1 : decide (a.start ≤ editStart) <;> cases h2 : decide (editEnd ≤ a.stop)
          · rfl
          · rfl
          · rfl
          · exact absurd ⟨of_decide_eq_true h1, of_decide_eq_true h2⟩ ha3
        simp [ha3B] at hresA

/-- Any span strictly before the edit slices the exact same characters after the splice. -/
theorem spliceChars_preserves_before (raw replacement : List Char) (editStart editEnd : Nat)
    (sp : CharSpan) (hbound : editStart ≤ raw.length) (hsp : sp.start ≤ sp.stop)
    (hbefore : sp.stop ≤ editStart) :
    sliceChars (spliceChars raw editStart editEnd replacement) sp = sliceChars raw sp := by
  unfold sliceChars spliceChars
  rw [List.append_assoc, List.drop_append_of_le_length]
  · rw [List.take_append_of_le_length]
    · rw [List.drop_take]
      have hmin : min (sp.stop - sp.start) (editStart - sp.start) = sp.stop - sp.start := by omega
      simp only [List.take_take, hmin]
    · simp only [List.length_drop, List.length_take]
      omega
  · simp only [List.length_take]
    omega

/-- Any span strictly after the edit slices the exact same characters at its retargeted offset. -/
theorem spliceChars_preserves_after (raw replacement : List Char) (editStart editEnd : Nat)
    (sp : CharSpan) (he : editStart ≤ editEnd) (hbound : editEnd ≤ raw.length)
    (hafter : editEnd ≤ sp.start) (hsp : sp.start ≤ sp.stop) :
    let sp' : CharSpan := {
      start := sp.start - editEnd + editStart + replacement.length
      stop := sp.stop - editEnd + editStart + replacement.length
    }
    sliceChars (spliceChars raw editStart editEnd replacement) sp' = sliceChars raw sp := by
  dsimp only
  unfold sliceChars spliceChars
  have hprefixLen : (raw.take editStart ++ replacement).length = editStart + replacement.length := by
    simp only [List.length_append, List.length_take]
    omega
  have hdropGe : (raw.take editStart ++ replacement).length ≤
      sp.start - editEnd + editStart + replacement.length := by
    omega
  rw [List.drop_append, List.drop_eq_nil_of_le hdropGe, List.nil_append]
  have hdiff1 : sp.start - editEnd + editStart + replacement.length -
      (raw.take editStart ++ replacement).length = sp.start - editEnd := by
    omega
  have hdiff2 : sp.stop - editEnd + editStart + replacement.length -
      (sp.start - editEnd + editStart + replacement.length) = sp.stop - sp.start := by
    omega
  rw [hdiff1, hdiff2, List.drop_drop]
  have hsum : editEnd + (sp.start - editEnd) = sp.start := by omega
  rw [hsum]

end Formal.Text
