/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and algebraic proofs for SPDX license expressions and
  obligation summarization (`packages/license/lib/expression.ts` and
  `packages/license/lib/obligations.ts`):
  recursive-descent SPDX AST (`atom | withException | and | or`), exact DNF
  branch-obligation evaluation, soundness and completeness of `branchObligations`
  with respect to `satisfies`, Boolean lattice laws (`AND`/`OR` commutativity,
  associativity, idempotence, distributivity, monotonicity), fail-closed behavior
  on unrecognized identifiers, and flat-union dominance.
-/

namespace Formal.License.Spdx

/-- Obligation classes reported by `packages/license/lib/obligations.ts`. -/
inductive Obligation where
  | attribution
  | shareAlike
  | sourceOffer
  | useRestriction
  | noticePassThrough
  | indemnity
  | dataResidency
  | confidentiality
  | deletionOnTermination
  | thirdPartySoftwareRestriction
  deriving DecidableEq, Repr

/-- SPDX license expression AST with `WITH`, `AND`, and `OR` combinators. -/
inductive SpdxExpr where
  | atom (id : String)
  | withException (id : String) (exception : String)
  | and (lhs rhs : SpdxExpr)
  | or (lhs rhs : SpdxExpr)
  deriving DecidableEq, Repr

/-- Exact `KNOWN_OBLIGATIONS` table from `packages/license/lib/obligations.ts`.
    `none` means the identifier is unrecognized and must fail closed. -/
def knownObligations : String → Option (List Obligation)
  | "AGPL-3.0-only" => some [.attribution, .shareAlike, .sourceOffer]
  | "AGPL-3.0-or-later" => some [.attribution, .shareAlike, .sourceOffer]
  | "LicenseRef-Commercial" => some [.attribution]
  | "ODbL-1.0" => some [.attribution, .shareAlike]
  | "ODC-By-1.0" => some [.attribution]
  | "CC-BY-SA-4.0" => some [.attribution, .shareAlike]
  | "CC-BY-SA-3.0" => some [.attribution, .shareAlike]
  | "CC-BY-SA-2.0" => some [.attribution, .shareAlike]
  | "OGL-UK-3.0" => some [.attribution]
  | "CDLA-Permissive-2.0" => some [.attribution]
  | "CC-BY-4.0" => some [.attribution]
  | "CC-BY-3.0-IGO" => some [.attribution]
  | "CC0-1.0" => some []
  | "PDDL-1.0" => some []
  | "DL-DE-ZERO-2.0" => some []
  | "DL-DE-BY-2.0" => some [.attribution]
  | "LicenseRef-USGov-Public-Domain" => some []
  | "etalab-2.0" => some [.attribution]
  | "OGDL-Taiwan-1.0" => some [.attribution]
  | "LicenseRef-INEGI-Terms" => some [.attribution]
  | "LicenseRef-Vlaanderen-Gratis-Hergebruik-1.0" => some [.attribution]
  | "LicenseRef-PL-GUGiK-Open" => some []
  | "LicenseRef-swisstopo-OGD" => some [.attribution]
  | "LicenseRef-PDL-1.0" => some [.attribution]
  | "LicenseRef-StatCan-Open-Licence" => some [.attribution]
  | "LicenseRef-OGL-Yukon-2.0" => some [.attribution]
  | "LicenseRef-BR-IBGE-Open-Data" => some [.attribution]
  | "LicenseRef-GODL-India" => some [.attribution]
  | "LicenseRef-Singapore-Open-Data-1.0" => some [.attribution, .indemnity]
  | "LicenseRef-LI-LLV-OGD-2" => some [.attribution, .noticePassThrough, .useRestriction]
  | "LicenseRef-GEBCO-Operator-Election" => some [.attribution]
  | "LicenseRef-OurAirports-Public-Domain" => some []
  | "LicenseRef-WhosOnFirst-Mixed" => some [.attribution]
  | "LicenseRef-Open-GNAF-EULA-2016" => some [.attribution, .useRestriction]
  | "LicenseRef-KR-Juso-Coordinates-Domestic-Only" => some [.attribution, .dataResidency, .useRestriction]
  | "LicenseRef-UPU-POSTCODE-Proprietary" =>
      some [.confidentiality, .deletionOnTermination, .thirdPartySoftwareRestriction, .useRestriction]
  | "LicenseRef-Customer-Private" => some []
  | "MIT" => some [.attribution]
  | "Apache-2.0" => some [.attribution]
  | _ => none

