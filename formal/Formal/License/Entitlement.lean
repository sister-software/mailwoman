/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and safety proofs for:
  - Proleptic Gregorian calendar dates and inclusive UTC expiry instants
    (`packages/license/crates/product-license/src/time.rs` and `packages/license/lib/product/token.ts`)
  - Commercial training and deployment entitlement checks
    (`packages/license/lib/product/entitlement.ts` and `packages/license/crates/product-license/src/entitlement.rs`)
  - Structured SPDX license expression AST and obligation algebra
    (`packages/license/lib/expression.ts` and `packages/license/lib/obligations.ts`)
-/

namespace Formal.License.Entitlement

/-- Milliseconds in one UTC day (`MS_PER_DAY` in `time.rs`). -/
def msPerDay : Int := 86400000

/-- Proleptic Gregorian leap year rule (`is_leap` in `time.rs`). -/
def isLeapYear (year : Int) : Bool :=
  (year % 4 == 0 && year % 100 != 0) || year % 400 == 0

/-- Days in month `month` (`1..12`) of `year` (`days_in_month` in `time.rs`). -/
def daysInMonth (year : Int) (month : Nat) : Nat :=
  match month with
  | 1 | 3 | 5 | 7 | 8 | 10 | 12 => 31
  | 4 | 6 | 9 | 11 => 30
  | 2 => if isLeapYear year then 29 else 28
  | _ => 0

/-- Validated Gregorian calendar date `(year, month, day)`. -/
structure CalendarDate where
  year : Nat
  month : Nat
  day : Nat
  deriving DecidableEq, Repr

/-- Exact calendar validation rejecting invalid months and JS `Date` rollover dates
    such as `2027-02-29` and `2027-02-30`. -/
def isValidCalendarDate (year month day : Nat) : Bool :=
  1 ≤ month && month ≤ 12 && 1 ≤ day && day ≤ daysInMonth (Int.ofNat year) month

/-- Parses a `YYYY-MM-DD` string using ASCII digits only (refusing full-width digits). -/
def parseAsciiNat (chars : List Char) : Option Nat :=
  if chars.isEmpty then none
  else
    chars.foldlM (fun acc ch =>
      if '0' ≤ ch && ch ≤ '9' then
        some (acc * 10 + (ch.toNat - '0'.toNat))
      else
        none) 0

def parseCalendarDate (text : String) : Option CalendarDate :=
  let cs := text.toList
  if cs.length != 10 then
    none
  else if cs[4]? != some '-' || cs[7]? != some '-' then
    none
  else
    match parseAsciiNat (cs.take 4),
          parseAsciiNat ((cs.drop 5).take 2),
          parseAsciiNat ((cs.drop 8).take 2) with
    | some y, some m, some d =>
        if isValidCalendarDate y m d then
          some { year := y, month := m, day := d }
        else
          none
    | _, _, _ => none

/-- Days since 1970-01-01 using Howard Hinnant's `days_from_civil` (`time.rs`). -/
def daysFromCivil (year : Int) (month day : Nat) : Int :=
  let y := if month ≤ 2 then year - 1 else year
  let era := (if y ≥ 0 then y else y - 399) / 400
  let yoe := y - era * 400
  let m : Int := Int.ofNat month
  let doy := (153 * (if m > 2 then m - 3 else m + 9) + 2) / 5 + Int.ofNat day - 1
  let doe := yoe * 365 + yoe / 4 - yoe / 100 + doy
  era * 146097 + doe - 719468

/-- Inclusive UTC expiry instant: `23:59:59.999Z` on `date` (`expiry_instant_ms` in `time.rs`). -/
def expiryInstantMs (d : CalendarDate) : Int :=
  daysFromCivil (Int.ofNat d.year) d.month d.day * msPerDay + msPerDay - 1

theorem parseCalendarDate_valid {text : String} {d : CalendarDate}
    (h : parseCalendarDate text = some d) :
    1 ≤ d.month ∧ d.month ≤ 12 ∧ 1 ≤ d.day ∧ d.day ≤ daysInMonth (Int.ofNat d.year) d.month := by
  unfold parseCalendarDate at h
  dsimp only at h
  split at h
  · cases h
  · split at h
    · cases h
    · cases hy : parseAsciiNat (text.toList.take 4) with
      | none => simp [hy] at h
      | some y =>
          cases hm : parseAsciiNat ((text.toList.drop 5).take 2) with
          | none => simp [hy, hm] at h
          | some m =>
              cases hd : parseAsciiNat ((text.toList.drop 8).take 2) with
              | none => simp [hy, hm, hd] at h
              | some day =>
                  simp only [hy, hm, hd] at h
                  cases hvis : isValidCalendarDate y m day with
                  | false => simp [hvis] at h
                  | true =>
                      simp only [hvis, ↓reduceIte, Option.some.injEq] at h
                      subst h
                      simp only [isValidCalendarDate, Bool.and_eq_true, decide_eq_true_eq] at hvis
                      exact ⟨hvis.1.1.1, hvis.1.1.2, hvis.1.2, hvis.2⟩

