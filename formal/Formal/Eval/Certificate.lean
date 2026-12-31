/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Exact decimal certificate verifier for Mailwoman's `ReleaseVerdict` JSON output
  (`packages/mailwoman/tools/eval-harness/release/evaluate.ts`).
  Eliminates floating-point comparison ambiguity by comparing exact base-10
  `mantissa * 10^(-exponent)` representations (`Lean.JsonNumber`).
-/

import Formal.Eval.Verdict

namespace Formal.Eval.Certificate

/-- Exact base-10 rational value `mantissa / 10^exponent`, matching `Lean.JsonNumber`. -/
structure Decimal where
  mantissa : Int
  exponent : Nat
  deriving DecidableEq, Repr

def pow10 (n : Nat) : Int := (10 : Int) ^ n

/-- Exact strict `<` on base-10 decimals via cross-multiplication (`a < b`). -/
def Decimal.lt (a b : Decimal) : Bool :=
  decide (a.mantissa * pow10 b.exponent < b.mantissa * pow10 a.exponent)

/-- Exact non-strict `≤` on base-10 decimals via cross-multiplication (`a ≤ b`). -/
def Decimal.le (a b : Decimal) : Bool :=
  decide (a.mantissa * pow10 b.exponent ≤ b.mantissa * pow10 a.exponent)

theorem Decimal.lt_irrefl (a : Decimal) : Decimal.lt a a = false := by
  unfold Decimal.lt
  simp

theorem Decimal.le_refl (a : Decimal) : Decimal.le a a = true := by
  unfold Decimal.le
  simp

theorem Decimal.lt_implies_le {a b : Decimal} (h : Decimal.lt a b = true) :
    Decimal.le a b = true := by
  unfold Decimal.lt Decimal.le at *
  simp only [decide_eq_true_eq] at h ⊢
  omega

/-- Kind of check inside a `ReleaseVerdict`. -/
inductive CheckKind where
  | minimum
  | max_loss
  | objective
  deriving DecidableEq, Repr

/-- Discrete certificate projection of one `CheckResult` in `ReleaseVerdict`. -/
structure CheckCertificate where
  id : String
  checkKind : CheckKind
  threshold : Option Decimal
  admitted : List HeldoutProvenance
  rows : Nat
  groups : Nat
  estimate : Option Decimal
  lower : Option Decimal
  upper : Option Decimal
  claimedOutcome : ReleaseOutcome
  reasonsEmpty : Bool
  deriving DecidableEq, Repr

/-- Discrete certificate projection of a full `ReleaseVerdict` plus optional registered digests. -/
structure ReleaseCertificate where
  specVersion : String
  claimedOutcome : ReleaseOutcome
  globalReasonsEmpty : Bool
  vocabularyFails : Bool
  checks : List CheckCertificate
  inferenceRule : Option String
  unrecordedLocaleRows : Nat
  confidenceLevel : Option Decimal
  percentile : Option Decimal
  rowsIndependent : Bool
  grouping : String
  publishedSha : String
  candidateSha : String
  expectedPublishedSha : Option String
  expectedCandidateSha : Option String
  deriving DecidableEq, Repr

/-- Whether every provenance class admitted by a check is permitted for its check kind
    when evaluating two distinct models (`sameModel = false`). -/
def provenanceAdmittedValid (sameModel : Bool) (c : CheckCertificate) : Bool :=
  match c.checkKind with
  | .minimum =>
      !c.admitted.isEmpty && c.admitted.all admittedMinimum
  | .max_loss =>
      !c.admitted.isEmpty &&
        (if sameModel then true else c.admitted.all admittedComparative)
  | .objective =>
      !c.admitted.isEmpty && c.admitted.all admittedComparative

/-- Exact recomputation of a check's outcome from its interval bounds and reasons,
    mirroring lines 847–864 of `release/evaluate.ts`. -/
def expectedCheckOutcome (c : CheckCertificate) : ReleaseOutcome :=
  let zeroWidth : Bool :=
    match c.lower, c.upper with
    | some l, some u => !(Decimal.lt l u)
    | _, _ => false
  if !c.reasonsEmpty || zeroWidth || c.rows == 0 then
    .insufficient_evidence
  else
    match c.threshold, c.lower, c.upper, c.estimate with
    | some th, some l, some u, some est =>
        if Decimal.lt u th then
          .fail
        else if Decimal.le th l && Decimal.le th est then
          .pass
        else
          .insufficient_evidence
    | _, _, _, _ => .insufficient_evidence