/-- Base license identifier of an atomic or `WITH` leaf, stripping any exception. -/
def baseIdentifier : SpdxExpr → Option String
  | .atom id => some id
  | .withException id _ => some id
  | .and _ _ => none
  | .or _ _ => none

/-- Whether an obligation predicate `admitted` satisfies `expr` under an arbitrary
    obligation lookup table `lookup`. Unrecognized identifiers (`lookup id = none`)
    evaluate to `false` (fail closed). -/
def satisfiesWith (lookup : String → Option (List Obligation))
    (admitted : Obligation → Bool) : SpdxExpr → Bool
  | .atom id =>
      match lookup id with
      | none => false
      | some obs => obs.all admitted
  | .withException id _ =>
      match lookup id with
      | none => false
      | some obs => obs.all admitted
  | .and lhs rhs => satisfiesWith lookup admitted lhs && satisfiesWith lookup admitted rhs
  | .or lhs rhs => satisfiesWith lookup admitted lhs || satisfiesWith lookup admitted rhs

/-- Satisfaction specialized to Mailwoman's `knownObligations` table. -/
def satisfies (admitted : Obligation → Bool) (expr : SpdxExpr) : Bool :=
  satisfiesWith knownObligations admitted expr

/-- Disjunctive normal form (DNF) branch obligations: every element of the outer list is
    one compliance branch (conjunction of obligations); the expression is satisfied iff at
    least one branch is fully admitted. An empty outer list denotes unsatisfiability. -/
def branchObligationsWith (lookup : String → Option (List Obligation)) :
    SpdxExpr → List (List Obligation)
  | .atom id =>
      match lookup id with
      | none => []
      | some obs => [obs]
  | .withException id _ =>
      match lookup id with
      | none => []
      | some obs => [obs]
  | .and lhs rhs =>
      (branchObligationsWith lookup lhs).flatMap fun leftBranch =>
        (branchObligationsWith lookup rhs).map fun rightBranch =>
          leftBranch ++ rightBranch
  | .or lhs rhs =>
      branchObligationsWith lookup lhs ++ branchObligationsWith lookup rhs

/-- DNF compliance branches specialized to `knownObligations`. -/
def branchObligations (expr : SpdxExpr) : List (List Obligation) :=
  branchObligationsWith knownObligations expr

/-- Flattened leaf terms in left-to-right order (preserving `WITH` exceptions as
    `"<id> WITH <exc>"` to match `licenseExpressionTerms(..., [And, Or])`). -/
def exprTerms : SpdxExpr → List String
  | .atom id => [id]
  | .withException id exc => [s!"{id} WITH {exc}"]
  | .and lhs rhs => exprTerms lhs ++ exprTerms rhs
  | .or lhs rhs => exprTerms lhs ++ exprTerms rhs

/-- Flattened base identifiers in left-to-right order (stripping `WITH` exceptions). -/
def exprBaseIdentifiers : SpdxExpr → List String
  | .atom id => [id]
  | .withException id _ => [id]
  | .and lhs rhs => exprBaseIdentifiers lhs ++ exprBaseIdentifiers rhs
  | .or lhs rhs => exprBaseIdentifiers lhs ++ exprBaseIdentifiers rhs

/-- Flat union of known obligations across every leaf identifier in `expr`,
    matching `summarizeLicenseExpression` in `packages/license/lib/obligations.ts`. -/