theorem isValidCalendarDate_rejects_nonleap_feb29 (year : Nat)
    (hnotleap : isLeapYear (Int.ofNat year) = false) :
    isValidCalendarDate year 2 29 = false := by
  simp only [isValidCalendarDate, daysInMonth, hnotleap]
  decide

theorem isValidCalendarDate_rejects_feb30 (year : Nat) :
    isValidCalendarDate year 2 30 = false := by
  cases h : isLeapYear (Int.ofNat year) <;> simp only [isValidCalendarDate, daysInMonth, h] <;> decide

theorem isValidCalendarDate_rejects_month_zero (year day : Nat) :
    isValidCalendarDate year 0 day = false := by
  simp [isValidCalendarDate]

theorem isValidCalendarDate_rejects_month_gt12 (year month day : Nat) (h : month > 12) :
    isValidCalendarDate year month day = false := by
  have hle : ¬ month ≤ 12 := by omega
  simp [isValidCalendarDate, hle]

/-- Adding 1 ms to an inclusive expiry instant equals `00:00:00.000Z` of the next day. -/
theorem expiryInstantMs_succ_eq_next_day_midnight (d : CalendarDate) :
    expiryInstantMs d + 1 = (daysFromCivil (Int.ofNat d.year) d.month d.day + 1) * msPerDay := by
  unfold expiryInstantMs msPerDay
  omega

/-- Product token prefix (`ProductTokenPrefix` in `token.ts`). -/
inductive TokenPrefix where
  | licenseKey     -- `mwl1`
  | trainingGrant  -- `mwt1`
  | provenance     -- `mwp1`
  | other (raw : String)
  deriving DecidableEq, Repr

def parseTokenPrefix (token : String) : TokenPrefix :=
  match token.splitOn "." with
  | ["mwl1", _, _] => .licenseKey
  | ["mwt1", _, _] => .trainingGrant
  | ["mwp1", _, _] => .provenance
  | p :: _ => .other p
  | [] => .other ""

/-- Permissions a training grant payload may carry (`TrainingPermission`). -/
inductive TrainingPermission where
  | train
  | deploy
  deriving DecidableEq, Repr

structure TrainingGrantPayload where
  grant : String
  permits : List TrainingPermission
  expires : String
  deriving DecidableEq, Repr

/-- Cryptographic + expiry verification outcome (`TrainingGrantVerification`). -/
inductive GrantVerification where
  | valid (payload : TrainingGrantPayload)
  | expired (payload : TrainingGrantPayload)
  | unknownKey
  | invalid
  deriving DecidableEq, Repr

/-- Exact refusal taxonomy matching `EntitlementRefusal` (TS) and `Refusal` (Rust). -/
inductive EntitlementRefusal where
  | missing
  | notATrainingGrant
  | invalid
  | unknownKey
  | expired
  | notPermitted
  | otherGrant
  deriving DecidableEq, Repr

inductive EntitlementAdmission where
  | admitted (grant : TrainingGrantPayload)
  | refused (code : EntitlementRefusal)
  deriving DecidableEq, Repr

def refusalOfVerification : GrantVerification → Option EntitlementRefusal
  | .valid _ => none
  | .expired _ => some .expired
  | .unknownKey => some .unknownKey
  | .invalid => some .invalid

/-- Exact model of `trainingAdmission` (TS) / `training_admission` (Rust). -/
def trainingAdmission (v : GrantVerification) : EntitlementAdmission :=
  match v with
  | .valid g =>
      if g.permits.elem .train then .admitted g
      else .refused .notPermitted
  | .expired _ => .refused .expired
  | .unknownKey => .refused .unknownKey
  | .invalid => .refused .invalid

/-- Exact model of `deploymentAdmission` (TS) / `deployment_admission` (Rust). -/
def deploymentAdmission (v : GrantVerification) (provenanceGrantID : String) : EntitlementAdmission :=
  match v with
  | .valid g =>
      if !g.permits.elem .deploy then
        .refused .notPermitted
      else if g.grant != provenanceGrantID then
        .refused .otherGrant
      else
        .admitted g
  | .expired _ => .refused .expired
  | .unknownKey => .refused .unknownKey
  | .invalid => .refused .invalid

