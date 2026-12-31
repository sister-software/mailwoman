/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and permutation, conformance-slot, and partial-order proofs
  for Mailwoman's outcome satisfaction relation and candidate partition
  (`packages/core/lib/resolver/outcome.ts` and `packages/resolver/lib/outcome/ordering.ts`).
-/

namespace Formal.Resolver

/-- Whether `member` satisfies `requested` (`outcomeSatisfies` in `outcome.ts`):
    equal to `requested`, or starts with `requested ++ "."`. -/
def outcomeSatisfies (requested member : String) : Bool :=
  member == requested || (requested.toList ++ ['.']).isPrefixOf member.toList

theorem outcomeSatisfies_iff (requested member : String) :
    outcomeSatisfies requested member = true ↔
      member = requested ∨ (requested.toList ++ ['.']) <+: member.toList := by
  unfold outcomeSatisfies
  simp [Bool.or_eq_true, List.isPrefixOf_iff_prefix]

/-- Reflexivity: every outcome satisfies itself. -/
theorem outcomeSatisfies_refl (x : String) : outcomeSatisfies x x = true := by
  rw [outcomeSatisfies_iff]
  exact Or.inl rfl

/-- Antisymmetry: `outcomeSatisfies` is a partial order (no two distinct ids satisfy each other). -/
theorem outcomeSatisfies_antisymm {a b : String}
    (hab : outcomeSatisfies a b = true) (hba : outcomeSatisfies b a = true) : a = b := by
  rw [outcomeSatisfies_iff] at hab hba
  rcases hab with rfl | ⟨ra, hra⟩
  · rfl
  · rcases hba with rfl | ⟨rb, hrb⟩
    · rfl
    · have h1 : a.toList.length + 1 ≤ b.toList.length := by
        have := congrArg List.length hra
        simp at this
        omega
      have h2 : b.toList.length + 1 ≤ a.toList.length := by
        have := congrArg List.length hrb
        simp at this
        omega
      omega

/-- Transitivity: if `b` satisfies `a` and `c` satisfies `b`, then `c` satisfies `a`. -/
theorem outcomeSatisfies_trans {a b c : String}
    (hab : outcomeSatisfies a b = true) (hbc : outcomeSatisfies b c = true) :
    outcomeSatisfies a c = true := by
  rw [outcomeSatisfies_iff] at hab hbc ⊢
  rcases hab with rfl | ⟨ra, hra⟩
  · exact hbc
  · rcases hbc with rfl | ⟨rb, hrb⟩
    · exact Or.inr ⟨ra, hra⟩
    · right
      refine ⟨ra ++ ('.' :: rb), ?_⟩
      rw [← hrb, ← hra]
      simp [List.append_assoc]

/-- Whether a candidate's outcomes satisfy at least one requested id (`outcomesSatisfy`). -/
def outcomesSatisfy (requested : List String) (members : List String) : Bool :=
  members.any (fun m => requested.any (fun id => outcomeSatisfies id m))

/-- Outcome ordering specification (`OutcomeOrder` in `ordering.ts`). -/
structure OutcomeOrder where
  hint : Option String
  headOrder : List String
  deriving DecidableEq, Repr

/-- Candidate record projected to the fields `ordering.ts` reads. -/
structure Candidate where
  id : String
  exactMatch : Bool
  country : Option String
  contextAdmits : Bool
  layer : String
  outcomes : List String
  sitelinkProminence : Option Int
  deriving DecidableEq, Repr

/-- Conformance class key (`conformanceKey` in `ordering.ts`). -/
def conformanceKey (c : Candidate) (posterior : Option (List (String × Int))) : String :=
  let exact := if c.exactMatch then "1" else "0"
  let mass :=
    match posterior with
    | none => "-"
    | some dist =>
        match c.country with
        | none => "0"
        | some cc =>
            match dist.find? (fun p => p.1 == cc) with
            | some (_, v) => if v > 0 then "1" else "0"
            | none => "0"
  let admitted := if c.contextAdmits then "1" else "0"
  exact ++ mass ++ admitted

/-- Group index of a candidate under `order` (`groupOf` in `ordering.ts`). -/
def findFirstSatisfyingIndex (member : String) : Nat → List String → Option Nat
  | _, [] => none
  | idx, reading :: rest =>
      if outcomeSatisfies reading member then some idx
      else findFirstSatisfyingIndex member (idx + 1) rest