def flatUnionObligationsWith (lookup : String → Option (List Obligation)) :
    SpdxExpr → List Obligation
  | .atom id =>
      match lookup id with
      | none => []
      | some obs => obs
  | .withException id _ =>
      match lookup id with
      | none => []
      | some obs => obs
  | .and lhs rhs => flatUnionObligationsWith lookup lhs ++ flatUnionObligationsWith lookup rhs
  | .or lhs rhs => flatUnionObligationsWith lookup lhs ++ flatUnionObligationsWith lookup rhs

def flatUnionObligations (expr : SpdxExpr) : List Obligation :=
  flatUnionObligationsWith knownObligations expr

/-- Canonical deduplicated summary matching `summarizeLicenseExpression` in `obligations.ts`. -/
def dedupObligations (obs : List Obligation) : List Obligation :=
  obs.foldl (fun acc o => if acc.elem o then acc else acc ++ [o]) []

/-- Unrecognized base identifiers in `expr` (preserving first-seen order). -/
def unrecognizedIdentifiers (expr : SpdxExpr) : List String :=
  (exprBaseIdentifiers expr).filter (fun id => (knownObligations id).isNone)

/-! ### Algebraic Laws and DNF Soundness/Completeness -/

/-- Fundamental DNF theorem: `admitted` satisfies `expr` if and only if there exists a
    compliance branch in `branchObligationsWith lookup expr` whose obligations are all
    admitted. -/
theorem satisfiesWith_iff_exists_branch (lookup : String → Option (List Obligation))
    (admitted : Obligation → Bool) (expr : SpdxExpr) :
    satisfiesWith lookup admitted expr = true ↔
      ∃ branch ∈ branchObligationsWith lookup expr, branch.all admitted = true := by
  induction expr with
  | atom id =>
      unfold satisfiesWith branchObligationsWith
      cases lookup id with
      | none => simp
      | some obs => simp
  | withException id exc =>
      unfold satisfiesWith branchObligationsWith
      cases lookup id with
      | none => simp
      | some obs => simp
  | and lhs rhs ihL ihR =>
      unfold satisfiesWith branchObligationsWith
      rw [Bool.and_eq_true, ihL, ihR]
      constructor
      · rintro ⟨⟨bL, hLMem, hLAll⟩, ⟨bR, hRMem, hRAll⟩⟩
        refine ⟨bL ++ bR, ?_, by simp [List.all_append, hLAll, hRAll]⟩
        exact List.mem_flatMap.mpr ⟨bL, hLMem, List.mem_map.mpr ⟨bR, hRMem, rfl⟩⟩
      · rintro ⟨branch, hMem, hAll⟩
        rcases List.mem_flatMap.mp hMem with ⟨bL, hLMem, hMap⟩
        rcases List.mem_map.mp hMap with ⟨bR, hRMem, rfl⟩
        simp only [List.all_append, Bool.and_eq_true] at hAll
        exact ⟨⟨bL, hLMem, hAll.1⟩, ⟨bR, hRMem, hAll.2⟩⟩
  | or lhs rhs ihL ihR =>
      unfold satisfiesWith branchObligationsWith
      rw [Bool.or_eq_true, ihL, ihR]
      constructor
      · rintro (⟨b, hMem, hAll⟩ | ⟨b, hMem, hAll⟩)
        · exact ⟨b, List.mem_append_left _ hMem, hAll⟩
        · exact ⟨b, List.mem_append_right _ hMem, hAll⟩
      · rintro ⟨b, hMem, hAll⟩
        rcases List.mem_append.mp hMem with hL | hR
        · exact Or.inl ⟨b, hL, hAll⟩
        · exact Or.inr ⟨b, hR, hAll⟩

/-- Specialized DNF theorem for Mailwoman's `knownObligations`. -/
theorem satisfies_iff_exists_branch (admitted : Obligation → Bool) (expr : SpdxExpr) :
    satisfies admitted expr = true ↔
      ∃ branch ∈ branchObligations expr, branch.all admitted = true :=
  satisfiesWith_iff_exists_branch knownObligations admitted expr

/-- `AND` commutativity on satisfaction. -/
theorem satisfiesWith_and_comm (lookup : String → Option (List Obligation))
    (admitted : Obligation → Bool) (a b : SpdxExpr) :
    satisfiesWith lookup admitted (.and a b) = satisfiesWith lookup admitted (.and b a) := by
  simp [satisfiesWith, Bool.and_comm]

