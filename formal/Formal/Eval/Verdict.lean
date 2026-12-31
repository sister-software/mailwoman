/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and soundness proofs for Mailwoman's release-verdict evaluator
  and held-out provenance lattice
  (`packages/mailwoman/tools/eval-harness/release/evaluate.ts` and
   `packages/mailwoman/tools/eval-harness/heldout/dataset/overlap.ts`).
-/

namespace Formal.Eval

/-- The three release outcomes (`ReleaseOutcome` in `release/evaluate.ts`). -/
inductive ReleaseOutcome where
  | pass
  | fail
  | insufficient_evidence
  deriving DecidableEq, Repr

/-- Provenance classes of a held-out row (`HeldoutProvenance` in `heldout/per/country.ts`). -/
inductive HeldoutProvenance where
  | verified_unseen
  | unseen_by_candidate
  | known_overlap
  | unknown
  deriving DecidableEq, Repr

/-- Overlap audit evidence for one held-out row against the published and candidate corpora. -/
structure RowAuditEvidence where
  candidateCorpusAudited : Bool
  publishedCorpusAudited : Bool
  candidateHasInitFrom : Bool
  publishedHasInitFrom : Bool
  overlapsCandidate : Bool
  overlapsPublished : Bool
  deriving DecidableEq, Repr

