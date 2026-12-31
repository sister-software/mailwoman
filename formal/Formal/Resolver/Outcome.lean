/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and algebraic proofs for outcome hierarchies, outcome merging,
  and admin-containment partitioning (`packages/core/lib/resolver/outcome.ts` and
  `packages/resolver/lib/admin/containment.ts`):
  partial-order laws (`outcomeSatisfies` reflexive, antisymmetric, transitive),
  option-validation soundness (`checkOutcomeOptions`), `unionOutcomes` membership and
  contested monotonicity, `partitionByContainment` permutation, exact-tier slot
  preservation, within-tier stability, and `adminContainmentVerdict` characterization.
-/

namespace Formal.Resolver.Outcome

/-! ### Outcome Hierarchy Partial Order (`outcomeSatisfies`) -/

/-- Dot-prefix hierarchy relation on character lists: `mem = req` or `req ++ ['.']` is a prefix of `mem`. -/
def outcomeSatisfiesList (req mem : List Char) : Bool :=
  decide (mem = req) || (req ++ ['.']).isPrefixOf mem

/-- Outcome satisfaction matching `outcomeSatisfies` in `packages/core/lib/resolver/outcome.ts`. -/
def outcomeSatisfies (requested member : String) : Bool :=
  outcomeSatisfiesList requested.toList member.toList

private theorem isPrefixOf_iff_exists_append {α : Type} [BEq α] [LawfulBEq α]
    (p xs : List α) :
    p.isPrefixOf xs = true ↔ ∃ suffix, xs = p ++ suffix := by
  induction p generalizing xs with
  | nil =>
      simp [List.isPrefixOf]
  | cons a pt ih =>
      cases xs with
      | nil =>
          simp [List.isPrefixOf]
      | cons b xt =>
          simp only [List.isPrefixOf, Bool.and_eq_true, beq_iff_eq, List.cons_append,
            List.cons.injEq]
          rw [ih xt]
          constructor
          · rintro ⟨rfl, suffix, rfl⟩
            exact ⟨suffix, rfl, rfl⟩
          · rintro ⟨suffix, rfl, rfl⟩
            exact ⟨rfl, suffix, rfl⟩

theorem outcomeSatisfiesList_iff (req mem : List Char) :
    outcomeSatisfiesList req mem = true ↔
      mem = req ∨ ∃ suffix, mem = req ++ ('.' :: suffix) := by
  unfold outcomeSatisfiesList
  rw [Bool.or_eq_true, decide_eq_true_eq, isPrefixOf_iff_exists_append]
  constructor
  · rintro (hEq | ⟨suffix, hPref⟩)
    · exact Or.inl hEq
    · exact Or.inr ⟨suffix, by simpa [List.append_assoc] using hPref⟩
  · rintro (hEq | ⟨suffix, hPref⟩)
    · exact Or.inl hEq
    · exact Or.inr ⟨suffix, by simpa [List.append_assoc] using hPref⟩

/-- Reflexivity: every outcome satisfies itself. -/
theorem outcomeSatisfies_refl (x : String) : outcomeSatisfies x x = true := by
  unfold outcomeSatisfies
  exact (outcomeSatisfiesList_iff x.toList x.toList).mpr (Or.inl rfl)

/-- Antisymmetry: if `a` satisfies `b` and `b` satisfies `a`, then `a = b`. -/
theorem outcomeSatisfies_antisym {a b : String}
    (hab : outcomeSatisfies a b = true) (hba : outcomeSatisfies b a = true) :
    a = b := by
  unfold outcomeSatisfies at hab hba
  rw [outcomeSatisfiesList_iff] at hab hba
  have hListEq : a.toList = b.toList := by
    rcases hab with hEq | ⟨s1, h1⟩
    · exact hEq.symm
    · rcases hba with hEq2 | ⟨s2, h2⟩
      · exact hEq2
      · have hLen1 : b.toList.length = a.toList.length + (1 + s1.length) := by
          rw [h1, List.length_append, List.length_cons]
          omega
        have hLen2 : a.toList.length = b.toList.length + (1 + s2.length) := by
          rw [h2, List.length_append, List.length_cons]
          omega
        omega
  have hOf : String.ofList a.toList = String.ofList b.toList := congrArg String.ofList hListEq
  simpa using hOf