/-- `AND` associativity on satisfaction. -/
theorem satisfiesWith_and_assoc (lookup : String → Option (List Obligation))
    (admitted : Obligation → Bool) (a b c : SpdxExpr) :
    satisfiesWith lookup admitted (.and (.and a b) c) =
      satisfiesWith lookup admitted (.and a (.and b c)) := by
  simp [satisfiesWith, Bool.and_assoc]

/-- `AND` idempotence on satisfaction. -/
theorem satisfiesWith_and_idem (lookup : String → Option (List Obligation))
    (admitted : Obligation → Bool) (a : SpdxExpr) :
    satisfiesWith lookup admitted (.and a a) = satisfiesWith lookup admitted a := by
  simp [satisfiesWith]

/-- `OR` commutativity on satisfaction. -/
theorem satisfiesWith_or_comm (lookup : String → Option (List Obligation))
    (admitted : Obligation → Bool) (a b : SpdxExpr) :
    satisfiesWith lookup admitted (.or a b) = satisfiesWith lookup admitted (.or b a) := by
  simp [satisfiesWith, Bool.or_comm]

/-- `OR` associativity on satisfaction. -/
theorem satisfiesWith_or_assoc (lookup : String → Option (List Obligation))
    (admitted : Obligation → Bool) (a b c : SpdxExpr) :
    satisfiesWith lookup admitted (.or (.or a b) c) =
      satisfiesWith lookup admitted (.or a (.or b c)) := by
  simp [satisfiesWith, Bool.or_assoc]

/-- `OR` idempotence on satisfaction. -/
theorem satisfiesWith_or_idem (lookup : String → Option (List Obligation))
    (admitted : Obligation → Bool) (a : SpdxExpr) :
    satisfiesWith lookup admitted (.or a a) = satisfiesWith lookup admitted a := by
  simp [satisfiesWith]

/-- Left distributivity of `AND` over `OR`. -/
theorem satisfiesWith_and_or_distrib_left (lookup : String → Option (List Obligation))
    (admitted : Obligation → Bool) (a b c : SpdxExpr) :
    satisfiesWith lookup admitted (.and a (.or b c)) =
      satisfiesWith lookup admitted (.or (.and a b) (.and a c)) := by
  simp [satisfiesWith, Bool.and_or_distrib_left]

/-- Left distributivity of `OR` over `AND`. -/
theorem satisfiesWith_or_and_distrib_left (lookup : String → Option (List Obligation))
    (admitted : Obligation → Bool) (a b c : SpdxExpr) :
    satisfiesWith lookup admitted (.or a (.and b c)) =
      satisfiesWith lookup admitted (.and (.or a b) (.or a c)) := by
  simp [satisfiesWith, Bool.or_and_distrib_left]

/-- Monotonicity: permitting a superset of obligations preserves satisfaction. -/
theorem satisfiesWith_mono (lookup : String → Option (List Obligation))
    {a b : Obligation → Bool} (hSub : ∀ o, a o = true → b o = true) (expr : SpdxExpr) :
    satisfiesWith lookup a expr = true → satisfiesWith lookup b expr = true := by
  induction expr with
  | atom id =>
      unfold satisfiesWith
      cases lookup id with
      | none => simp
      | some obs =>
          intro hAll
          simp only [List.all_eq_true] at hAll ⊢
          intro o ho
          exact hSub o (hAll o ho)
  | withException id exc =>
      unfold satisfiesWith
      cases lookup id with
      | none => simp
      | some obs =>
          intro hAll
          simp only [List.all_eq_true] at hAll ⊢
          intro o ho
          exact hSub o (hAll o ho)
  | and lhs rhs ihL ihR =>
      unfold satisfiesWith
      simp only [Bool.and_eq_true]
      rintro ⟨hL, hR⟩
      exact ⟨ihL hL, ihR hR⟩
  | or lhs rhs ihL ihR =>
      unfold satisfiesWith
      simp only [Bool.or_eq_true]
      rintro (hL | hR)
      · exact Or.inl (ihL hL)
      · exact Or.inr (ihR hR)