/-- Exact discrete classification matching `overlap.ts` and `HOLDOUT_AND_EVALUATION.mdx`:
    - Both corpora audited with no `init_from` and no overlap with either => `verified_unseen`.
    - Candidate corpus audited with no `init_from` and no candidate overlap => `unseen_by_candidate`
      (even when the row overlaps the published model's corpus or published history is unestablished).
    - Any remaining overlap (candidate overlap, or published overlap without candidate-unseen proof) => `known_overlap`.
    - Otherwise => `unknown`. -/
def classifyProvenance (e : RowAuditEvidence) : HeldoutProvenance :=
  let overlapped := e.overlapsCandidate || e.overlapsPublished
  let verifiedUnseenAdmitted :=
    e.candidateCorpusAudited && !e.candidateHasInitFrom &&
    e.publishedCorpusAudited && !e.publishedHasInitFrom
  let unseenByCandidate :=
    e.candidateCorpusAudited && !e.candidateHasInitFrom && !e.overlapsCandidate
  if !overlapped && verifiedUnseenAdmitted then
    .verified_unseen
  else if unseenByCandidate then
    .unseen_by_candidate
  else if overlapped then
    .known_overlap
  else
    .unknown

/-- Whether a provenance class is admitted for a comparative check (neither model trained on it). -/
def admittedComparative : HeldoutProvenance → Bool
  | .verified_unseen => true
  | _ => false

/-- Whether a provenance class is admitted for a minimum check (candidate never trained on it). -/
def admittedMinimum : HeldoutProvenance → Bool
  | .verified_unseen => true
  | .unseen_by_candidate => true
  | _ => false

/-- Comparative admissibility strictly implies minimum admissibility (provenance isolation). -/
theorem comparative_implies_minimum (p : HeldoutProvenance)
    (h : admittedComparative p = true) : admittedMinimum p = true := by
  cases p <;> simp_all [admittedComparative, admittedMinimum]

/-- Any row with `init_from` on either model is never classified `verified_unseen`. -/
theorem initFrom_blocks_verified_unseen (e : RowAuditEvidence)
    (h : e.candidateHasInitFrom = true ∨ e.publishedHasInitFrom = true) :
    classifyProvenance e ≠ .verified_unseen := by
  unfold classifyProvenance
  rcases h with hc | hp
  · cases e.overlapsCandidate <;> cases e.overlapsPublished <;>
      cases e.candidateCorpusAudited <;> cases e.publishedCorpusAudited <;>
      cases e.publishedHasInitFrom <;> simp [hc]
  · cases e.overlapsCandidate <;> cases e.overlapsPublished <;>
      cases e.candidateCorpusAudited <;> cases e.candidateHasInitFrom <;>
      cases e.publishedCorpusAudited <;> simp [hp]

/-- Any candidate-corpus overlap forces `known_overlap`, blocking both comparative and minimum admission. -/
theorem candidate_overlap_forces_known_overlap (e : RowAuditEvidence)
    (h : e.overlapsCandidate = true) :
    classifyProvenance e = .known_overlap ∧
      admittedComparative (classifyProvenance e) = false ∧
      admittedMinimum (classifyProvenance e) = false := by
  simp [classifyProvenance, h, admittedComparative, admittedMinimum]

/-- Any published-corpus overlap blocks comparative admission (`verified_unseen`), while admitting
    `unseen_by_candidate` for minimum checks only when candidate history is established without overlap. -/
theorem published_overlap_blocks_comparative (e : RowAuditEvidence)
    (h : e.overlapsPublished = true) :
    classifyProvenance e ≠ .verified_unseen ∧
      admittedComparative (classifyProvenance e) = false := by
  unfold classifyProvenance
  cases e.overlapsCandidate <;> cases e.candidateCorpusAudited <;>
    cases e.candidateHasInitFrom <;> simp [h, admittedComparative]

/-- Adding candidate overlap blocks both minimum and comparative admission;
    adding published overlap blocks comparative admission (monotonicity under corpus growth). -/
theorem provenance_monotone_under_added_overlap (e : RowAuditEvidence) :
    let eCand : RowAuditEvidence := { e with overlapsCandidate := true }
    let ePub : RowAuditEvidence := { e with overlapsPublished := true }
    admittedMinimum (classifyProvenance eCand) = false ∧
      admittedComparative (classifyProvenance eCand) = false ∧
      admittedComparative (classifyProvenance ePub) = false := by
  have ⟨_, hc, hm⟩ := candidate_overlap_forces_known_overlap { e with overlapsCandidate := true } rfl
  have ⟨_, hp⟩ := published_overlap_blocks_comparative { e with overlapsPublished := true } rfl
  exact ⟨hm, hc, hp⟩

/-- Discrete per-check decision matching lines 847–864 of `release/evaluate.ts`.
    All numeric quantities are scaled integers (preserving exact order). -/
structure CheckDecisionInput where
  priorReasonsEmpty : Bool
  threshold : Option Int
  lower : Option Int
  upper : Option Int
  estimate : Option Int
  deriving DecidableEq, Repr

def decideCheckOutcome (input : CheckDecisionInput) : ReleaseOutcome :=
  let zeroWidth : Bool :=
    match input.lower, input.upper with
    | some l, some u => !(decide (u > l))
    | _, _ => false
  if !input.priorReasonsEmpty || zeroWidth then
    .insufficient_evidence
  else
    match input.threshold, input.lower, input.upper, input.estimate with
    | some th, some l, some u, some est =>
        if u < th then
          .fail
        else if l ≥ th && est ≥ th then
          .pass
        else
          .insufficient_evidence
    | _, _, _, _ => .insufficient_evidence

/-- Every passing check witnesses zero prior reasons, positive interval width (`u > l`),
    and both `lower ≥ threshold` and `estimate ≥ threshold`. -/
theorem decideCheckOutcome_pass_sound (input : CheckDecisionInput)
    (h : decideCheckOutcome input = .pass) :
    input.priorReasonsEmpty = true ∧
      ∃ th l u est,
        input.threshold = some th ∧
        input.lower = some l ∧
        input.upper = some u ∧
        input.estimate = some est ∧
        u > l ∧
        l ≥ th ∧
        est ≥ th := by
  unfold decideCheckOutcome at h
  cases hprior : input.priorReasonsEmpty with
  | false => simp [hprior] at h
  | true =>
      cases hth : input.threshold with
      | none => simp [hprior, hth] at h
      | some th =>
          cases hl : input.lower with
          | none => simp [hprior, hth, hl] at h
          | some l =>
              cases hu : input.upper with
              | none => simp [hprior, hth, hl, hu] at h
              | some u =>
                  cases hest : input.estimate with
                  | none => simp [hprior, hth, hl, hu, hest] at h
                  | some est =>
                      simp only [hprior, hth, hl, hu, hest, Bool.not_true, Bool.false_or] at h
                      by_cases hgt : u > l
                      · have hgtB : decide (u > l) = true := decide_eq_true hgt
                        simp only [hgtB, Bool.not_true, Bool.false_eq_true, ↓reduceIte] at h
                        by_cases hfail : u < th
                        · simp [hfail] at h
                        · simp only [hfail, ↓reduceIte] at h
                          by_cases hpass : l ≥ th ∧ est ≥ th
                          · exact ⟨rfl, th, l, u, est, rfl, rfl, rfl, rfl, hgt, hpass.1, hpass.2⟩
                          · have hpassB : (decide (l ≥ th) && decide (est ≥ th)) = false := by
                              cases h1 : decide (l ≥ th) <;> cases h2 : decide (est ≥ th)
                              · rfl
                              · rfl
                              · rfl
                              · exact absurd ⟨of_decide_eq_true h1, of_decide_eq_true h2⟩ hpass
                            simp [hpassB] at h
                      · have hgtB : decide (u > l) = false := decide_eq_false hgt
                        simp [hgtB] at h

/-- A zero-width interval (`upper ≤ lower`) never produces `.pass` or `.fail`. -/
theorem decideCheckOutcome_refuses_zero_width (input : CheckDecisionInput)
    (l u : Int) (hl : input.lower = some l) (hu : input.upper = some u) (hle : u ≤ l) :
    decideCheckOutcome input = .insufficient_evidence := by
  have hnotgt : ¬ u > l := by omega
  have hdec : decide (u > l) = false := decide_eq_false hnotgt
  simp [decideCheckOutcome, hl, hu, hdec]

/-- Overall verdict aggregation matching lines 886–893 of `release/evaluate.ts`. -/
def aggregateVerdict (vocabularyFails : Bool) (globalReasonsEmpty : Bool)
    (checks : List ReleaseOutcome) : ReleaseOutcome :=
  let anyFail := vocabularyFails || checks.any (fun o => o == .fail)
  let allPass := checks.all (fun o => o == .pass)
  if anyFail then
    .fail
  else if allPass && globalReasonsEmpty then
    .pass
  else
    .insufficient_evidence

/-- Master release-verdict theorem: `aggregateVerdict` returns `.pass` if and only if
    vocabulary checks did not fail, global prerequisite reasons are empty, and every check passed. -/
theorem aggregateVerdict_pass_iff (vocabularyFails globalReasonsEmpty : Bool)
    (checks : List ReleaseOutcome) :
    aggregateVerdict vocabularyFails globalReasonsEmpty checks = .pass ↔
      vocabularyFails = false ∧
      globalReasonsEmpty = true ∧
      ∀ c ∈ checks, c = .pass := by
  unfold aggregateVerdict
  constructor
  · intro h
    cases hv : vocabularyFails with
    | true => simp [hv] at h
    | false =>
        simp only [hv, Bool.false_or] at h
        cases hfail : checks.any (fun o => o == .fail) with
        | true => simp [hfail] at h
        | false =>
            simp only [hfail, Bool.false_eq_true, ↓reduceIte] at h
            cases hall : checks.all (fun o => o == .pass) with
            | false => simp [hall] at h
            | true =>
                cases hg : globalReasonsEmpty with
                | false => simp [hall, hg] at h
                | true =>
                    refine ⟨rfl, rfl, ?_⟩
                    intro c hc
                    have := List.all_eq_true.mp hall c hc
                    exact eq_of_beq this
  · rintro ⟨hv, hg, hall⟩
    have hnoFail : checks.any (fun o => o == .fail) = false := by
      cases h : checks.any (fun o => o == .fail) with
      | false => rfl
      | true =>
          rcases List.any_eq_true.mp h with ⟨c, hc, hcf⟩
          have hcp := hall c hc
          subst hcp
          simp at hcf
    have hallB : checks.all (fun o => o == .pass) = true := by
      apply List.all_eq_true.mpr
      intro c hc
      simp [hall c hc]
    simp [hv, hg, hnoFail, hallB]

/-- Failure dominates insufficient evidence: any failing check or vocabulary failure forces `.fail`. -/
theorem aggregateVerdict_fail_dominates (vocabularyFails globalReasonsEmpty : Bool)
    (checks : List ReleaseOutcome)
    (h : vocabularyFails = true ∨ ReleaseOutcome.fail ∈ checks) :
    aggregateVerdict vocabularyFails globalReasonsEmpty checks = .fail := by
  unfold aggregateVerdict
  have hany : (vocabularyFails || checks.any (fun o => o == .fail)) = true := by
    rcases h with hv | hmem
    · simp [hv]
    · have : checks.any (fun o => o == .fail) = true :=
        List.any_eq_true.mpr ⟨.fail, hmem, rfl⟩
      simp [this]
  simp [hany]

end Formal.Eval