/-- Transitivity: if `a` is satisfied by `b` and `b` is satisfied by `c`, then `a` is satisfied by `c`. -/
theorem outcomeSatisfies_trans {a b c : String}
    (hab : outcomeSatisfies a b = true) (hbc : outcomeSatisfies b c = true) :
    outcomeSatisfies a c = true := by
  unfold outcomeSatisfies at hab hbc ⊢
  rw [outcomeSatisfiesList_iff] at hab hbc ⊢
  rcases hab with hEq1 | ⟨s1, h1⟩
  · rw [← hEq1]
    exact hbc
  · rcases hbc with hEq2 | ⟨s2, h2⟩
    · rw [hEq2]
      exact Or.inr ⟨s1, h1⟩
    · refine Or.inr ⟨s1 ++ ('.' :: s2), ?_⟩
      rw [h2, h1, List.append_assoc, List.cons_append]

/-- Whether any member satisfies any requested outcome id. -/
def outcomesSatisfy (requested members : List String) : Bool :=
  members.any fun m => requested.any fun id => outcomeSatisfies id m

/-! ### Option Validation (`checkOutcomeOptions`) -/

inductive OutcomeCheckResult where
  | ok
  | unknownOutcome (id : String)
  | hintOutsideFilter (hint : String)
  deriving DecidableEq, Repr

/-- Validates `outcomeHint` and `outcomeFilter` against `vocabulary`, matching
    `checkOutcomeOptions` in `packages/core/lib/resolver/outcome.ts`. -/
def checkOutcomeOptions (vocabulary : List String) (hint : Option String)
    (filter : Option (List String)) : OutcomeCheckResult :=
  let ids := (filter.getD []) ++ match hint with | none => [] | some h => [h]
  match ids.find? (fun id => !vocabulary.elem id) with
  | some bad => .unknownOutcome bad
  | none =>
      match hint, filter with
      | some h, some flt =>
          if flt.any (fun id => outcomeSatisfies id h) then .ok
          else .hintOutsideFilter h
      | _, _ => .ok

private theorem find?_eq_none_implies_all {α : Type} (p : α → Bool) (xs : List α)
    (hNone : xs.find? p = none) : ∀ x ∈ xs, p x = false := by
  induction xs with
  | nil => intro _ hx; cases hx
  | cons a rest ih =>
      simp only [List.find?] at hNone
      cases hpa : p a with
      | true => simp [hpa] at hNone
      | false =>
          simp only [hpa] at hNone
          intro x hx
          simp only [List.mem_cons] at hx
          rcases hx with rfl | hInRest
          · exact hpa
          · exact ih hNone x hInRest

/-- Soundness of `checkOutcomeOptions`: when both `hint` and `filter` are supplied and
    validation returns `.ok`, `hint` and every filter id belong to `vocabulary`, and
    `hint` satisfies at least one filter entry. -/