/-- Fail-closed safety: any unrecognized license identifier is unsatisfiable and
    produces zero compliance branches. -/
theorem unknown_atom_unsatisfiable (lookup : String → Option (List Obligation))
    (id : String) (hNone : lookup id = none) (admitted : Obligation → Bool) :
    satisfiesWith lookup admitted (.atom id) = false ∧
      branchObligationsWith lookup (.atom id) = [] := by
  simp [satisfiesWith, branchObligationsWith, hNone]

/-- Flat-union dominance: every obligation appearing in any DNF compliance branch
    belongs to `flatUnionObligationsWith lookup expr`. -/
theorem branch_subset_flatUnion (lookup : String → Option (List Obligation)) (expr : SpdxExpr) :
    ∀ branch ∈ branchObligationsWith lookup expr,
      ∀ o ∈ branch, o ∈ flatUnionObligationsWith lookup expr := by
  induction expr with
  | atom id =>
      unfold branchObligationsWith flatUnionObligationsWith
      cases lookup id with
      | none =>
          intro b hb
          cases hb
      | some obs =>
          intro b hb o ho
          simp only [List.mem_singleton] at hb
          subst hb
          exact ho
  | withException id exc =>
      unfold branchObligationsWith flatUnionObligationsWith
      cases lookup id with
      | none =>
          intro b hb
          cases hb
      | some obs =>
          intro b hb o ho
          simp only [List.mem_singleton] at hb
          subst hb
          exact ho
  | and lhs rhs ihL ihR =>
      unfold branchObligationsWith flatUnionObligationsWith
      intro b hb o ho
      rcases List.mem_flatMap.mp hb with ⟨bL, hLMem, hMap⟩
      rcases List.mem_map.mp hMap with ⟨bR, hRMem, rfl⟩
      rcases List.mem_append.mp ho with hInL | hInR
      · exact List.mem_append_left _ (ihL bL hLMem o hInL)
      · exact List.mem_append_right _ (ihR bR hRMem o hInR)
  | or lhs rhs ihL ihR =>
      unfold branchObligationsWith flatUnionObligationsWith
      intro b hb o ho
      rcases List.mem_append.mp hb with hL | hR
      · exact List.mem_append_left _ (ihL b hL o ho)
      · exact List.mem_append_right _ (ihR b hR o ho)

/-- Mailwoman's own dual license (`AGPL-3.0-only OR LicenseRef-Commercial`) is satisfied by
    a commercial licensee accepting only `attribution`, even though the flat union includes
    `shareAlike` and `sourceOffer`. -/
theorem mailwoman_dual_license_commercial_branch :
    let expr := SpdxExpr.or (.atom "AGPL-3.0-only") (.atom "LicenseRef-Commercial")
    satisfies (fun o => o == .attribution) expr = true ∧
      Obligation.shareAlike ∈ flatUnionObligations expr ∧
      Obligation.sourceOffer ∈ flatUnionObligations expr := by
  refine ⟨?_, ?_, ?_⟩
  · simp [satisfies, satisfiesWith, knownObligations]
  · simp [flatUnionObligations, flatUnionObligationsWith, knownObligations]
  · simp [flatUnionObligations, flatUnionObligationsWith, knownObligations]

/-- `LicenseRef-UPU-POSTCODE-Proprietary` is unsatisfiable whenever any one of
    `confidentiality`, `deletionOnTermination`, or `thirdPartySoftwareRestriction` is refused,
    and its flat union carries all four recorded obligations. -/