/-- Verifies one check's claimed outcome and provenance isolation. -/
def verifyCheckCertificate (sameModel : Bool) (c : CheckCertificate) : Except String ReleaseOutcome :=
  if !provenanceAdmittedValid sameModel c then
    .error s!"check {c.id}: invalid provenance admission"
  else
    let expected := expectedCheckOutcome c
    if c.claimedOutcome != expected then
      .error s!"check {c.id}: claimed outcome does not match bounds"
    else
      .ok expected

/-- Verifies all checks in `cs`, returning the verified outcomes or the first error. -/
def verifyChecks (sameModel : Bool) : List CheckCertificate → Except String (List ReleaseOutcome)
  | [] => .ok []
  | c :: rest =>
      match verifyCheckCertificate sameModel c with
      | .error msg => .error msg
      | .ok out =>
          match verifyChecks sameModel rest with
          | .error msg => .error msg
          | .ok outs => .ok (out :: outs)

/-- Exact base-10 constants `0` and `1` for open-unit-interval bounds. -/
def decZero : Decimal := { mantissa := 0, exponent := 0 }
def decOne : Decimal := { mantissa := 1, exponent := 0 }

/-- Whether an optional decimal lies strictly inside `(0, 1)`. -/
def decimalInOpenUnitInterval (d : Option Decimal) : Bool :=
  match d with
  | some v => Decimal.lt decZero v && Decimal.lt v decOne
  | none => false

private def distinctCheckKeysAux (seen : List (String × CheckKind)) : List CheckCertificate → Bool
  | [] => true
  | c :: rest =>
      let key := (c.id, c.checkKind)
      if c.id.isEmpty || seen.elem key then
        false
      else
        distinctCheckKeysAux (key :: seen) rest

/-- Whether every check has a non-empty identifier and a unique `(id, checkKind)` pair. -/
def distinctCheckKeys (cs : List CheckCertificate) : Bool :=
  distinctCheckKeysAux [] cs

/-- Same-model provenance relaxation (`max_loss` admitting non-comparative rows) is authorized
    only when the caller explicitly pins both digests to the same non-empty SHA matching the
    certificate's artifact digests. Omitted or empty SHAs can never trigger `sameModel = true`. -/
def sameModelAuthorized (cert : ReleaseCertificate) : Bool :=
  match cert.expectedPublishedSha, cert.expectedCandidateSha with
  | some expP, some expC =>
      !expP.isEmpty && !expC.isEmpty && expP == expC &&
      cert.publishedSha == expP && cert.candidateSha == expC
  | _, _ => false

/-- Verifies that the certificate carries non-empty artifact digests and agrees with every
    caller-pinned expected digest (also rejecting empty expected digest flags). -/
def verifyExpectedDigests (cert : ReleaseCertificate) : Except String Unit :=
  if cert.publishedSha.isEmpty || cert.candidateSha.isEmpty then
    .error "empty artifact digest"
  else
    match cert.expectedPublishedSha with
    | some expP =>
        if expP.isEmpty then
          .error "empty expected published artifact digest"
        else if cert.publishedSha != expP then
          .error "published artifact digest mismatch"
        else
          match cert.expectedCandidateSha with
          | some expC =>
              if expC.isEmpty then
                .error "empty expected candidate artifact digest"
              else if cert.candidateSha != expC then
                .error "candidate artifact digest mismatch"
              else
                .ok ()
          | none => .ok ()
    | none =>
        match cert.expectedCandidateSha with
        | some expC =>
            if expC.isEmpty then
              .error "empty expected candidate artifact digest"
            else if cert.candidateSha != expC then
              .error "candidate artifact digest mismatch"
            else
              .ok ()
        | none => .ok ()

/-- Whether all global prerequisites required for a `.pass` verdict hold. -/
def globalPassPrerequisites (cert : ReleaseCertificate) : Bool :=
  let hasRule : Bool :=
    match cert.inferenceRule with
    | some r => !r.isEmpty
    | none => false
  let groupingOk : Bool := cert.rowsIndependent || cert.grouping == "metadata"
  let groupsPositive : Bool :=
    cert.rowsIndependent || cert.checks.all (fun c => c.groups > 0)
  cert.globalReasonsEmpty &&
    !cert.vocabularyFails &&
    hasRule &&
    cert.unrecordedLocaleRows == 0 &&
    decimalInOpenUnitInterval cert.confidenceLevel &&
    decimalInOpenUnitInterval cert.percentile &&
    groupingOk &&
    groupsPositive &&
    !cert.checks.isEmpty