def groupOf (c : Candidate) (order : OutcomeOrder) : Nat :=
  match order.hint with
  | some h => if outcomesSatisfy [h] c.outcomes then 0 else 1
  | none =>
      let ranks := c.outcomes.filterMap (fun m => findFirstSatisfyingIndex m 0 order.headOrder)
      match ranks with
      | [] => order.headOrder.length
      | first :: rest => rest.foldl Nat.min first

/-- Canonical data-layer rank (`LAYER_ORDER` in `ordering.ts`). -/
def layerRank (layer : String) : Nat :=
  match layer with
  | "candidate" => 0
  | "landmarks" => 1
  | "openstreetmap" => 2
  | _ => 3

/-- Stable insertion sort by a `Nat` key (preserves relative order on equal keys). -/
def insertByKey {α : Type} (key : α → Nat) (x : α) : List α → List α
  | [] => [x]
  | y :: ys =>
      if key x < key y then x :: y :: ys
      else y :: insertByKey key x ys

def stableSortByKey {α : Type} (key : α → Nat) : List α → List α
  | [] => []
  | x :: xs =>
      let rec go (acc : List α) : List α → List α
        | [] => acc
        | y :: ys => go (insertByKey key y acc) ys
      go [x] xs

private theorem insertByKey_perm {α : Type} (key : α → Nat) (x : α) (xs : List α) :
    List.Perm (insertByKey key x xs) (x :: xs) := by
  induction xs with
  | nil => exact List.Perm.refl _
  | cons y ys ih =>
      unfold insertByKey
      split
      · exact List.Perm.refl _
      · exact (List.Perm.cons y ih).trans (List.Perm.swap x y ys)

private theorem stableSortByKey_go_perm {α : Type} (key : α → Nat) (acc xs : List α) :
    List.Perm (stableSortByKey.go key acc xs) (acc ++ xs) := by
  induction xs generalizing acc with
  | nil =>
      simp [stableSortByKey.go]
  | cons y ys ih =>
      simp only [stableSortByKey.go]
      have h1 : List.Perm (stableSortByKey.go key (insertByKey key y acc) ys)
          (insertByKey key y acc ++ ys) := ih (insertByKey key y acc)
      have h2 : List.Perm (insertByKey key y acc ++ ys) ((y :: acc) ++ ys) :=
        List.Perm.append_right ys (insertByKey_perm key y acc)
      have h3 : List.Perm ((y :: acc) ++ ys) (acc ++ (y :: ys)) := by
        simpa [List.cons_append] using (List.perm_middle (a := y) (l₁ := acc) (l₂ := ys)).symm
      exact h1.trans (h2.trans h3)

theorem stableSortByKey_perm {α : Type} (key : α → Nat) (xs : List α) :
    List.Perm (stableSortByKey key xs) xs := by
  cases xs with
  | nil => exact List.Perm.refl _
  | cons x rest =>
      simpa [stableSortByKey] using stableSortByKey_go_perm key [x] rest

/-- Prominence score of a candidate (`0` fallback never reached when `allHaveProminence = true`). -/
def prominenceOf (c : Candidate) : Int :=
  c.sitelinkProminence.getD 0

/-- Selects the index of the first non-empty run with largest head `sitelinkProminence`
    (matching the `for (let i = 0; i < runs.length; i++)` loop in `orderGroup`). -/
def pickBestRun (runs : List (List Candidate)) : Option Nat :=
  let rec go (idx : Nat) (best : Option (Nat × Int)) : List (List Candidate) → Option Nat
    | [] => best.map Prod.fst
    | [] :: rest => go (idx + 1) best rest
    | (h :: _) :: rest =>
        let score := prominenceOf h
        let nextBest :=
          match best with
          | none => some (idx, score)
          | some (bi, bs) => if score > bs then some (idx, score) else some (bi, bs)
        go (idx + 1) nextBest rest
  go 0 none runs

/-- Removes and returns the head of the `k`-th run if non-empty. -/
def popRunAt (runs : List (List Candidate)) (k : Nat) : Option (Candidate × List (List Candidate)) :=
  match runs, k with
  | [], _ => none
  | (h :: t) :: rest, 0 => some (h, t :: rest)
  | [] :: _, 0 => none
  | r :: rest, k + 1 =>
      match popRunAt rest k with
      | none => none
      | some (h, rest') => some (h, r :: rest')