theorem upu_postcode_refused_without_contract_obligations (admitted : Obligation → Bool)
    (hRefused :
      admitted .confidentiality = false ∨
      admitted .deletionOnTermination = false ∨
      admitted .thirdPartySoftwareRestriction = false) :
    let expr := SpdxExpr.atom "LicenseRef-UPU-POSTCODE-Proprietary"
    satisfies admitted expr = false ∧
      Obligation.confidentiality ∈ flatUnionObligations expr ∧
      Obligation.deletionOnTermination ∈ flatUnionObligations expr ∧
      Obligation.thirdPartySoftwareRestriction ∈ flatUnionObligations expr ∧
      Obligation.useRestriction ∈ flatUnionObligations expr := by
  refine ⟨?_, ?_, ?_, ?_, ?_⟩
  · rcases hRefused with hC | hD | hT
    · simp [satisfies, satisfiesWith, knownObligations, hC]
    · simp [satisfies, satisfiesWith, knownObligations, hD]
    · simp [satisfies, satisfiesWith, knownObligations, hT]
  · simp [flatUnionObligations, flatUnionObligationsWith, knownObligations]
  · simp [flatUnionObligations, flatUnionObligationsWith, knownObligations]
  · simp [flatUnionObligations, flatUnionObligationsWith, knownObligations]
  · simp [flatUnionObligations, flatUnionObligationsWith, knownObligations]

/-! ### Linear-Time SPDX Lexer and Recursive-Descent Parser -/

/-- Whitespace predicate matching `isWhitespace` in `packages/license/lib/expression.ts`. -/
def isSpdxWhitespace (c : Char) : Bool :=
  let code := c.toNat
  code == 0x20 || (0x09 ≤ code && code ≤ 0x0D) ||
    code == 0xA0 || code == 0x1680 ||
    (0x2000 ≤ code && code ≤ 0x200A) ||
    code == 0x2028 || code == 0x2029 ||
    code == 0x202F || code == 0x205F ||
    code == 0x3000 || code == 0xFEFF

/-- ASCII case-insensitive equality against an uppercase keyword (rejects non-ASCII like `ı`). -/
def eqAsciiUpper (s upper : String) : Bool :=
  let sc := s.toList
  let uc := upper.toList
  sc.length == uc.length &&
    (sc.zip uc).all fun (a, b) =>
      let ac := a.toNat
      let bc := b.toNat
      ac == bc || (0x41 ≤ bc && bc ≤ 0x5A && ac == bc + 0x20)

/-- Lexer tokens for SPDX license expressions. -/
inductive Token where
  | lparen
  | rparen
  | kwAnd
  | kwOr
  | kwWith
  | ident (text : String)
  deriving DecidableEq, Repr

/-- Splits a character list into SPDX tokens in a single linear pass.
    Parentheses delimit tokens; `AND`, `OR`, `WITH` are recognized as keywords only as
    complete whitespace- or parenthesis-delimited words, matching SPDX 2.3 and `expression.ts`. -/