theorem checkOutcomeOptions_sound {vocabulary : List String} {h : String} {flt : List String}
    (hOk : checkOutcomeOptions vocabulary (some h) (some flt) = .ok) :
    h ∈ vocabulary ∧ (∀ id ∈ flt, id ∈ vocabulary) ∧
      ∃ id ∈ flt, outcomeSatisfies id h = true := by
  unfold checkOutcomeOptions at hOk
  dsimp only [Option.getD] at hOk
  cases hFind : (flt ++ [h]).find? (fun id => !vocabulary.elem id) with
  | some bad =>
      simp only [hFind] at hOk
      cases hOk
  | none =>
      simp only [hFind] at hOk
      have hAll := find?_eq_none_implies_all _ (flt ++ [h]) hFind
      have hInVocab : ∀ id ∈ flt ++ [h], id ∈ vocabulary := by
        intro id hid
        have hFalse := hAll id hid
        simp only [Bool.not_eq_false'] at hFalse
        exact List.elem_iff.mp hFalse
      have hHintMem : h ∈ vocabulary := hInVocab h (by simp)
      have hFltMem : ∀ id ∈ flt, id ∈ vocabulary := fun id hid =>
        hInVocab id (List.mem_append_left _ hid)
      by_cases hAny : flt.any (fun id => outcomeSatisfies id h) = true
      · rcases List.any_eq_true.mp hAny with ⟨id, hIdMem, hSat⟩
        exact ⟨hHintMem, hFltMem, id, hIdMem, hSat⟩
      · simp only [hAny, Bool.false_eq_true, ↓reduceIte] at hOk
        cases hOk

/-! ### Outcome Set Union (`unionOutcomes`) -/

/-- One outcome membership record matching `OutcomeMembership` in `outcome.ts`. -/
structure OutcomeMembership where
  outcome : String
  contested : Bool
  sources : List String
  deriving DecidableEq, Repr

/-- Deduplicates a list of strings preserving first-seen order. -/
def dedupStrings (xs : List String) : List String :=
  xs.foldl (fun acc s => if acc.elem s then acc else acc ++ [s]) []

private theorem dedupStrings_mem_iff (xs : List String) (s : String) :
    s ∈ dedupStrings xs ↔ s ∈ xs := by
  unfold dedupStrings
  suffices hGen : ∀ (acc : List String),
      s ∈ xs.foldl (fun acc x => if acc.elem x then acc else acc ++ [x]) acc ↔
        s ∈ acc ∨ s ∈ xs by
    simpa using hGen []
  induction xs with
  | nil =>
      intro acc
      simp
  | cons x rest ih =>
      intro acc
      simp only [List.foldl_cons]
      rw [ih]
      by_cases hElem : acc.elem x = true
      · simp only [hElem, ↓reduceIte]
        have hInAcc : x ∈ acc := List.elem_iff.mp hElem
        constructor
        · rintro (hA | hR)
          · exact Or.inl hA
          · exact Or.inr (List.mem_cons_of_mem x hR)
        · rintro (hA | hC)
          · exact Or.inl hA
          · simp only [List.mem_cons] at hC
            rcases hC with rfl | hR
            · exact Or.inl hInAcc
            · exact Or.inr hR
      · simp only [hElem, Bool.false_eq_true, ↓reduceIte, List.mem_append, List.mem_cons]
        grind

/-- Inserts or merges one `OutcomeMembership` entry into an accumulator list. -/
def upsertOutcome (acc : List OutcomeMembership) (m : OutcomeMembership) :
    List OutcomeMembership :=
  match acc with
  | [] => [{ outcome := m.outcome, contested := m.contested, sources := dedupStrings m.sources }]
  | hd :: tl =>
      if hd.outcome == m.outcome then
        { outcome := hd.outcome
          contested := hd.contested || m.contested
          sources := dedupStrings (hd.sources ++ m.sources) } :: tl
      else
        hd :: upsertOutcome tl m

/-- Merges two outcome membership lists without sorting by locale, preserving every
    member once with the OR of `contested` and union of `sources`. -/
def unionOutcomes (a b : List OutcomeMembership) : List OutcomeMembership :=
  (a ++ b).foldl upsertOutcome []

private theorem upsertOutcome_mem_outcome_iff (acc : List OutcomeMembership)
    (m : OutcomeMembership) (o : String) :
    o ∈ (upsertOutcome acc m).map (·.outcome) ↔
      o ∈ acc.map (·.outcome) ∨ o = m.outcome := by
  induction acc with
  | nil =>
      simp [upsertOutcome]
  | cons hd tl ih =>
      unfold upsertOutcome
      by_cases hEq : hd.outcome = m.outcome
      · have hBeq : (hd.outcome == m.outcome) = true := beq_iff_eq.mpr hEq
        simp only [hBeq, ↓reduceIte, List.map_cons, List.mem_cons]
        constructor
        · rintro (rfl | hTl)
          · exact Or.inl (Or.inl rfl)
          · exact Or.inl (Or.inr hTl)
        · rintro ((rfl | hTl) | rfl)
          · exact Or.inl rfl
          · exact Or.inr hTl
          · exact Or.inl hEq.symm
      · have hBeq : (hd.outcome == m.outcome) = false := beq_false_of_ne hEq
        simp only [hBeq, Bool.false_eq_true, ↓reduceIte, List.map_cons, List.mem_cons]
        rw [ih]
        grind

private theorem foldl_upsertOutcome_mem_outcome_iff (xs acc : List OutcomeMembership) (o : String) :
    o ∈ (xs.foldl upsertOutcome acc).map (·.outcome) ↔
      o ∈ acc.map (·.outcome) ∨ o ∈ xs.map (·.outcome) := by
  induction xs generalizing acc with
  | nil => simp
  | cons m rest ih =>
      simp only [List.foldl_cons, List.map_cons, List.mem_cons]
      rw [ih (upsertOutcome acc m), upsertOutcome_mem_outcome_iff]
      grind

/-- Membership theorem: an outcome appears in `unionOutcomes a b` if and only if it
    appears in `a` or `b` (proving set commutativity, associativity, and idempotence). -/
theorem unionOutcomes_mem_outcome_iff (a b : List OutcomeMembership) (o : String) :
    o ∈ (unionOutcomes a b).map (·.outcome) ↔
      o ∈ a.map (·.outcome) ∨ o ∈ b.map (·.outcome) := by
  unfold unionOutcomes
  rw [foldl_upsertOutcome_mem_outcome_iff]
  simp

private theorem upsertOutcome_contested_iff (acc : List OutcomeMembership)
    (m : OutcomeMembership) (o : String) :
    (∃ e ∈ upsertOutcome acc m, e.outcome = o ∧ e.contested = true) ↔
      (∃ e ∈ acc, e.outcome = o ∧ e.contested = true) ∨ (m.outcome = o ∧ m.contested = true) := by
  induction acc with
  | nil =>
      simp [upsertOutcome]
  | cons hd tl ih =>
      unfold upsertOutcome
      by_cases hEq : hd.outcome = m.outcome
      · have hBeq : (hd.outcome == m.outcome) = true := beq_iff_eq.mpr hEq
        simp only [hBeq, ↓reduceIte, List.mem_cons, exists_eq_or_imp, Bool.or_eq_true]
        constructor
        · rintro (⟨hO, hHd | hM⟩ | ⟨e, hInTl, hO, hC⟩)
          · exact Or.inl (Or.inl ⟨hO, hHd⟩)
          · exact Or.inr ⟨hEq ▸ hO, hM⟩
          · exact Or.inl (Or.inr ⟨e, hInTl, hO, hC⟩)
        · rintro ((⟨hO, hHd⟩ | ⟨e, hInTl, hO, hC⟩) | ⟨hMO, hM⟩)
          · exact Or.inl ⟨hO, Or.inl hHd⟩
          · exact Or.inr ⟨e, hInTl, hO, hC⟩
          · exact Or.inl ⟨hEq.trans hMO, Or.inr hM⟩
      · have hBeq : (hd.outcome == m.outcome) = false := beq_false_of_ne hEq
        simp only [hBeq, Bool.false_eq_true, ↓reduceIte, List.mem_cons, exists_eq_or_imp]
        rw [ih]
        grind

private theorem foldl_upsertOutcome_contested_iff (xs acc : List OutcomeMembership) (o : String) :
    (∃ e ∈ xs.foldl upsertOutcome acc, e.outcome = o ∧ e.contested = true) ↔
      (∃ e ∈ acc, e.outcome = o ∧ e.contested = true) ∨
        (∃ e ∈ xs, e.outcome = o ∧ e.contested = true) := by
  induction xs generalizing acc with
  | nil => simp
  | cons m rest ih =>
      simp only [List.foldl_cons, List.mem_cons, exists_eq_or_imp]
      rw [ih (upsertOutcome acc m), upsertOutcome_contested_iff]
      grind

/-- Contested monotonicity: an outcome is contested in `unionOutcomes a b` if and only if
    either `a` or `b` marks it contested. -/
theorem unionOutcomes_contested_iff (a b : List OutcomeMembership) (o : String) :
    (∃ e ∈ unionOutcomes a b, e.outcome = o ∧ e.contested = true) ↔
      (∃ e ∈ a, e.outcome = o ∧ e.contested = true) ∨
        (∃ e ∈ b, e.outcome = o ∧ e.contested = true) := by
  unfold unionOutcomes
  rw [foldl_upsertOutcome_contested_iff]
  simp [List.mem_append, or_and_right, exists_or]

private theorem upsertOutcome_sources_iff (acc : List OutcomeMembership)
    (m : OutcomeMembership) (o s : String) :
    (∃ e ∈ upsertOutcome acc m, e.outcome = o ∧ s ∈ e.sources) ↔
      (∃ e ∈ acc, e.outcome = o ∧ s ∈ e.sources) ∨ (m.outcome = o ∧ s ∈ m.sources) := by
  induction acc with
  | nil =>
      simp [upsertOutcome, dedupStrings_mem_iff]
  | cons hd tl ih =>
      unfold upsertOutcome
      by_cases hEq : hd.outcome = m.outcome
      · have hBeq : (hd.outcome == m.outcome) = true := beq_iff_eq.mpr hEq
        simp only [hBeq, ↓reduceIte, List.mem_cons, exists_eq_or_imp, dedupStrings_mem_iff,
          List.mem_append]
        constructor
        · rintro (⟨hO, hHd | hM⟩ | ⟨e, hInTl, hO, hS⟩)
          · exact Or.inl (Or.inl ⟨hO, hHd⟩)
          · exact Or.inr ⟨hEq ▸ hO, hM⟩
          · exact Or.inl (Or.inr ⟨e, hInTl, hO, hS⟩)
        · rintro ((⟨hO, hHd⟩ | ⟨e, hInTl, hO, hS⟩) | ⟨hMO, hM⟩)
          · exact Or.inl ⟨hO, Or.inl hHd⟩
          · exact Or.inr ⟨e, hInTl, hO, hS⟩
          · exact Or.inl ⟨hEq.trans hMO, Or.inr hM⟩
      · have hBeq : (hd.outcome == m.outcome) = false := beq_false_of_ne hEq
        simp only [hBeq, Bool.false_eq_true, ↓reduceIte, List.mem_cons, exists_eq_or_imp]
        rw [ih]
        grind

private theorem foldl_upsertOutcome_sources_iff (xs acc : List OutcomeMembership) (o s : String) :
    (∃ e ∈ xs.foldl upsertOutcome acc, e.outcome = o ∧ s ∈ e.sources) ↔
      (∃ e ∈ acc, e.outcome = o ∧ s ∈ e.sources) ∨
        (∃ e ∈ xs, e.outcome = o ∧ s ∈ e.sources) := by
  induction xs generalizing acc with
  | nil => simp
  | cons m rest ih =>
      simp only [List.foldl_cons, List.mem_cons, exists_eq_or_imp]
      rw [ih (upsertOutcome acc m), upsertOutcome_sources_iff]
      grind

/-- Source union preservation: a source appears on outcome `o` in `unionOutcomes a b`
    if and only if it appears on `o` in `a` or `b`. -/
theorem unionOutcomes_sources_iff (a b : List OutcomeMembership) (o s : String) :
    (∃ e ∈ unionOutcomes a b, e.outcome = o ∧ s ∈ e.sources) ↔
      (∃ e ∈ a, e.outcome = o ∧ s ∈ e.sources) ∨
        (∃ e ∈ b, e.outcome = o ∧ s ∈ e.sources) := by
  unfold unionOutcomes
  rw [foldl_upsertOutcome_sources_iff]
  simp [List.mem_append, or_and_right, exists_or]

/-! ### Admin-Containment Partition (`partitionByContainment` and `adminContainmentVerdict`) -/

/-- Interleaves `trues` into `true` slots and `falses` into `false` slots of `mask`. -/
def interleaveByMask {α : Type} : List Bool → List α → List α → List α
  | [], _, _ => []
  | true :: rest, t :: ts, fs => t :: interleaveByMask rest ts fs
  | true :: rest, [], fs => interleaveByMask rest [] fs
  | false :: rest, ts, f :: fs => f :: interleaveByMask rest ts fs
  | false :: rest, ts, [] => interleaveByMask rest ts []

/-- Exact specification of `partitionByContainment` from
    `packages/resolver/lib/admin/containment.ts`: within each exactness tier, contained
    rows move ahead of non-contained rows while preserving tier slot positions and
    within-group relative order. -/
def partitionByContainment {α : Type} (isContained isExact : α → Bool) (rows : List α) :
    List α :=
  let exacts := rows.filter isExact
  let inexacts := rows.filter (fun r => !isExact r)
  let reorderedExact := exacts.filter isContained ++ exacts.filter (fun r => !isContained r)
  let reorderedInexact := inexacts.filter isContained ++ inexacts.filter (fun r => !isContained r)
  interleaveByMask (rows.map isExact) reorderedExact reorderedInexact

private theorem perm_filter_partition {α : Type} (p : α → Bool) (xs : List α) :
    List.Perm (xs.filter p ++ xs.filter (fun x => !p x)) xs := by
  induction xs with
  | nil => simp
  | cons a rest ih =>
      cases hpa : p a with
      | true =>
          simp only [List.filter_cons, hpa, ↓reduceIte, Bool.not_true, Bool.false_eq_true,
            List.cons_append]
          exact List.Perm.cons a ih
      | false =>
          simp only [List.filter_cons, hpa, Bool.false_eq_true, ↓reduceIte, Bool.not_false]
          exact List.Perm.trans List.perm_middle (List.Perm.cons a ih)

private theorem interleaveByMask_perm {α : Type} (mask : List Bool) (ts fs : List α)
    (hT : ts.length = mask.count true) (hF : fs.length = mask.count false) :
    List.Perm (interleaveByMask mask ts fs) (ts ++ fs) := by
  induction mask generalizing ts fs with
  | nil =>
      have hTsNil : ts = [] := List.eq_nil_of_length_eq_zero (by simpa using hT)
      have hFsNil : fs = [] := List.eq_nil_of_length_eq_zero (by simpa using hF)
      subst hTsNil
      subst hFsNil
      simp [interleaveByMask]
  | cons b rest ih =>
      cases b with
      | true =>
          cases ts with
          | nil =>
              simp at hT
          | cons t ts' =>
              simp only [interleaveByMask, List.cons_append]
              apply List.Perm.cons t
              apply ih ts' fs
              · simp at hT; omega
              · simp at hF; exact hF
      | false =>
          cases fs with
          | nil =>
              simp at hF
          | cons f fs' =>
              simp only [interleaveByMask]
              have hRec := ih ts fs' (by simp at hT; exact hT)
                (by simp at hF; omega)
              exact List.Perm.trans (List.Perm.cons f hRec) List.perm_middle.symm

private theorem filter_length_eq_map_count {α : Type} (f : α → Bool) (rows : List α) :
    (rows.filter f).length = (rows.map f).count true ∧
      (rows.filter (fun r => !f r)).length = (rows.map f).count false := by
  induction rows with
  | nil => simp
  | cons r rest ih =>
      cases hfr : f r with
      | true =>
          simp [hfr, ih.1, ih.2]
      | false =>
          simp [hfr, ih.1, ih.2]

/-- Permutation theorem: `partitionByContainment` never drops, duplicates, or fabricates rows. -/
theorem partitionByContainment_perm {α : Type} (isContained isExact : α → Bool)
    (rows : List α) :
    List.Perm (partitionByContainment isContained isExact rows) rows := by
  unfold partitionByContainment
  have hCounts := filter_length_eq_map_count isExact rows
  have hPermExact := perm_filter_partition isContained (rows.filter isExact)
  have hPermInexact := perm_filter_partition isContained (rows.filter (fun r => !isExact r))
  have hT : ((rows.filter isExact).filter isContained ++
      (rows.filter isExact).filter (fun r => !isContained r)).length =
      (rows.map isExact).count true := by
    rw [hPermExact.length_eq, hCounts.1]
  have hF : ((rows.filter (fun r => !isExact r)).filter isContained ++
      (rows.filter (fun r => !isExact r)).filter (fun r => !isContained r)).length =
      (rows.map isExact).count false := by
    rw [hPermInexact.length_eq, hCounts.2]
  have hInter := interleaveByMask_perm (rows.map isExact) _ _ hT hF
  have hApp : List.Perm
      (((rows.filter isExact).filter isContained ++ (rows.filter isExact).filter (fun r => !isContained r)) ++
        ((rows.filter (fun r => !isExact r)).filter isContained ++ (rows.filter (fun r => !isExact r)).filter (fun r => !isContained r)))
      (rows.filter isExact ++ rows.filter (fun r => !isExact r)) :=
    List.Perm.append hPermExact hPermInexact
  exact List.Perm.trans hInter (List.Perm.trans hApp (perm_filter_partition isExact rows))

private theorem interleaveByMask_map {α : Type} (f : α → Bool) (mask : List Bool)
    (ts fs : List α)
    (hT : ts.length = mask.count true) (hF : fs.length = mask.count false)
    (hAllT : ∀ x ∈ ts, f x = true) (hAllF : ∀ x ∈ fs, f x = false) :
    (interleaveByMask mask ts fs).map f = mask := by
  induction mask generalizing ts fs with
  | nil => simp [interleaveByMask]
  | cons b rest ih =>
      cases b with
      | true =>
          cases ts with
          | nil => simp at hT
          | cons t ts' =>
              simp only [interleaveByMask, List.map_cons, hAllT t (by simp)]
              congr 1
              exact ih ts' fs (by simp at hT; omega)
                (by simp at hF; exact hF)
                (fun x hx => hAllT x (by simp [hx])) hAllF
      | false =>
          cases fs with
          | nil => simp at hF
          | cons fl fs' =>
              simp only [interleaveByMask, List.map_cons, hAllF fl (by simp)]
              congr 1
              exact ih ts fs' (by simp at hT; exact hT)
                (by simp at hF; omega)
                hAllT (fun x hx => hAllF x (by simp [hx]))

/-- Tier-slot preservation: every index keeps the exactness tier it originally held. -/
theorem partitionByContainment_preserves_exact_slots {α : Type}
    (isContained isExact : α → Bool) (rows : List α) :
    (partitionByContainment isContained isExact rows).map isExact = rows.map isExact := by
  unfold partitionByContainment
  have hCounts := filter_length_eq_map_count isExact rows
  have hPermExact := perm_filter_partition isContained (rows.filter isExact)
  have hPermInexact := perm_filter_partition isContained (rows.filter (fun r => !isExact r))
  apply interleaveByMask_map isExact (rows.map isExact)
  · rw [hPermExact.length_eq, hCounts.1]
  · rw [hPermInexact.length_eq, hCounts.2]
  · intro x hx
    have hMem := hPermExact.subset hx
    exact (List.mem_filter.mp hMem).2
  · intro x hx
    have hMem := hPermInexact.subset hx
    have hNot := (List.mem_filter.mp hMem).2
    simpa using hNot

private theorem interleaveByMask_filter {α : Type} (f : α → Bool) (mask : List Bool)
    (ts fs : List α)
    (hT : ts.length = mask.count true) (hF : fs.length = mask.count false)
    (hAllT : ∀ x ∈ ts, f x = true) (hAllF : ∀ x ∈ fs, f x = false) :
    (interleaveByMask mask ts fs).filter f = ts ∧
      (interleaveByMask mask ts fs).filter (fun x => !f x) = fs := by
  induction mask generalizing ts fs with
  | nil =>
      have hTsNil : ts = [] := List.eq_nil_of_length_eq_zero (by simpa using hT)
      have hFsNil : fs = [] := List.eq_nil_of_length_eq_zero (by simpa using hF)
      subst hTsNil
      subst hFsNil
      simp [interleaveByMask]
  | cons b rest ih =>
      cases b with
      | true =>
          cases ts with
          | nil => simp at hT
          | cons t ts' =>
              have hRec := ih ts' fs (by simp at hT; omega)
                (by simp at hF; exact hF)
                (fun x hx => hAllT x (by simp [hx])) hAllF
              simp [interleaveByMask, hAllT t (by simp), hRec.1, hRec.2]
      | false =>
          cases fs with
          | nil => simp at hF
          | cons fl fs' =>
              have hRec := ih ts fs' (by simp at hT; exact hT)
                (by simp at hF; omega)
                hAllT (fun x hx => hAllF x (by simp [hx]))
              simp [interleaveByMask, hAllF fl (by simp), hRec.1, hRec.2]

/-- Within-tier ordering and stability: inside both exact and inexact tiers, contained
    rows precede non-contained rows in their original relative order. -/
theorem partitionByContainment_tier_order {α : Type}
    (isContained isExact : α → Bool) (rows : List α) :
    (partitionByContainment isContained isExact rows).filter isExact =
        (rows.filter isExact).filter isContained ++
          (rows.filter isExact).filter (fun r => !isContained r) ∧
      (partitionByContainment isContained isExact rows).filter (fun r => !isExact r) =
        (rows.filter (fun r => !isExact r)).filter isContained ++
          (rows.filter (fun r => !isExact r)).filter (fun r => !isContained r) := by
  unfold partitionByContainment
  have hCounts := filter_length_eq_map_count isExact rows
  have hPermExact := perm_filter_partition isContained (rows.filter isExact)
  have hPermInexact := perm_filter_partition isContained (rows.filter (fun r => !isExact r))
  apply interleaveByMask_filter isExact (rows.map isExact)
  · rw [hPermExact.length_eq, hCounts.1]
  · rw [hPermInexact.length_eq, hCounts.2]
  · intro x hx
    exact (List.mem_filter.mp (hPermExact.subset hx)).2
  · intro x hx
    have hNot := (List.mem_filter.mp (hPermInexact.subset hx)).2
    simpa using hNot

/-- Admin-containment trace verdict matching `adminContainmentVerdict` in `containment.ts`. -/
inductive ContainmentVerdict where
  | contained
  | noContainedCandidate
  | unavailable
  deriving DecidableEq, Repr

def adminContainmentVerdict (stamps : List (Option Bool)) : ContainmentVerdict :=
  if stamps.any (fun s => s == some true) then
    .contained
  else if stamps.any (fun s => s.isSome) then
    .noContainedCandidate
  else
    .unavailable

theorem adminContainmentVerdict_contained_iff (stamps : List (Option Bool)) :
    adminContainmentVerdict stamps = .contained ↔ some true ∈ stamps := by
  unfold adminContainmentVerdict
  by_cases h : stamps.any (fun s => s == some true) = true
  · simp only [h, ↓reduceIte, true_iff]
    rcases List.any_eq_true.mp h with ⟨s, hs, hEq⟩
    have := beq_iff_eq.mp hEq
    subst this
    exact hs
  · simp only [h, Bool.false_eq_true, ↓reduceIte]
    constructor
    · split <;> intro hContr <;> cases hContr
    · intro hMem
      have hAny : stamps.any (fun s => s == some true) = true :=
        List.any_eq_true.mpr ⟨some true, hMem, rfl⟩
      exact absurd hAny h

theorem adminContainmentVerdict_unavailable_iff (stamps : List (Option Bool)) :
    adminContainmentVerdict stamps = .unavailable ↔ ∀ s ∈ stamps, s = none := by
  unfold adminContainmentVerdict
  constructor
  · intro hUnav s hs
    by_cases hTrue : stamps.any (fun x => x == some true) = true
    · simp [hTrue] at hUnav
    · simp only [hTrue, Bool.false_eq_true, ↓reduceIte] at hUnav
      by_cases hSome : stamps.any (fun x => x.isSome) = true
      · simp [hSome] at hUnav
      · cases s with
        | none => rfl
        | some b =>
            have : stamps.any (fun x => x.isSome) = true :=
              List.any_eq_true.mpr ⟨some b, hs, rfl⟩
            exact absurd this hSome
  · intro hAllNone
    have hNoTrue : stamps.any (fun x => x == some true) = false := by
      rw [List.any_eq_false]
      intro s hs
      simp [hAllNone s hs]
    have hNoSome : stamps.any (fun x => x.isSome) = false := by
      rw [List.any_eq_false]
      intro s hs
      simp [hAllNone s hs]
    simp [hNoTrue, hNoSome]

end Formal.Resolver.Outcome