/-- Independent certificate verifier for a `ReleaseVerdict` JSON payload. -/
def verifyReleaseCertificate (cert : ReleaseCertificate) : Except String ReleaseOutcome :=
  if cert.specVersion.isEmpty then
    .error "empty specVersion"
  else if cert.checks.isEmpty then
    .error "empty check list"
  else if !distinctCheckKeys cert.checks then
    .error "duplicate or empty check key"
  else
    match verifyExpectedDigests cert with
    | .error msg => .error msg
    | .ok () =>
        let sameModel := sameModelAuthorized cert
        match verifyChecks sameModel cert.checks with
        | .error msg => .error msg
        | .ok outcomes =>
            let expectedOverall :=
              aggregateVerdict cert.vocabularyFails cert.globalReasonsEmpty outcomes
            if cert.claimedOutcome != expectedOverall then
              .error "overall verdict disagrees with check outcomes"
            else if expectedOverall == .pass && !globalPassPrerequisites cert then
              .error "pass verdict violates global prerequisites"
            else
              .ok expectedOverall

theorem expectedCheckOutcome_pass_sound (c : CheckCertificate)
    (h : expectedCheckOutcome c = .pass) :
    c.reasonsEmpty = true ∧
    c.rows > 0 ∧
    ∃ th l u est,
      c.threshold = some th ∧
      c.lower = some l ∧
      c.upper = some u ∧
      c.estimate = some est ∧
      Decimal.lt l u = true ∧
      Decimal.le th l = true ∧
      Decimal.le th est = true := by
  unfold expectedCheckOutcome at h
  cases hre : c.reasonsEmpty with
  | false => simp [hre] at h
  | true =>
      cases hrows : c.rows with
      | zero => simp [hre, hrows] at h
      | succ r' =>
          cases hth : c.threshold with
          | none => simp [hre, hrows, hth] at h
          | some th =>
              cases hl : c.lower with
              | none => simp [hre, hrows, hth, hl] at h
              | some l =>
                  cases hu : c.upper with
                  | none => simp [hre, hrows, hth, hl, hu] at h
                  | some u =>
                      cases hest : c.estimate with
                      | none => simp [hre, hrows, hth, hl, hu, hest] at h
                      | some est =>
                          simp only [hre, hrows, hth, hl, hu, hest, Bool.not_true, Bool.false_or] at h
                          cases hlt : Decimal.lt l u with
                          | false => simp [hlt] at h
                          | true =>
                              have hrowsNe : (Nat.succ r' == 0) = false := rfl
                              simp only [hlt, hrowsNe, Bool.not_true, Bool.false_or, Bool.false_eq_true, ↓reduceIte] at h
                              cases hfail : Decimal.lt u th with
                              | true => simp [hfail] at h
                              | false =>
                                  simp only [hfail, Bool.false_eq_true, ↓reduceIte] at h
                                  cases hleL : Decimal.le th l with
                                  | false => simp [hleL] at h
                                  | true =>
                                      cases hleE : Decimal.le th est with
                                      | false => simp [hleL, hleE] at h
                                      | true =>
                                          exact ⟨rfl, Nat.succ_pos r', th, l, u, est,
                                            rfl, rfl, rfl, rfl, hlt, hleL, hleE⟩

private theorem verifyChecks_sound {sameModel : Bool} {cs : List CheckCertificate}
    {outs : List ReleaseOutcome} (h : verifyChecks sameModel cs = .ok outs) :
    outs = cs.map (·.claimedOutcome) ∧
    ∀ c ∈ cs, provenanceAdmittedValid sameModel c = true ∧ c.claimedOutcome = expectedCheckOutcome c := by
  induction cs generalizing outs with
  | nil =>
      simp only [verifyChecks, Except.ok.injEq] at h
      subst h
      exact ⟨rfl, fun _ hmem => by cases hmem⟩
  | cons c rest ih =>
      simp only [verifyChecks] at h
      cases h1 : verifyCheckCertificate sameModel c with
      | error msg => simp [h1] at h
      | ok out =>
          simp only [h1] at h
          cases h2 : verifyChecks sameModel rest with
          | error msg => simp [h2] at h
          | ok tail =>
              simp only [h2, Except.ok.injEq] at h
              subst h
              have ⟨htailEq, htailAll⟩ := ih h2
              unfold verifyCheckCertificate at h1
              cases hprov : provenanceAdmittedValid sameModel c with
              | false => simp [hprov] at h1
              | true =>
                  simp only [hprov, Bool.not_true, Bool.false_eq_true, ↓reduceIte] at h1
                  by_cases hmatch : c.claimedOutcome = expectedCheckOutcome c
                  · have hbne : (c.claimedOutcome != expectedCheckOutcome c) = false := by simp [hmatch]
                    simp only [hbne, Bool.false_eq_true, ↓reduceIte, Except.ok.injEq] at h1
                    subst h1
                    refine ⟨by simp [hmatch, htailEq], ?_⟩
                    intro x hx
                    simp only [List.mem_cons] at hx
                    rcases hx with rfl | hmem
                    · exact ⟨hprov, hmatch⟩
                    · exact htailAll x hmem
                  · have hbne : (c.claimedOutcome != expectedCheckOutcome c) = true := by
                      simp [bne_iff_ne, hmatch]
                    simp [hbne] at h1

private theorem verifyExpectedDigests_sound (cert : ReleaseCertificate)
    (h : verifyExpectedDigests cert = .ok ()) :
    cert.publishedSha.isEmpty = false ∧
    cert.candidateSha.isEmpty = false ∧
    (∀ exp, cert.expectedPublishedSha = some exp → exp.isEmpty = false ∧ cert.publishedSha = exp) ∧
    (∀ exp, cert.expectedCandidateSha = some exp → exp.isEmpty = false ∧ cert.candidateSha = exp) := by
  unfold verifyExpectedDigests at h
  cases hPubEmpty : cert.publishedSha.isEmpty with
  | true => simp [hPubEmpty] at h
  | false =>
      cases hCandEmpty : cert.candidateSha.isEmpty with
      | true => simp [hPubEmpty, hCandEmpty] at h
      | false =>
          simp only [hPubEmpty, hCandEmpty, Bool.false_or, Bool.false_eq_true, ↓reduceIte] at h
          refine ⟨rfl, rfl, ?_, ?_⟩
          · intro exp hexp
            simp only [hexp] at h
            cases he : exp.isEmpty with
            | true => simp [he] at h
            | false =>
                simp only [he, Bool.false_eq_true, ↓reduceIte] at h
                by_cases hpeq : cert.publishedSha = exp
                · exact ⟨rfl, hpeq⟩
                · have hbne : (cert.publishedSha != exp) = true := by simp [bne_iff_ne, hpeq]
                  simp [hbne] at h
          · intro exp hexp
            cases hpub : cert.expectedPublishedSha with
            | none =>
                simp only [hpub, hexp] at h
                cases he : exp.isEmpty with
                | true => simp [he] at h
                | false =>
                    simp only [he, Bool.false_eq_true, ↓reduceIte] at h
                    by_cases hceq : cert.candidateSha = exp
                    · exact ⟨rfl, hceq⟩
                    · have hbne : (cert.candidateSha != exp) = true := by simp [bne_iff_ne, hceq]
                      simp [hbne] at h
            | some expP =>
                simp only [hpub, hexp] at h
                cases heP : expP.isEmpty with
                | true => simp [heP] at h
                | false =>
                    simp only [heP, Bool.false_eq_true, ↓reduceIte] at h
                    by_cases hpeq : cert.publishedSha = expP
                    · have hbneP : (cert.publishedSha != expP) = false := by simp [hpeq]
                      simp only [hbneP, Bool.false_eq_true, ↓reduceIte] at h
                      cases heC : exp.isEmpty with
                      | true => simp [heC] at h
                      | false =>
                          simp only [heC, Bool.false_eq_true, ↓reduceIte] at h
                          by_cases hceq : cert.candidateSha = exp
                          · exact ⟨rfl, hceq⟩
                          · have hbneC : (cert.candidateSha != exp) = true := by simp [bne_iff_ne, hceq]
                            simp [hbneC] at h
                    · have hbneP : (cert.publishedSha != expP) = true := by simp [bne_iff_ne, hpeq]
                      simp [hbneP] at h

/-- Master certificate soundness theorem:
    every certificate accepted as `.ok .pass` by `verifyReleaseCertificate` satisfies
    non-empty spec/checks/digests, distinct check ids, exact artifact digest equality,
    all global prerequisites, provenance admissibility (never admitting `sameModel` on empty
    or unpinned digests), positive interval width, and threshold attainment on every check. -/
theorem verifyReleaseCertificate_pass_sound (cert : ReleaseCertificate)
    (h : verifyReleaseCertificate cert = .ok .pass) :
    cert.specVersion.isEmpty = false ∧
    cert.checks.isEmpty = false ∧
    distinctCheckKeys cert.checks = true ∧
    cert.publishedSha.isEmpty = false ∧
    cert.candidateSha.isEmpty = false ∧
    (∀ exp, cert.expectedPublishedSha = some exp → exp.isEmpty = false ∧ cert.publishedSha = exp) ∧
    (∀ exp, cert.expectedCandidateSha = some exp → exp.isEmpty = false ∧ cert.candidateSha = exp) ∧
    cert.claimedOutcome = .pass ∧
    globalPassPrerequisites cert = true ∧
    ∀ c ∈ cert.checks,
      provenanceAdmittedValid (sameModelAuthorized cert) c = true ∧
      c.claimedOutcome = .pass ∧
      c.reasonsEmpty = true ∧
      c.rows > 0 ∧
      ∃ th l u est,
        c.threshold = some th ∧
        c.lower = some l ∧
        c.upper = some u ∧
        c.estimate = some est ∧
        Decimal.lt l u = true ∧
        Decimal.le th l = true ∧
        Decimal.le th est = true := by
  unfold verifyReleaseCertificate at h
  cases hspec : cert.specVersion.isEmpty with
  | true => simp [hspec] at h
  | false =>
      cases hempty : cert.checks.isEmpty with
      | true => simp [hspec, hempty] at h
      | false =>
          cases hdist : distinctCheckKeys cert.checks with
          | false => simp [hspec, hempty, hdist] at h
          | true =>
              simp only [hspec, hempty, hdist, Bool.not_true, Bool.false_eq_true, ↓reduceIte] at h
              cases hdig : verifyExpectedDigests cert with
              | error msg => simp [hdig] at h
              | ok u =>
                  cases u
                  simp only [hdig] at h
                  have ⟨hpubNe, hcandNe, hpubEq, hcandEq⟩ := verifyExpectedDigests_sound cert hdig
                  cases hvc : verifyChecks (sameModelAuthorized cert) cert.checks with
                  | error msg => simp [hvc] at h
                  | ok outcomes =>
                      simp only [hvc] at h
                      by_cases hclaim : cert.claimedOutcome =
                          aggregateVerdict cert.vocabularyFails cert.globalReasonsEmpty outcomes
                      · have hbne : (cert.claimedOutcome !=
                            aggregateVerdict cert.vocabularyFails cert.globalReasonsEmpty outcomes) = false := by
                          simp [hclaim]
                        simp only [hbne, Bool.false_eq_true, ↓reduceIte] at h
                        cases hpre : globalPassPrerequisites cert with
                        | false =>
                            by_cases hexp :
                                aggregateVerdict cert.vocabularyFails cert.globalReasonsEmpty outcomes = .pass
                            · simp [hexp, hpre] at h
                            · have hb :
                                (aggregateVerdict cert.vocabularyFails cert.globalReasonsEmpty outcomes == .pass) = false := by
                                simp [hexp]
                              simp only [hb, Bool.false_and, Bool.false_eq_true, ↓reduceIte, Except.ok.injEq] at h
                              exact absurd h hexp
                        | true =>
                            simp only [hpre, Bool.not_true, Bool.and_false, Bool.false_eq_true, ↓reduceIte,
                              Except.ok.injEq] at h
                            have hclaimPass : cert.claimedOutcome = .pass := hclaim.trans h
                            have ⟨houtsEq, hallChecks⟩ := verifyChecks_sound hvc
                            have ⟨_, _, hallPass⟩ := (aggregateVerdict_pass_iff _ _ _).mp h
                            refine ⟨rfl, rfl, rfl, hpubNe, hcandNe, hpubEq, hcandEq, hclaimPass, rfl, ?_⟩
                            intro c hc
                            have ⟨hprov, hcexp⟩ := hallChecks c hc
                            have hcPass : c.claimedOutcome = .pass := by
                              have hmem : c.claimedOutcome ∈ outcomes := by
                                rw [houtsEq]
                                exact List.mem_map.mpr ⟨c, hc, rfl⟩
                              exact hallPass c.claimedOutcome hmem
                            have hexpPass : expectedCheckOutcome c = .pass := hcexp.symm.trans hcPass
                            have ⟨hre, hrows, hex⟩ := expectedCheckOutcome_pass_sound c hexpPass
                            exact ⟨hprov, hcPass, hre, hrows, hex⟩
                      · have hbne : (cert.claimedOutcome !=
                            aggregateVerdict cert.vocabularyFails cert.globalReasonsEmpty outcomes) = true := by
                          simp [bne_iff_ne, hclaim]
                        simp [hbne] at h

end Formal.Eval.Certificate