private def tokenizeAux (acc : List Token) (cur : List Char) : List Char → List Token
  | [] =>
      let acc' := if cur.isEmpty then acc else classifyWord (String.ofList cur.reverse) :: acc
      acc'.reverse
  | c :: rest =>
      if isSpdxWhitespace c then
        let acc' := if cur.isEmpty then acc else classifyWord (String.ofList cur.reverse) :: acc
        tokenizeAux acc' [] rest
      else if c == '(' then
        let acc' := if cur.isEmpty then acc else classifyWord (String.ofList cur.reverse) :: acc
        tokenizeAux (.lparen :: acc') [] rest
      else if c == ')' then
        let acc' := if cur.isEmpty then acc else classifyWord (String.ofList cur.reverse) :: acc
        tokenizeAux (.rparen :: acc') [] rest
      else
        tokenizeAux acc (c :: cur) rest
where
  classifyWord (w : String) : Token :=
    if eqAsciiUpper w "AND" then .kwAnd
    else if eqAsciiUpper w "OR" then .kwOr
    else if eqAsciiUpper w "WITH" then .kwWith
    else .ident w

def tokenizeSpdx (input : String) : List Token :=
  tokenizeAux [] [] input.toList

/- Fuel-bounded recursive-descent parser enforcing SPDX precedence:
   `atom / (expr)` > `WITH` > `AND` > `OR`.
   Returns `none` on any syntax error (trailing operator, empty parens, mismatched parens,
   or adjacent operators like `A AND OR B`). -/
mutual
  private def parseOr (fuel : Nat) (toks : List Token) : Option (SpdxExpr × List Token) :=
    match fuel with
    | 0 => none
    | f + 1 => do
        let (lhs, rest) ← parseAnd f toks
        parseOrTail f lhs rest

  private def parseOrTail (fuel : Nat) (lhs : SpdxExpr) (toks : List Token) :
      Option (SpdxExpr × List Token) :=
    match fuel, toks with
    | 0, _ => none
    | f + 1, .kwOr :: rest => do
        let (rhs, rest2) ← parseAnd f rest
        parseOrTail f (.or lhs rhs) rest2
    | _ + 1, _ => some (lhs, toks)

  private def parseAnd (fuel : Nat) (toks : List Token) : Option (SpdxExpr × List Token) :=
    match fuel with
    | 0 => none
    | f + 1 => do
        let (lhs, rest) ← parsePrimary f toks
        parseAndTail f lhs rest

  private def parseAndTail (fuel : Nat) (lhs : SpdxExpr) (toks : List Token) :
      Option (SpdxExpr × List Token) :=
    match fuel, toks with
    | 0, _ => none
    | f + 1, .kwAnd :: rest => do
        let (rhs, rest2) ← parsePrimary f rest
        parseAndTail f (.and lhs rhs) rest2
    | _ + 1, _ => some (lhs, toks)

  private def parsePrimary (fuel : Nat) (toks : List Token) : Option (SpdxExpr × List Token) :=
    match fuel, toks with
    | 0, _ => none
    | f + 1, .lparen :: rest => do
        let (inner, afterInner) ← parseOr f rest
        match afterInner with
        | .rparen :: tail => some (inner, tail)
        | _ => none
    | _ + 1, .ident id :: .kwWith :: .ident exc :: tail =>
        some (.withException id exc, tail)
    | _ + 1, .ident id :: tail =>
        some (.atom id, tail)
    | _ + 1, _ => none
end

/-- Parses a pre-tokenized SPDX token stream into an AST, returning `none` if malformed. -/
def parseTokens (toks : List Token) : Option SpdxExpr :=
  let fuel := toks.length * 4 + 8
  match parseOr fuel toks with
  | some (expr, []) => some expr
  | _ => none

/-- Parses an SPDX license expression into an AST, returning `none` if malformed. -/
def parseSpdx (input : String) : Option SpdxExpr :=
  parseTokens (tokenizeSpdx input)

/-- Verified parser precedence and syntax theorems on token streams:
    `WITH > AND > OR`, parentheses override precedence, and malformed streams fail closed. -/
theorem parseTokens_precedence_and_over_or :
    parseTokens [.ident "MIT", .kwOr, .ident "Apache-2.0", .kwAnd, .ident "CC0-1.0"] =
      some (.or (.atom "MIT") (.and (.atom "Apache-2.0") (.atom "CC0-1.0"))) := rfl

theorem parseTokens_parens_override_precedence :
    parseTokens [.lparen, .ident "MIT", .kwOr, .ident "Apache-2.0", .rparen, .kwAnd, .ident "CC0-1.0"] =
      some (.and (.or (.atom "MIT") (.atom "Apache-2.0")) (.atom "CC0-1.0")) := rfl

theorem parseTokens_with_binds_tightest :
    parseTokens [.ident "Apache-2.0", .kwWith, .ident "LLVM-exception", .kwAnd, .ident "MIT"] =
      some (.and (.withException "Apache-2.0" "LLVM-exception") (.atom "MIT")) := rfl

theorem parseTokens_rejects_malformed :
    parseTokens [.ident "MIT", .kwAnd] = none ∧
      parseTokens [.ident "A", .kwAnd, .kwOr, .ident "B"] = none ∧
      parseTokens [.lparen, .ident "MIT", .kwOr, .ident "Apache-2.0"] = none ∧
      parseTokens [] = none :=
  ⟨rfl, rfl, rfl, rfl⟩

end Formal.License.Spdx