/-- Exact model of `check_training` in `packages/license/crates/product-license/src/entitlement.rs`:
    checks missing credential, refuses `mwl1` platform keys, then delegates to `trainingAdmission`. -/
def checkTraining (rawToken : Option String) (verify : String → GrantVerification) :
    EntitlementAdmission :=
  match rawToken with
  | none => .refused .missing
  | some tok =>
      if tok.trimAscii.isEmpty then
        .refused .missing
      else
        match parseTokenPrefix tok with
        | .licenseKey => .refused .notATrainingGrant
        | _ => trainingAdmission (verify tok)

/-- Missing or whitespace-only credentials always refuse with `.missing`. -/
theorem checkTraining_refuses_missing (verify : String → GrantVerification) :
    checkTraining none verify = .refused .missing := rfl

theorem checkTraining_refuses_blank (tok : String) (verify : String → GrantVerification)
    (hblank : tok.trimAscii.isEmpty = true) :
    checkTraining (some tok) verify = .refused .missing := by
  simp [checkTraining, hblank]

/-- A platform license key (`mwl1.<payload>.<sig>`, `scope: "all"` included) never admits training,
    independent of what `verify` would return. -/
theorem checkTraining_refuses_platform_key (tok : String) (verify : String → GrantVerification)
    (hnonblank : tok.trimAscii.isEmpty = false)
    (hprefix : parseTokenPrefix tok = .licenseKey) :
    checkTraining (some tok) verify = .refused .notATrainingGrant := by
  simp [checkTraining, hnonblank, hprefix]

/-- Exact characterization of `trainingAdmission`: admitted iff valid and `.train ∈ g.permits`. -/
theorem trainingAdmission_admitted_iff (v : GrantVerification) (g : TrainingGrantPayload) :
    trainingAdmission v = .admitted g ↔ v = .valid g ∧ TrainingPermission.train ∈ g.permits := by
  cases v with
  | valid p =>
      simp only [trainingAdmission]
      by_cases hmem : TrainingPermission.train ∈ p.permits
      · have helem : p.permits.elem .train = true := List.elem_eq_true_of_mem hmem
        simp only [helem, ↓reduceIte, EntitlementAdmission.admitted.injEq,
          GrantVerification.valid.injEq]
        exact ⟨fun hEq => ⟨hEq, hEq ▸ hmem⟩, fun ⟨hEq, _⟩ => hEq⟩
      · have helem : p.permits.elem .train = false := by
          cases h : p.permits.elem .train with
          | false => rfl
          | true => exact absurd (List.mem_of_elem_eq_true h) hmem
        simp only [helem, Bool.false_eq_true, ↓reduceIte, GrantVerification.valid.injEq]
        exact ⟨(fun h => by cases h), fun ⟨hEq, hIn⟩ => absurd (hEq ▸ hIn) hmem⟩
  | expired _ => simp [trainingAdmission]
  | unknownKey => simp [trainingAdmission]
  | invalid => simp [trainingAdmission]

/-- Exact characterization of `deploymentAdmission`:
    admitted iff valid, `.deploy ∈ g.permits`, and `g.grant = provenanceGrantID`. -/
theorem deploymentAdmission_admitted_iff (v : GrantVerification) (gid : String)
    (g : TrainingGrantPayload) :
    deploymentAdmission v gid = .admitted g ↔
      v = .valid g ∧ TrainingPermission.deploy ∈ g.permits ∧ g.grant = gid := by
  cases v with
  | valid p =>
      simp only [deploymentAdmission]
      by_cases hmem : TrainingPermission.deploy ∈ p.permits
      · have helem : p.permits.elem .deploy = true := List.elem_eq_true_of_mem hmem
        simp only [helem, Bool.not_true, Bool.false_eq_true, ↓reduceIte]
        by_cases hgid : p.grant = gid
        · have hbne : (p.grant != gid) = false := by simp [hgid]
          simp only [hbne, Bool.false_eq_true, ↓reduceIte, EntitlementAdmission.admitted.injEq,
            GrantVerification.valid.injEq]
          exact ⟨fun hEq => ⟨hEq, hEq ▸ hmem, hEq ▸ hgid⟩, fun ⟨hEq, _, _⟩ => hEq⟩
        · have hbne : (p.grant != gid) = true := by simp [bne_iff_ne, hgid]
          simp only [hbne, ↓reduceIte, GrantVerification.valid.injEq]
          exact ⟨(fun h => by cases h), fun ⟨hEq, _, hGrant⟩ => absurd (hEq ▸ hGrant) hgid⟩
      · have helem : p.permits.elem .deploy = false := by
          cases h : p.permits.elem .deploy with
          | false => rfl
          | true => exact absurd (List.mem_of_elem_eq_true h) hmem
        simp only [helem, Bool.not_false, ↓reduceIte, GrantVerification.valid.injEq]
        exact ⟨(fun h => by cases h), fun ⟨hEq, hIn, _⟩ => absurd (hEq ▸ hIn) hmem⟩
  | expired _ => simp [deploymentAdmission]
  | unknownKey => simp [deploymentAdmission]
  | invalid => simp [deploymentAdmission]