private theorem popRunAt_flatten_perm {runs : List (List Candidate)} {k : Nat}
    {h : Candidate} {runs' : List (List Candidate)}
    (hp : popRunAt runs k = some (h, runs')) :
    List.Perm (h :: runs'.flatten) runs.flatten := by
  induction runs generalizing k runs' with
  | nil => simp [popRunAt] at hp
  | cons r rest ih =>
      cases k with
      | zero =>
          cases r with
          | nil => simp [popRunAt] at hp
          | cons rh rt =>
              simp only [popRunAt, Option.some.injEq, Prod.mk.injEq] at hp
              rcases hp with ⟨rfl, rfl⟩
              simp [List.flatten_cons]
      | succ k' =>
          simp only [popRunAt] at hp
          cases hrec : popRunAt rest k' with
          | none => simp [hrec] at hp
          | some pair =>
              rcases pair with ⟨h0, rest'⟩
              simp only [hrec, Option.some.injEq, Prod.mk.injEq] at hp
              rcases hp with ⟨rfl, rfl⟩
              have hih := ih hrec
              simp only [List.flatten_cons]
              have h1 : List.Perm (h0 :: (r ++ rest'.flatten)) (r ++ (h0 :: rest'.flatten)) :=
                List.perm_middle.symm
              exact h1.trans (List.Perm.append_left r hih)

private theorem popRunAt_length_lt {runs : List (List Candidate)} {k : Nat}
    {h : Candidate} {runs' : List (List Candidate)}
    (hp : popRunAt runs k = some (h, runs')) :
    runs'.flatten.length < runs.flatten.length := by
  have hperm := popRunAt_flatten_perm hp
  have hlen := hperm.length_eq
  simp only [List.length_cons] at hlen
  omega

/-- K-way prominence merge terminating strictly on `runs.flatten.length`. -/
def mergeRuns (runs : List (List Candidate)) : List Candidate :=
  match pickBestRun runs with
  | none => []
  | some k =>
      match _hpop : popRunAt runs k with
      | none => []
      | some (h, runs') => h :: mergeRuns runs'
termination_by runs.flatten.length
decreasing_by exact popRunAt_length_lt _hpop

private theorem pickBestRun_go_none_iff (idx : Nat) (best : Option (Nat × Int))
    (runs : List (List Candidate)) :
    pickBestRun.go idx best runs = none ↔ best = none ∧ ∀ r ∈ runs, r = [] := by
  induction runs generalizing idx best with
  | nil =>
      cases best <;> simp [pickBestRun.go]
  | cons r rest ih =>
      cases r with
      | nil =>
          simp only [pickBestRun.go]
          rw [ih]
          simp
      | cons h t =>
          simp only [pickBestRun.go]
          rw [ih]
          cases best with
          | none => simp
          | some pair =>
              rcases pair with ⟨bi, bs⟩
              by_cases hcmp : prominenceOf h > bs <;> simp [hcmp]

private theorem pickBestRun_go_nonempty (idx : Nat) (best : Option (Nat × Int))
    (runs : List (List Candidate)) (k : Nat)
    (hbest : ∀ bi bs, best = some (bi, bs) → bi < idx)
    (hres : pickBestRun.go idx best runs = some k) :
    (∃ bi bs, best = some (bi, bs) ∧ k = bi) ∨
      (idx ≤ k ∧ ∃ h t, runs[k - idx]? = some (h :: t)) := by
  induction runs generalizing idx best with
  | nil =>
      simp only [pickBestRun.go] at hres
      cases best with
      | none => simp at hres
      | some pair =>
          rcases pair with ⟨bi, bs⟩
          simp only [Option.map_some, Option.some.injEq] at hres
          exact Or.inl ⟨bi, bs, rfl, hres.symm⟩
  | cons r rest ih =>
      cases r with
      | nil =>
          simp only [pickBestRun.go] at hres
          have hbest' : ∀ bi bs, best = some (bi, bs) → bi < idx + 1 := fun bi bs hb =>
            Nat.lt_succ_of_lt (hbest bi bs hb)
          rcases ih (idx + 1) best hbest' hres with h1 | ⟨hle, h, t, hget⟩
          · exact Or.inl h1
          · right
            refine ⟨by omega, h, t, ?_⟩
            have hsub : k - idx = (k - (idx + 1)) + 1 := by omega
            rw [hsub]
            simpa using hget
      | cons rh rt =>
          simp only [pickBestRun.go] at hres
          cases best with
          | none =>
              have hbest' : ∀ bi bs, some (idx, prominenceOf rh) = some (bi, bs) → bi < idx + 1 := by
                intro bi bs heq
                injection heq with hpair
                have : idx = bi := congrArg Prod.fst hpair
                omega
              rcases ih (idx + 1) (some (idx, prominenceOf rh)) hbest' hres with h1 | ⟨hle, h, t, hget⟩
              · rcases h1 with ⟨bi, bs, heq, rfl⟩
                injection heq with hpair
                have hbi : idx = k := congrArg Prod.fst hpair
                subst hbi
                right
                exact ⟨Nat.le_refl _, rh, rt, by simp⟩
              · right
                refine ⟨by omega, h, t, ?_⟩
                have hsub : k - idx = (k - (idx + 1)) + 1 := by omega
                rw [hsub]
                simpa using hget
          | some pair =>
              rcases pair with ⟨bi, bs⟩
              by_cases hcmp : prominenceOf rh > bs
              · simp only [hcmp, ↓reduceIte] at hres
                have hbest' : ∀ bi' bs', some (idx, prominenceOf rh) = some (bi', bs') → bi' < idx + 1 := by
                  intro bi' bs' heq
                  injection heq with hpair
                  have : idx = bi' := congrArg Prod.fst hpair
                  omega
                rcases ih (idx + 1) (some (idx, prominenceOf rh)) hbest' hres with h1 | ⟨hle, h, t, hget⟩
                · rcases h1 with ⟨bi', bs', heq, rfl⟩
                  injection heq with hpair
                  have hbi : idx = k := congrArg Prod.fst hpair
                  subst hbi
                  right
                  exact ⟨Nat.le_refl _, rh, rt, by simp⟩
                · right
                  refine ⟨by omega, h, t, ?_⟩
                  have hsub : k - idx = (k - (idx + 1)) + 1 := by omega
                  rw [hsub]
                  simpa using hget
              · simp only [hcmp, ↓reduceIte] at hres
                have hbest' : ∀ bi' bs', some (bi, bs) = some (bi', bs') → bi' < idx + 1 := by
                  intro bi' bs' heq
                  exact Nat.lt_succ_of_lt (hbest bi' bs' heq)
                rcases ih (idx + 1) (some (bi, bs)) hbest' hres with h1 | ⟨hle, h, t, hget⟩
                · exact Or.inl h1
                · right
                  refine ⟨by omega, h, t, ?_⟩
                  have hsub : k - idx = (k - (idx + 1)) + 1 := by omega
                  rw [hsub]
                  simpa using hget

private theorem popRunAt_some_of_getElem? {runs : List (List Candidate)} {k : Nat}
    {h : Candidate} {t : List Candidate} (hget : runs[k]? = some (h :: t)) :
    ∃ runs', popRunAt runs k = some (h, runs') := by
  induction runs generalizing k with
  | nil => simp at hget
  | cons r rest ih =>
      cases k with
      | zero =>
          simp only [List.getElem?_cons_zero, Option.some.injEq] at hget
          subst hget
          exact ⟨t :: rest, rfl⟩
      | succ k' =>
          simp only [List.getElem?_cons_succ] at hget
          rcases ih hget with ⟨rest', hpop⟩
          exact ⟨r :: rest', by simp [popRunAt, hpop]⟩

theorem mergeRuns_perm (runs : List (List Candidate)) :
    List.Perm (mergeRuns runs) runs.flatten := by
  fun_induction mergeRuns runs with
  | case1 runs hnone =>
      have hall : ∀ r ∈ runs, r = [] := ((pickBestRun_go_none_iff 0 none runs).mp hnone).2
      clear hnone
      have hflat : runs.flatten = [] := by
        induction runs with
        | nil => rfl
        | cons r rest ih =>
            have hr : r = [] := hall r (by simp)
            subst hr
            simpa using ih (fun x hx => hall x (by simp [hx]))
      rw [hflat]
  | case2 runs k hpick hpop =>
      have hne := pickBestRun_go_nonempty 0 none runs k (fun _ _ h => by cases h) hpick
      rcases hne with ⟨_, _, hcontr, _⟩ | ⟨_, h, t, hget⟩
      · cases hcontr
      · simp only [Nat.sub_zero] at hget
        rcases popRunAt_some_of_getElem? hget with ⟨runs', hsome⟩
        rw [hpop] at hsome
        cases hsome
  | case3 runs k hpick h runs' hpop ih =>
      exact (List.Perm.cons h ih).trans (popRunAt_flatten_perm hpop)

/-- Splits `members` into the 4 disjoint layer runs (the 3 known layers plus a trailing run
    for any unknown layer, matching the fixed `orderGroup` in `ordering.ts`). -/
def splitLayerRuns (members : List Candidate) : List (List Candidate) :=
  [
    members.filter (fun m => m.layer == "candidate"),
    members.filter (fun m => m.layer == "landmarks"),
    members.filter (fun m => m.layer == "openstreetmap"),
    members.filter (fun m =>
      m.layer != "candidate" && m.layer != "landmarks" && m.layer != "openstreetmap")
  ]

theorem splitLayerRuns_flatten_perm (members : List Candidate) :
    List.Perm (splitLayerRuns members).flatten members := by
  induction members with
  | nil => simp [splitLayerRuns]
  | cons m rest ih =>
      unfold splitLayerRuns at ih ⊢
      simp only [List.flatten_cons, List.flatten_nil, List.append_nil, List.filter_cons] at ih ⊢
      by_cases h1 : m.layer = "candidate"
      · simp [h1]
        exact ih
      · by_cases h2 : m.layer = "landmarks"
        · simp [h2]
          have hmid : List.Perm
              (rest.filter (fun x => x.layer == "candidate") ++
                (m :: (rest.filter (fun x => x.layer == "landmarks") ++
                  (rest.filter (fun x => x.layer == "openstreetmap") ++
                    rest.filter (fun x => x.layer != "candidate" && x.layer != "landmarks" && x.layer != "openstreetmap")))))
              (m :: (rest.filter (fun x => x.layer == "candidate") ++
                (rest.filter (fun x => x.layer == "landmarks") ++
                  (rest.filter (fun x => x.layer == "openstreetmap") ++
                    rest.filter (fun x => x.layer != "candidate" && x.layer != "landmarks" && x.layer != "openstreetmap"))))) :=
            List.perm_middle
          exact hmid.trans (List.Perm.cons m ih)
        · by_cases h3 : m.layer = "openstreetmap"
          · simp [h3]
            have hmid : List.Perm
                ((rest.filter (fun x => x.layer == "candidate") ++
                  rest.filter (fun x => x.layer == "landmarks")) ++
                  (m :: (rest.filter (fun x => x.layer == "openstreetmap") ++
                    rest.filter (fun x => x.layer != "candidate" && x.layer != "landmarks" && x.layer != "openstreetmap"))))
                (m :: ((rest.filter (fun x => x.layer == "candidate") ++
                  rest.filter (fun x => x.layer == "landmarks")) ++
                  (rest.filter (fun x => x.layer == "openstreetmap") ++
                    rest.filter (fun x => x.layer != "candidate" && x.layer != "landmarks" && x.layer != "openstreetmap")))) :=
              List.perm_middle
            simpa [List.append_assoc] using hmid.trans (List.Perm.cons m (by simpa [List.append_assoc] using ih))
          · simp [h1, h2, h3]
            have hmid : List.Perm
                ((rest.filter (fun x => x.layer == "candidate") ++
                  rest.filter (fun x => x.layer == "landmarks") ++
                  rest.filter (fun x => x.layer == "openstreetmap")) ++
                  (m :: rest.filter (fun x => x.layer != "candidate" && x.layer != "landmarks" && x.layer != "openstreetmap")))
                (m :: ((rest.filter (fun x => x.layer == "candidate") ++
                  rest.filter (fun x => x.layer == "landmarks") ++
                  rest.filter (fun x => x.layer == "openstreetmap")) ++
                  rest.filter (fun x => x.layer != "candidate" && x.layer != "landmarks" && x.layer != "openstreetmap"))) :=
              List.perm_middle
            simpa [List.append_assoc] using hmid.trans (List.Perm.cons m (by simpa [List.append_assoc] using ih))

/-- Pure model of `orderGroup` in `packages/resolver/lib/outcome/ordering.ts`. -/
def orderGroup (members : List Candidate) : List Candidate :=
  if members.all (fun m => m.sitelinkProminence.isSome) then
    mergeRuns (splitLayerRuns members)
  else
    stableSortByKey (fun m => layerRank m.layer) members

/-- `orderGroup` is always a permutation of its input (zero silent drops, zero `undefined` slots). -/
theorem orderGroup_perm (members : List Candidate) :
    List.Perm (orderGroup members) members := by
  unfold orderGroup
  split
  · exact (mergeRuns_perm (splitLayerRuns members)).trans (splitLayerRuns_flatten_perm members)
  · exact stableSortByKey_perm (fun m => layerRank m.layer) members

theorem orderGroup_length (members : List Candidate) :
    (orderGroup members).length = members.length :=
  (orderGroup_perm members).length_eq

/-- Removes duplicate elements while keeping the first occurrence of each element. -/
def dedupFirst {α : Type} [DecidableEq α] : List α → List α
  | [] => []
  | x :: xs => x :: (dedupFirst xs).filter (fun y => !(y == x))

private theorem dedupFirst_nodup {α : Type} [DecidableEq α] (xs : List α) :
    (dedupFirst xs).Nodup := by
  induction xs with
  | nil => simp [dedupFirst]
  | cons x rest ih =>
      simp only [dedupFirst, List.nodup_cons]
      refine ⟨?_, ih.filter _⟩
      intro hmem
      rw [List.mem_filter] at hmem
      simp at hmem

private theorem mem_dedupFirst {α : Type} [DecidableEq α] {x : α} {xs : List α} :
    x ∈ dedupFirst xs ↔ x ∈ xs := by
  induction xs with
  | nil => simp [dedupFirst]
  | cons y rest ih =>
      simp only [dedupFirst, List.mem_cons, List.mem_filter, ih]
      by_cases hxy : x = y
      · simp [hxy]
      · simp [hxy]

/-- Reorders all members of one conformance class by `groupOf`, then `orderGroup` within each group. -/
def collectGroupValues (members : List Candidate) (order : OutcomeOrder) : List Nat :=
  let keys := members.map (fun m => groupOf m order)
  let sorted := stableSortByKey id keys
  dedupFirst sorted

def reorderClass (members : List Candidate) (order : OutcomeOrder) : List Candidate :=
  let groupKeys := collectGroupValues members order
  (groupKeys.map (fun g => orderGroup (members.filter (fun m => groupOf m order == g)))).flatten

private theorem filter_append_filter_not_perm {α : Type} (p : α → Bool) (xs : List α) :
    List.Perm (xs.filter p ++ xs.filter (fun x => !p x)) xs := by
  induction xs with
  | nil => simp
  | cons x xs' ihx =>
      simp only [List.filter_cons]
      cases hp : p x with
      | true =>
          simp only [Bool.not_true, ↓reduceIte, Bool.false_eq_true]
          exact List.Perm.cons x ihx
      | false =>
          simp only [Bool.not_false, ↓reduceIte, Bool.false_eq_true]
          exact List.perm_middle.trans (List.Perm.cons x ihx)

private theorem filter_partition_perm {α : Type} (key : α → Nat) (xs : List α)
    (ks : List Nat) (hnodup : ks.Nodup) (hcover : ∀ x ∈ xs, key x ∈ ks) :
    List.Perm ((ks.map (fun k => xs.filter (fun x => key x == k))).flatten) xs := by
  induction ks generalizing xs with
  | nil =>
      cases xs with
      | nil => simp
      | cons x _ =>
          have := hcover x (by simp)
          simp at this
  | cons k rest ih =>
      rw [List.nodup_cons] at hnodup
      simp only [List.map_cons, List.flatten_cons]
      have hsplit : List.Perm (xs.filter (fun x => key x == k) ++ xs.filter (fun x => !(key x == k))) xs :=
        filter_append_filter_not_perm (fun x => key x == k) xs
      have hrest_eq :
          rest.map (fun k' => xs.filter (fun x => key x == k')) =
          rest.map (fun k' => (xs.filter (fun x => !(key x == k))).filter (fun x => key x == k')) := by
        apply List.map_congr_left
        intro k' hk'
        have hne : k' ≠ k := fun heq => hnodup.1 (heq ▸ hk')
        rw [List.filter_filter]
        apply List.filter_congr
        intro x _
        by_cases hx : key x = k'
        · simp [hx, hne]
        · simp [hx]
      rw [hrest_eq]
      have hcover' : ∀ x ∈ xs.filter (fun x => !(key x == k)), key x ∈ rest := by
        intro x hx
        rw [List.mem_filter] at hx
        have hmem := hcover x hx.1
        rw [List.mem_cons] at hmem
        rcases hmem with heq | hrest
        · simp [heq] at hx
        · exact hrest
      have hih := ih (xs.filter (fun x => !(key x == k))) hnodup.2 hcover'
      exact (List.Perm.append_left _ hih).trans hsplit

private theorem flatten_map_perm {α β : Type} (f g : α → List β) (xs : List α)
    (h : ∀ x ∈ xs, List.Perm (f x) (g x)) :
    List.Perm (xs.map f).flatten (xs.map g).flatten := by
  induction xs with
  | nil => simp
  | cons x rest ih =>
      simp only [List.map_cons, List.flatten_cons]
      exact (h x (by simp)).append (ih (fun y hy => h y (by simp [hy])))

theorem reorderClass_perm (members : List Candidate) (order : OutcomeOrder) :
    List.Perm (reorderClass members order) members := by
  unfold reorderClass collectGroupValues
  let ks := dedupFirst (stableSortByKey id (members.map (fun m => groupOf m order)))
  have h1 : List.Perm
      (ks.map (fun g => orderGroup (members.filter (fun m => groupOf m order == g)))).flatten
      (ks.map (fun g => members.filter (fun m => groupOf m order == g))).flatten :=
    flatten_map_perm _ _ ks (fun g _ => orderGroup_perm _)
  have hnodup : ks.Nodup := dedupFirst_nodup _
  have hcover : ∀ m ∈ members, groupOf m order ∈ ks := by
    intro m hm
    rw [mem_dedupFirst]
    have hperm := stableSortByKey_perm id (members.map (fun m => groupOf m order))
    rw [hperm.mem_iff]
    exact List.mem_map.mpr ⟨m, hm, rfl⟩
  exact h1.trans (filter_partition_perm (fun m => groupOf m order) members ks hnodup hcover)

/-- Refills the positions of `ranked` whose `conformanceKey` equals `key` with the elements of
    `replacement` in order, leaving every other position untouched. -/
def refillClass (key : String) (posterior : Option (List (String × Int))) :
    List Candidate → List Candidate → List Candidate
  | [], _ => []
  | c :: rest, repl =>
      if conformanceKey c posterior == key then
        match repl with
        | [] => c :: rest
        | r :: repl' => r :: refillClass key posterior rest repl'
      else
        c :: refillClass key posterior rest repl

private theorem refillClass_filter_and_key (key : String) (posterior : Option (List (String × Int)))
    (xs repl : List Candidate)
    (hlen : repl.length = (xs.filter (fun c => conformanceKey c posterior == key)).length)
    (hall : ∀ r ∈ repl, (conformanceKey r posterior == key) = true) :
    (refillClass key posterior xs repl).filter (fun c => conformanceKey c posterior == key) = repl ∧
      (refillClass key posterior xs repl).filter (fun c => !(conformanceKey c posterior == key)) =
        xs.filter (fun c => !(conformanceKey c posterior == key)) ∧
      (refillClass key posterior xs repl).map (fun c => conformanceKey c posterior) =
        xs.map (fun c => conformanceKey c posterior) := by
  induction xs generalizing repl with
  | nil =>
      cases repl with
      | nil => simp [refillClass]
      | cons _ _ => simp at hlen
  | cons c rest ih =>
      simp only [refillClass]
      by_cases hck : conformanceKey c posterior = key
      · have hckB : (conformanceKey c posterior == key) = true := by simp [hck]
        simp only [hckB, ↓reduceIte]
        have hfilt : (c :: rest).filter (fun x => conformanceKey x posterior == key) =
            c :: rest.filter (fun x => conformanceKey x posterior == key) := by
          simp [hckB]
        rw [hfilt] at hlen
        cases repl with
        | nil => simp at hlen
        | cons r repl' =>
            have hrB : (conformanceKey r posterior == key) = true := hall r (by simp)
            have hrKey : conformanceKey r posterior = key := eq_of_beq hrB
            have hlen' : repl'.length = (rest.filter (fun x => conformanceKey x posterior == key)).length := by
              simp at hlen
              omega
            have hall' : ∀ x ∈ repl', (conformanceKey x posterior == key) = true :=
              fun x hx => hall x (by simp [hx])
            have ⟨hf1, hf2, hmap⟩ := ih repl' hlen' hall'
            refine ⟨?_, ?_, ?_⟩
            · simp [hrB, hf1]
            · simp [hrB, hckB, hf2]
            · simp [hrKey, hck, hmap]
      · have hckB : (conformanceKey c posterior == key) = false := by simp [hck]
        simp only [hckB, Bool.false_eq_true, ↓reduceIte]
        have hfilt : (c :: rest).filter (fun x => conformanceKey x posterior == key) =
            rest.filter (fun x => conformanceKey x posterior == key) := by
          simp [hckB]
        rw [hfilt] at hlen
        have ⟨hf1, hf2, hmap⟩ := ih repl hlen hall
        refine ⟨?_, ?_, ?_⟩
        · simp [hckB, hf1]
        · simp [hckB, hf2]
        · simp [hmap]

private theorem refillClass_perm_and_key (key : String) (posterior : Option (List (String × Int)))
    (xs repl : List Candidate)
    (hperm : List.Perm repl (xs.filter (fun c => conformanceKey c posterior == key))) :
    List.Perm (refillClass key posterior xs repl) xs ∧
      (refillClass key posterior xs repl).map (fun c => conformanceKey c posterior) =
        xs.map (fun c => conformanceKey c posterior) := by
  have hlen : repl.length = (xs.filter (fun c => conformanceKey c posterior == key)).length :=
    hperm.length_eq
  have hall : ∀ r ∈ repl, (conformanceKey r posterior == key) = true := by
    intro r hr
    have hmem := hperm.subset hr
    rw [List.mem_filter] at hmem
    exact hmem.2
  have ⟨hf1, hf2, hmap⟩ := refillClass_filter_and_key key posterior xs repl hlen hall
  refine ⟨?_, hmap⟩
  let p : Candidate → Bool := fun c => conformanceKey c posterior == key
  have h1 : List.Perm (refillClass key posterior xs repl)
      ((refillClass key posterior xs repl).filter p ++
        (refillClass key posterior xs repl).filter (fun c => !p c)) :=
    (filter_append_filter_not_perm p (refillClass key posterior xs repl)).symm
  have h2 : List.Perm
      ((refillClass key posterior xs repl).filter p ++
        (refillClass key posterior xs repl).filter (fun c => !p c))
      (xs.filter p ++ xs.filter (fun c => !p c)) := by
    rw [hf1, hf2]
    exact List.Perm.append_right _ hperm
  exact h1.trans (h2.trans (filter_append_filter_not_perm p xs))

/-- Pure model of `partitionByOutcome` in `packages/resolver/lib/outcome/ordering.ts`.
    Reorders candidates within each conformance class while keeping every conformance class's
    slot indices fixed. -/
def partitionByOutcome (ranked : List Candidate) (order : OutcomeOrder)
    (posterior : Option (List (String × Int))) : List Candidate :=
  if order.hint.isNone && order.headOrder.isEmpty then
    ranked
  else
    let keys := dedupFirst (ranked.map (fun c => conformanceKey c posterior))
    keys.foldl (fun acc key =>
      let members := acc.filter (fun c => conformanceKey c posterior == key)
      let reordered := reorderClass members order
      refillClass key posterior acc reordered) ranked

private theorem partitionByOutcome_fold_inv (order : OutcomeOrder)
    (posterior : Option (List (String × Int))) (keys : List String) (acc : List Candidate) :
    List.Perm (keys.foldl (fun cur key =>
      refillClass key posterior cur
        (reorderClass (cur.filter (fun c => conformanceKey c posterior == key)) order)) acc) acc ∧
    (keys.foldl (fun cur key =>
      refillClass key posterior cur
        (reorderClass (cur.filter (fun c => conformanceKey c posterior == key)) order)) acc).map
        (fun c => conformanceKey c posterior) =
      acc.map (fun c => conformanceKey c posterior) := by
  induction keys generalizing acc with
  | nil =>
      exact ⟨List.Perm.refl _, rfl⟩
  | cons k rest ih =>
      simp only [List.foldl_cons]
      let nextAcc := refillClass k posterior acc
        (reorderClass (acc.filter (fun c => conformanceKey c posterior == k)) order)
      have hreord :
          List.Perm (reorderClass (acc.filter (fun c => conformanceKey c posterior == k)) order)
            (acc.filter (fun c => conformanceKey c posterior == k)) :=
        reorderClass_perm _ order
      have ⟨hstepPerm, hstepKey⟩ := refillClass_perm_and_key k posterior acc _ hreord
      have ⟨hrestPerm, hrestKey⟩ := ih nextAcc
      exact ⟨hrestPerm.trans hstepPerm, hrestKey.trans hstepKey⟩

/-- `partitionByOutcome` is a permutation of its input: no candidate is ever dropped or duplicated. -/
theorem partitionByOutcome_perm (ranked : List Candidate) (order : OutcomeOrder)
    (posterior : Option (List (String × Int))) :
    List.Perm (partitionByOutcome ranked order posterior) ranked := by
  unfold partitionByOutcome
  split
  · exact List.Perm.refl _
  · exact (partitionByOutcome_fold_inv order posterior _ ranked).1

/-- `partitionByOutcome` preserves exact length. -/
theorem partitionByOutcome_length (ranked : List Candidate) (order : OutcomeOrder)
    (posterior : Option (List (String × Int))) :
    (partitionByOutcome ranked order posterior).length = ranked.length :=
  (partitionByOutcome_perm ranked order posterior).length_eq

/-- `partitionByOutcome` preserves the `conformanceKey` at every slot index:
    a lower-conformance candidate can never cross into a higher-conformance slot. -/
theorem partitionByOutcome_preserves_conformanceKey (ranked : List Candidate) (order : OutcomeOrder)
    (posterior : Option (List (String × Int))) :
    (partitionByOutcome ranked order posterior).map (fun c => conformanceKey c posterior) =
      ranked.map (fun c => conformanceKey c posterior) := by
  unfold partitionByOutcome
  split
  · rfl
  · exact (partitionByOutcome_fold_inv order posterior _ ranked).2

end Formal.Resolver