/-- Expired credentials never admit training or deployment. -/
theorem expired_never_admits_training (g : TrainingGrantPayload) :
    trainingAdmission (.expired g) = .refused .expired := rfl

theorem expired_never_admits_deployment (g : TrainingGrantPayload) (gid : String) :
    deploymentAdmission (.expired g) gid = .refused .expired := rfl

/-- Provenance keys (`p*`) and license keys (`mwl1`/`mwt1`) have disjoint prefixes. -/
theorem provenance_prefix_disjoint_from_license_prefixes (tok : String)
    (hp : parseTokenPrefix tok = .provenance) :
    parseTokenPrefix tok ≠ .licenseKey ∧ parseTokenPrefix tok ≠ .trainingGrant := by
  rw [hp]
  exact ⟨by decide, by decide⟩

/-- Obligation classes (`LicenseObligation` in `packages/license/lib/obligations.ts`). -/
inductive Obligation where
  | attribution
  | shareAlike
  | sourceOffer
  deriving DecidableEq, Repr

/-- Structured SPDX license expression AST (`Atom | With | And | Or`). -/
inductive SpdxExpr where
  | atom (id : String)
  | withException (id : String) (exception : String)
  | andExpr (lhs rhs : SpdxExpr)
  | orExpr (lhs rhs : SpdxExpr)
  deriving DecidableEq, Repr

/-- Known obligations table for core dual-license identifiers. -/
def knownObligations (id : String) : Option (List Obligation) :=
  match id with
  | "AGPL-3.0-only" | "AGPL-3.0-or-later" => some [.attribution, .shareAlike, .sourceOffer]
  | "LicenseRef-Commercial" => some [.attribution]
  | "ODbL-1.0" | "CC-BY-SA-4.0" | "CC-BY-SA-3.0" | "CC-BY-SA-2.0" => some [.attribution, .shareAlike]
  | "ODC-By-1.0" | "OGL-UK-3.0" | "CDLA-Permissive-2.0" | "CC-BY-4.0"
  | "DL-DE-BY-2.0" | "etalab-2.0" | "OGDL-Taiwan-1.0" | "MIT" | "Apache-2.0" => some [.attribution]
  | "CC0-1.0" | "PDDL-1.0" | "DL-DE-ZERO-2.0" | "LicenseRef-USGov-Public-Domain" => some []
  | _ => none

/-- A licensee chooses one branch at every `OR` node and must satisfy both sides of every `AND` node.
    Returns all achievable obligation sets (a non-empty list of obligation lists when every
    referenced identifier is recognized). -/
def obligationChoices : SpdxExpr → Option (List (List Obligation))
  | .atom id => (knownObligations id).map (fun obs => [obs])
  | .withException id _ => (knownObligations id).map (fun obs => [obs])
  | .andExpr lhs rhs =>
      match obligationChoices lhs, obligationChoices rhs with
      | some ls, some rs =>
          some (ls.flatMap (fun l => rs.map (fun r => l ++ r)))
      | _, _ => none
  | .orExpr lhs rhs =>
      match obligationChoices lhs, obligationChoices rhs with
      | some ls, some rs => some (ls ++ rs)
      | _, _ => none

/-- Under `AGPL-3.0-only OR LicenseRef-Commercial`, choosing the commercial branch requires
    only `[.attribution]` (neither `shareAlike` nor `sourceOffer`). -/
theorem dual_license_commercial_branch_avoids_copyleft :
    ∃ choices,
      obligationChoices (.orExpr (.atom "AGPL-3.0-only") (.atom "LicenseRef-Commercial")) = some choices ∧
      [.attribution] ∈ choices := by
  refine ⟨[[.attribution, .shareAlike, .sourceOffer], [.attribution]], rfl, ?_⟩
  simp

/-- Unknown identifiers never silently evaluate to obligation-free (`[]`): they return `none`. -/
theorem unknown_identifier_refuses_obligations (id : String) (h : knownObligations id = none) :
    obligationChoices (.atom id) = none := by
  simp [obligationChoices, h]

end Formal.License.Entitlement
