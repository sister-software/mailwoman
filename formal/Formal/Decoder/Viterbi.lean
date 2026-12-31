/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and optimality/soundness proofs for Mailwoman's BIO-masked
  Viterbi decoder over the exact tropical semiring `WithBot Int` (eliminating finite
  `-1e9` sentinel hazards in `packages/neural/lib/decode/viterbi.ts` and
  `packages/trainer/crates/trainer-model/src/crf.rs`).
-/

namespace Formal.Decoder.Viterbi

/-- Exact tropical score: `bot` represents `-∞` (unreachable / forbidden),
    and `val x` represents a finite integer log-score. -/
inductive Score where
  | bot
  | val (x : Int)
  deriving DecidableEq, Repr

namespace Score

/-- Tropical multiplication (addition of log-scores), with `bot` absorbing. -/
def add : Score → Score → Score
  | .bot, _ => .bot
  | _, .bot => .bot
  | .val a, .val b => .val (a + b)

/-- Tropical addition (maximum of log-scores), with `bot` as identity. -/
def max : Score → Score → Score
  | .bot, b => b
  | a, .bot => a
  | .val a, .val b => if a ≥ b then .val a else .val b

/-- Order on tropical scores: `bot ≤ s` for all `s`, and `val a ≤ val b ↔ a ≤ b`. -/
def le : Score → Score → Prop
  | .bot, _ => True
  | .val _, .bot => False
  | .val a, .val b => a ≤ b

instance : LE Score := ⟨Score.le⟩

def lt (a b : Score) : Bool :=
  match a, b with
  | .bot, .bot => false
  | .bot, .val _ => true
  | .val _, .bot => false
  | .val x, .val y => decide (x < y)

theorem le_refl (s : Score) : s ≤ s := by
  cases s with
  | bot => trivial
  | val x => exact Int.le_refl x

theorem le_trans {a b c : Score} (hab : a ≤ b) (hbc : b ≤ c) : a ≤ c := by
  cases a <;> cases b <;> cases c <;> try exact trivial
  · cases hab
  · cases hab
  · cases hbc
  · exact Int.le_trans hab hbc

theorem bot_le (s : Score) : Score.bot ≤ s := by
  cases s <;> trivial

theorem val_le_val {a b : Int} : Score.val a ≤ Score.val b ↔ a ≤ b := Iff.rfl

theorem add_bot_left (s : Score) : Score.add .bot s = .bot := rfl

theorem add_bot_right (s : Score) : Score.add s .bot = .bot := by
  cases s <;> rfl

theorem add_assoc (a b c : Score) : Score.add (Score.add a b) c = Score.add a (Score.add b c) := by
  cases a <;> cases b <;> cases c <;> simp [Score.add, Int.add_assoc]

theorem add_comm (a b : Score) : Score.add a b = Score.add b a := by
  cases a <;> cases b <;> simp [Score.add, Int.add_comm]

theorem add_le_add_right {a b : Score} (c : Score) (h : a ≤ b) : Score.add a c ≤ Score.add b c := by
  cases a <;> cases b <;> cases c <;> try exact trivial
  · cases h
  · exact Int.add_le_add_right h _

theorem add_le_add_left (a : Score) {b c : Score} (h : b ≤ c) : Score.add a b ≤ Score.add a c := by
  rw [add_comm a b, add_comm a c]
  exact add_le_add_right a h

theorem le_max_left (a b : Score) : a ≤ Score.max a b := by
  cases a with
  | bot => exact bot_le _
  | val x =>
      cases b with
      | bot => exact le_refl _
      | val y =>
          dsimp only [Score.max]
          by_cases h : x ≥ y
          · simp only [h, ↓reduceIte]; exact le_refl _
          · simp only [h, ↓reduceIte]; exact val_le_val.mpr (by omega)

theorem le_max_right (a b : Score) : b ≤ Score.max a b := by
  cases a with
  | bot => exact le_refl _
  | val x =>
      cases b with
      | bot => exact bot_le _
      | val y =>
          dsimp only [Score.max]
          by_cases h : x ≥ y
          · simp only [h, ↓reduceIte]; exact val_le_val.mpr (by omega)
          · simp only [h, ↓reduceIte]; exact le_refl _

theorem max_le {a b c : Score} (ha : a ≤ c) (hb : b ≤ c) : Score.max a b ≤ c := by
  cases a with
  | bot => exact hb
  | val x =>
      cases b with
      | bot => exact ha
      | val y =>
          dsimp only [Score.max]
          by_cases h : x ≥ y
          · simp only [h, ↓reduceIte]; exact ha
          · simp only [h, ↓reduceIte]; exact hb

theorem lt_iff_gt_le {a b : Score} : Score.lt a b = false → b ≤ a := by
  intro h
  cases a with
  | bot =>
      cases b with
      | bot => exact le_refl _
      | val y => simp [Score.lt] at h
  | val x =>
      cases b with
      | bot => exact bot_le _
      | val y =>
          simp only [Score.lt, decide_eq_false_iff_not] at h
          exact val_le_val.mpr (by omega)

theorem lt_true_le {a b : Score} : Score.lt a b = true → a ≤ b := by
  intro h
  cases a with
  | bot => exact bot_le _
  | val x =>
      cases b with
      | bot => simp [Score.lt] at h
      | val y =>
          simp only [Score.lt, decide_eq_true_eq] at h
          exact val_le_val.mpr (by omega)

theorem add_eq_val_iff {a b : Score} {x : Int} :
    Score.add a b = .val x ↔ ∃ u v, a = .val u ∧ b = .val v ∧ u + v = x := by
  cases a <;> cases b <;> simp [Score.add]

end Score

/-- Exact BIO transition predicate matching `crf.rs` (`valid_transition`) and `viterbi.ts`
    (`isValidTransition`): rejects unknown prefixes on both sides of an `I-` transition. -/
def isValidBioTransition (prev curr : String) : Bool :=
  if curr == "O" then
    true
  else if curr.startsWith "B-" then
    true
  else if curr.startsWith "I-" then
    let tag := (curr.drop 2).toString
    prev == ("B-" ++ tag) || prev == ("I-" ++ tag)
  else
    false

/-- Whether `label` may open a BIO sequence (`O` or `B-*`, never `I-*`). -/
def isValidBioStart (label : String) : Bool :=
  label == "O" || label.startsWith "B-"

/-- Exact `WithBot` BIO transition mask: `val 0` when valid, `bot` (`-∞`) when invalid. -/
def bioTransitionMask (labels : List String) (fromIdx toIdx : Nat) : Score :=
  match labels[fromIdx]?, labels[toIdx]? with
  | some prev, some curr => if isValidBioTransition prev curr then .val 0 else .bot
  | _, _ => .bot

/-- Exact `WithBot` BIO start mask: `val 0` when valid start, `bot` (`-∞`) otherwise. -/
def bioStartMask (labels : List String) (idx : Nat) : Score :=
  match labels[idx]? with
  | some lbl => if isValidBioStart lbl then .val 0 else .bot
  | none => .bot

/-- A sequence of label indices is a valid BIO path under `labels`. -/
def isValidBioPath (labels : List String) : List Nat → Prop
  | [] => True
  | first :: rest =>
      (∃ lbl, labels[first]? = some lbl ∧ isValidBioStart lbl = true) ∧
      let rec checkPrev (prevIdx : Nat) : List Nat → Prop
        | [] => True
        | currIdx :: tail =>
            (∃ prev curr, labels[prevIdx]? = some prev ∧ labels[currIdx]? = some curr ∧
              isValidBioTransition prev curr = true) ∧
            checkPrev currIdx tail
      checkPrev first rest

/-- Total score of a path `path` of length `T` under `emissions` (length `T`),
    `transitions`, `startTrans`, and `endTrans`. -/
def pathBodyScore (emissions : List (Nat → Score)) (transitions : Nat → Nat → Score) :
    Nat → List Nat → Score
  | _, [] => .val 0
  | prev, curr :: rest =>
      match emissions with
      | [] => .bot
      | emit :: emitRest =>
          Score.add (Score.add (transitions prev curr) (emit curr))
            (pathBodyScore emitRest transitions curr rest)

def pathScore (emissions : List (Nat → Score)) (transitions : Nat → Nat → Score)
    (startTrans endTrans : Nat → Score) : List Nat → Score
  | [] =>
      match emissions with
      | [] => .val 0
      | _ :: _ => .bot
  | first :: rest =>
      match emissions with
      | [] => .bot
      | emit0 :: emitRest =>
          let last := rest.getLastD first
          Score.add
            (Score.add (Score.add (startTrans first) (emit0 first))
              (pathBodyScore emitRest transitions first rest))
            (endTrans last)

/-- Score of a non-empty reversed prefix `(last :: revInit)` ending at `last`,
    without `endTrans`. -/
def prefixScore (emissions : List (Nat → Score)) (transitions : Nat → Nat → Score)
    (startTrans : Nat → Score) : List Nat → Score
  | [] => .bot
  | first :: rest =>
      match emissions with
      | [] => .bot
      | emit0 :: emitRest =>
          Score.add (Score.add (startTrans first) (emit0 first))
            (pathBodyScore emitRest transitions first rest)

theorem pathScore_eq_prefix_add_end (emissions : List (Nat → Score))
    (transitions : Nat → Nat → Score) (startTrans endTrans : Nat → Score)
    (first : Nat) (rest : List Nat) :
    pathScore emissions transitions startTrans endTrans (first :: rest) =
      Score.add (prefixScore emissions transitions startTrans (first :: rest))
        (endTrans (rest.getLastD first)) := by
  cases emissions <;> rfl

/-- Appending one step `next` to a non-empty path adds `transitions last next + emit next`. -/
theorem pathBodyScore_append_singleton (es : List (Nat → Score)) (e : Nat → Score)
    (transitions : Nat → Nat → Score) (prev : Nat) (ps : List Nat) (next : Nat)
    (hlen : ps.length = es.length) :
    pathBodyScore (es ++ [e]) transitions prev (ps ++ [next]) =
      Score.add (pathBodyScore es transitions prev ps)
        (Score.add (transitions (ps.getLastD prev) next) (e next)) := by
  induction ps generalizing es prev with
  | nil =>
      cases es with
      | nil =>
          simp only [List.nil_append, pathBodyScore, List.getLastD_nil]
          cases h1 : transitions prev next <;> cases h2 : e next <;> simp [Score.add]
      | cons _ _ => simp at hlen
  | cons p ps' ih =>
      cases es with
      | nil => simp at hlen
      | cons e0 es' =>
          simp only [List.length_cons] at hlen
          have hlen' : ps'.length = es'.length := by omega
          simp only [List.cons_append, pathBodyScore, List.getLastD_cons]
          rw [ih es' p hlen']
          exact (Score.add_assoc _ _ _).symm

theorem prefixScore_append_singleton (es : List (Nat → Score)) (e : Nat → Score)
    (transitions : Nat → Nat → Score) (startTrans : Nat → Score)
    (first : Nat) (rest : List Nat) (next : Nat)
    (hlen : rest.length + 1 = es.length) :
    prefixScore (es ++ [e]) transitions startTrans ((first :: rest) ++ [next]) =
      Score.add (prefixScore es transitions startTrans (first :: rest))
        (Score.add (transitions (rest.getLastD first) next) (e next)) := by
  cases es with
  | nil => simp at hlen
  | cons e0 es' =>
      simp only [List.length_cons] at hlen
      have hlen' : rest.length = es'.length := by omega
      simp only [List.cons_append, prefixScore]
      rw [pathBodyScore_append_singleton es' e transitions first rest next hlen']
      exact (Score.add_assoc _ _ _).symm

/-- Selects the index `j < numLabels` maximizing `f j` (strict `>` tie-break, keeping earliest index,
    matching `score > bestScore` in `viterbi.ts`). -/
def argmaxNat (numLabels : Nat) (f : Nat → Score) : Nat × Score :=
  let rec go (idx : Nat) (bestIdx : Nat) (bestScore : Score) : Nat × Score :=
    if idx ≥ numLabels then
      (bestIdx, bestScore)
    else
      let s := f idx
      if Score.lt bestScore s then
        go (idx + 1) idx s
      else
        go (idx + 1) bestIdx bestScore
  termination_by numLabels - idx
  go 0 0 .bot

private theorem argmaxNat_go_spec (numLabels : Nat) (f : Nat → Score)
    (idx bestIdx : Nat) (bestScore : Score)
    (hbestInv : bestScore = .bot ∨ (bestIdx < numLabels ∧ bestScore = f bestIdx))
    (hdom : ∀ j < idx, j < numLabels → f j ≤ bestScore) :
    let res := argmaxNat.go numLabels f idx bestIdx bestScore
    (∀ j < numLabels, f j ≤ res.2) ∧
    (res.2 = .bot ∨ (res.1 < numLabels ∧ res.2 = f res.1)) := by
  fun_induction argmaxNat.go numLabels f idx bestIdx bestScore with
  | case1 idx bestIdx bestScore hIdxGe =>
      refine ⟨fun j hj => hdom j (by omega) hj, hbestInv⟩
  | case2 idx bestIdx bestScore hnotge s hlt ih =>
      have hidxLt : idx < numLabels := by omega
      have hbestLe : bestScore ≤ f idx := Score.lt_true_le hlt
      apply ih
      · exact Or.inr ⟨hidxLt, rfl⟩
      · intro j hj1 hj2
        by_cases hjeq : j = idx
        · subst hjeq
          exact Score.le_refl _
        · exact Score.le_trans (hdom j (by omega) hj2) hbestLe
  | case3 idx bestIdx bestScore hnotge s hnotlt ih =>
      have hnotltF : Score.lt bestScore (f idx) = false := by
        cases h : Score.lt bestScore (f idx) with
        | false => rfl
        | true => exact absurd h hnotlt
      have hfLe : f idx ≤ bestScore := Score.lt_iff_gt_le hnotltF
      apply ih
      · exact hbestInv
      · intro j hj1 hj2
        by_cases hjeq : j = idx
        · subst hjeq
          exact hfLe
        · exact hdom j (by omega) hj2

theorem argmaxNat_optimal (numLabels : Nat) (f : Nat → Score) (j : Nat) (hj : j < numLabels) :
    f j ≤ (argmaxNat numLabels f).2 :=
  (argmaxNat_go_spec numLabels f 0 0 .bot (Or.inl rfl) (fun _ h _ => by omega)).1 j hj

theorem argmaxNat_attains (numLabels : Nat) (f : Nat → Score) {x : Int}
    (hval : (argmaxNat numLabels f).2 = .val x) :
    (argmaxNat numLabels f).1 < numLabels ∧ f (argmaxNat numLabels f).1 = .val x := by
  unfold argmaxNat at hval ⊢
  have hinv := (argmaxNat_go_spec numLabels f 0 0 .bot (Or.inl rfl) (fun _ h _ => by omega)).2
  rcases hinv with hbot | ⟨hlt, heq⟩
  · rw [hval] at hbot
    cases hbot
  · exact ⟨hlt, hval ▸ heq.symm⟩

/-- Forward Viterbi DP carrying both the best score and the best path ending at each label `k`. -/
def viterbiForwardStep (numLabels : Nat) (transitions : Nat → Nat → Score)
    (emit : Nat → Score) (prevTable : Nat → Score × List Nat) : Nat → Score × List Nat :=
  fun k =>
    let best := argmaxNat numLabels (fun prev =>
      Score.add (prevTable prev).1 (Score.add (transitions prev k) (emit k)))
    (best.2, (prevTable best.1).2 ++ [k])

def viterbiForward (numLabels : Nat) (transitions : Nat → Nat → Score)
    (startTrans : Nat → Score) (emit0 : Nat → Score)
    (restEmissions : List (Nat → Score)) : Nat → Score × List Nat :=
  restEmissions.foldl
    (fun table emit => viterbiForwardStep numLabels transitions emit table)
    (fun k => (Score.add (startTrans k) (emit0 k), [k]))

/-- Result of exact tropical Viterbi decoding. -/
structure ViterbiResult where
  path : List Nat
  score : Score
  deriving DecidableEq, Repr

/-- Exact tropical Viterbi decoder over `WithBot Int`. -/
def viterbi (numLabels : Nat) (emissions : List (Nat → Score))
    (transitions : Nat → Nat → Score) (startTrans endTrans : Nat → Score) : ViterbiResult :=
  match emissions with
  | [] => { path := [], score := .val 0 }
  | emit0 :: restEmissions =>
      let table := viterbiForward numLabels transitions startTrans emit0 restEmissions
      let best := argmaxNat numLabels (fun k => Score.add (table k).1 (endTrans k))
      { path := (table best.1).2, score := best.2 }

private theorem list_snoc_ind {α : Type} {P : List α → Prop}
    (hnil : P []) (hsnoc : ∀ (init : List α) (last : α), P init → P (init ++ [last]))
    (xs : List α) : P xs := by
  have hrev : ∀ (ys : List α), P ys.reverse := by
    intro ys
    induction ys with
    | nil => exact hnil
    | cons a rest ih =>
        rw [List.reverse_cons]
        exact hsnoc rest.reverse a ih
  simpa using hrev xs.reverse

private theorem list_ne_nil_snoc {α : Type} (xs : List α) (hne : xs ≠ []) :
    ∃ init last, xs = init ++ [last] := by
  induction xs using list_snoc_ind with
  | hnil => exact absurd rfl hne
  | hsnoc init last _ => exact ⟨init, last, rfl⟩

private theorem getLastD_append_singleton {α : Type} (xs : List α) (d x : α) :
    (xs ++ [x]).getLastD d = x := by
  induction xs generalizing d with
  | nil => rfl
  | cons a rest ih =>
      simp only [List.cons_append, List.getLastD_cons]
      exact ih a

/-- Induction invariant for `viterbiForward`:
    after processing `es = emit0 :: rest`, for every label `k < numLabels`:
    1. Every valid prefix path of length `es.length` ending at `k` has `prefixScore ≤ (table k).1`.
    2. Whenever `(table k).1 = .val x`, `(table k).2` is a path of length `es.length` whose
       entries are `< numLabels`, ends at `k`, and achieves `prefixScore = .val x`. -/
private theorem viterbiForward_spec (numLabels : Nat) (transitions : Nat → Nat → Score)
    (startTrans : Nat → Score) (emit0 : Nat → Score) (rest : List (Nat → Score)) :
    let table := viterbiForward numLabels transitions startTrans emit0 rest
    (∀ (k : Nat), k < numLabels →
      ∀ (first : Nat) (ps : List Nat),
        first < numLabels →
        (∀ p ∈ ps, p < numLabels) →
        ps.length = rest.length →
        ps.getLastD first = k →
        prefixScore (emit0 :: rest) transitions startTrans (first :: ps) ≤ (table k).1) ∧
    (∀ (k : Nat) (x : Int), k < numLabels → (table k).1 = .val x →
      ∃ first ps,
        (table k).2 = first :: ps ∧
        first < numLabels ∧
        (∀ p ∈ ps, p < numLabels) ∧
        ps.length = rest.length ∧
        ps.getLastD first = k ∧
        prefixScore (emit0 :: rest) transitions startTrans (first :: ps) = .val x) := by
  induction rest using list_snoc_ind with
  | hnil =>
    refine ⟨?_, ?_⟩
    · intro k hk first ps hfirst _ hlen hlast
      cases ps with
      | nil =>
          simp only [List.getLastD_nil] at hlast
          subst hlast
          simp only [viterbiForward, List.foldl_nil, prefixScore, pathBodyScore]
          cases h1 : startTrans first <;> cases h2 : emit0 first <;> simp [Score.add]
          · exact Score.bot_le _
          · exact Score.bot_le _
          · exact Score.bot_le _
          · exact Score.le_refl _
      | cons _ _ => simp at hlen
    · intro k x hk hval
      simp only [viterbiForward, List.foldl_nil] at hval ⊢
      refine ⟨k, [], rfl, hk, (fun _ h => by cases h), rfl, rfl, ?_⟩
      simp only [prefixScore, pathBodyScore]
      have hadd0 : Score.add (Score.add (startTrans k) (emit0 k)) (.val 0) =
          Score.add (startTrans k) (emit0 k) := by
        cases h1 : startTrans k <;> cases h2 : emit0 k <;> simp [Score.add]
      rw [hadd0]
      exact hval
  | hsnoc init lastEmit ih =>
    have ⟨ihOpt, ihAtt⟩ := ih
    simp only [viterbiForward, List.foldl_append, List.foldl_cons, List.foldl_nil] at ihOpt ihAtt ⊢
    let prevTable := List.foldl (fun table emit => viterbiForwardStep numLabels transitions emit table)
      (fun k => (Score.add (startTrans k) (emit0 k), [k])) init
    refine ⟨?_, ?_⟩
    · intro k hk first ps hfirst hpsLt hlen hlast
      have hpsNe : ps ≠ [] := by
        intro hnil
        subst hnil
        simp at hlen
      rcases list_ne_nil_snoc ps hpsNe with ⟨psInit, psLast, rfl⟩
      simp only [List.length_append, List.length_singleton] at hlen
      have hlenInit : psInit.length = init.length := by omega
      have hlastEq : psLast = k := by
        rw [getLastD_append_singleton] at hlast
        exact hlast
      subst hlastEq
      have hpsInitLt : ∀ p ∈ psInit, p < numLabels :=
        fun p hp => hpsLt p (List.mem_append_left [psLast] hp)
      have hprevLastLt : psInit.getLastD first < numLabels := by
        cases psInit with
        | nil => simpa using hfirst
        | cons q qs =>
            have hmem : (q :: qs).getLastD first ∈ q :: qs := by
              rw [List.getLastD_eq_getLast?]
              have hne : (q :: qs) ≠ [] := List.cons_ne_nil q qs
              rw [List.getLast?_eq_some_getLast hne]
              exact List.getLast_mem hne
            exact hpsInitLt _ hmem
      have hsplit : emit0 :: (init ++ [lastEmit]) = (emit0 :: init) ++ [lastEmit] := rfl
      have hsplitPath : first :: (psInit ++ [psLast]) = (first :: psInit) ++ [psLast] := rfl
      rw [hsplit, hsplitPath]
      rw [prefixScore_append_singleton (emit0 :: init) lastEmit transitions startTrans first psInit psLast
        (by simp [hlenInit])]
      have hprevOpt : prefixScore (emit0 :: init) transitions startTrans (first :: psInit) ≤
          (prevTable (psInit.getLastD first)).1 :=
        ihOpt (psInit.getLastD first) hprevLastLt first psInit hfirst hpsInitLt hlenInit rfl
      have hstepLe :
          Score.add (prefixScore (emit0 :: init) transitions startTrans (first :: psInit))
            (Score.add (transitions (psInit.getLastD first) psLast) (lastEmit psLast)) ≤
          Score.add (prevTable (psInit.getLastD first)).1
            (Score.add (transitions (psInit.getLastD first) psLast) (lastEmit psLast)) :=
        Score.add_le_add_right _ hprevOpt
      have hargOpt :
          Score.add (prevTable (psInit.getLastD first)).1
            (Score.add (transitions (psInit.getLastD first) psLast) (lastEmit psLast)) ≤
          (viterbiForwardStep numLabels transitions lastEmit prevTable psLast).1 :=
        argmaxNat_optimal numLabels
          (fun prev => Score.add (prevTable prev).1 (Score.add (transitions prev psLast) (lastEmit psLast)))
          (psInit.getLastD first) hprevLastLt
      exact Score.le_trans hstepLe hargOpt
    · intro k x hk hval
      simp only [viterbiForwardStep] at hval ⊢
      let f : Nat → Score := fun prev =>
        Score.add (prevTable prev).1 (Score.add (transitions prev k) (lastEmit k))
      have ⟨hbestLt, hfVal⟩ := argmaxNat_attains numLabels f hval
      let bestPrev := (argmaxNat numLabels f).1
      have hfVal' : Score.add (prevTable bestPrev).1
          (Score.add (transitions bestPrev k) (lastEmit k)) = .val x := hfVal
      rcases Score.add_eq_val_iff.mp hfVal' with ⟨u, v, hprevVal, hstepVal, huv⟩
      rcases ihAtt bestPrev u hbestLt hprevVal with
        ⟨first, psInit, hpathEq, hfirstLt, hpsInitLt, hlenInit, hlastInit, hprefEq⟩
      refine ⟨first, psInit ++ [k], ?_, hfirstLt, ?_, ?_, ?_, ?_⟩
      · change (prevTable bestPrev).2 ++ [k] = first :: (psInit ++ [k])
        rw [hpathEq]
        rfl
      · intro p hp
        rw [List.mem_append] at hp
        rcases hp with h1 | h2
        · exact hpsInitLt p h1
        · simp at h2
          subst h2
          exact hk
      · simp [hlenInit]
      · exact getLastD_append_singleton psInit first k
      · have hsplit : emit0 :: (init ++ [lastEmit]) = (emit0 :: init) ++ [lastEmit] := rfl
        have hsplitPath : first :: (psInit ++ [k]) = (first :: psInit) ++ [k] := rfl
        rw [hsplit, hsplitPath]
        rw [prefixScore_append_singleton (emit0 :: init) lastEmit transitions startTrans first psInit k
          (by simp [hlenInit])]
        rw [hprefEq, hlastInit, hstepVal]
        simp [Score.add, huv]

/-- Global optimality theorem: for ANY candidate path `p` of length `emissions.length`
    with labels in `0 .. numLabels - 1`, its `pathScore` is bounded above by `(viterbi ...).score`. -/
theorem viterbi_optimal (numLabels : Nat) (emissions : List (Nat → Score))
    (transitions : Nat → Nat → Score) (startTrans endTrans : Nat → Score)
    (p : List Nat) (hlen : p.length = emissions.length) (hbounds : ∀ k ∈ p, k < numLabels) :
    pathScore emissions transitions startTrans endTrans p ≤
      (viterbi numLabels emissions transitions startTrans endTrans).score := by
  cases emissions with
  | nil =>
      cases p with
      | nil => exact Score.le_refl _
      | cons _ _ => simp at hlen
  | cons emit0 rest =>
      cases p with
      | nil => simp at hlen
      | cons first ps =>
          simp only [List.length_cons] at hlen
          have hlen' : ps.length = rest.length := by omega
          have hfirstLt : first < numLabels := hbounds first (by simp)
          have hpsLt : ∀ q ∈ ps, q < numLabels := fun q hq => hbounds q (by simp [hq])
          have hlastLt : ps.getLastD first < numLabels := by
            cases ps with
            | nil => simpa using hfirstLt
            | cons q qs =>
                have hmem : (q :: qs).getLastD first ∈ q :: qs := by
                  rw [List.getLastD_eq_getLast?]
                  have hne : (q :: qs) ≠ [] := List.cons_ne_nil q qs
                  rw [List.getLast?_eq_some_getLast hne]
                  exact List.getLast_mem hne
                exact hpsLt _ hmem
          rw [pathScore_eq_prefix_add_end]
          simp only [viterbi]
          have hprefLe := (viterbiForward_spec numLabels transitions startTrans emit0 rest).1
            (ps.getLastD first) hlastLt first ps hfirstLt hpsLt hlen' rfl
          have hstepLe := Score.add_le_add_right (endTrans (ps.getLastD first)) hprefLe
          have hargLe := argmaxNat_optimal numLabels
            (fun k => Score.add (viterbiForward numLabels transitions startTrans emit0 rest k).1 (endTrans k))
            (ps.getLastD first) hlastLt
          exact Score.le_trans hstepLe hargLe

/-- Attainment theorem: whenever `viterbi` returns a finite score `.val x`,
    its returned `path` has length `emissions.length`, stays within `0 .. numLabels - 1`,
    and attains exact `pathScore = .val x`. -/
theorem viterbi_attains_score (numLabels : Nat) (emissions : List (Nat → Score))
    (transitions : Nat → Nat → Score) (startTrans endTrans : Nat → Score)
    {x : Int}
    (hval : (viterbi numLabels emissions transitions startTrans endTrans).score = .val x) :
    let res := viterbi numLabels emissions transitions startTrans endTrans
    res.path.length = emissions.length ∧
    (∀ k ∈ res.path, k < numLabels) ∧
    pathScore emissions transitions startTrans endTrans res.path = .val x := by
  cases emissions with
  | nil =>
      simp only [viterbi] at hval ⊢
      injection hval with hx
      subst hx
      exact ⟨rfl, (fun _ h => by cases h), rfl⟩
  | cons emit0 rest =>
      simp only [viterbi] at hval ⊢
      let table := viterbiForward numLabels transitions startTrans emit0 rest
      let f : Nat → Score := fun k => Score.add (table k).1 (endTrans k)
      have ⟨hbestLt, hfVal⟩ := argmaxNat_attains numLabels f hval
      let bestK := (argmaxNat numLabels f).1
      rcases Score.add_eq_val_iff.mp hfVal with ⟨u, v, htabVal, hendVal, huv⟩
      rcases (viterbiForward_spec numLabels transitions startTrans emit0 rest).2
        bestK u hbestLt htabVal with
        ⟨first, ps, hpathEq, hfirstLt, hpsLt, hlenPs, hlastEq, hprefEq⟩
      refine ⟨?_, ?_, ?_⟩
      · simp [bestK, f, table, hpathEq, hlenPs]
      · intro k hk
        simp only [bestK, f, table, hpathEq, List.mem_cons] at hk
        rcases hk with rfl | hmem
        · exact hfirstLt
        · exact hpsLt k hmem
      · simp only [bestK, f, table, hpathEq]
        rw [pathScore_eq_prefix_add_end, hprefEq, hlastEq, hendVal]
        simp [Score.add, huv]

/-- BIO validity soundness: if `transitions` incorporates `bioTransitionMask` (assigns `bot`
    to every invalid BIO transition) and `startTrans` incorporates `bioStartMask` (assigns `bot`
    to every invalid start label), then any path with a finite `pathScore` is a valid BIO path. -/
private theorem pathBodyScore_val_bio (labels : List String) (es : List (Nat → Score))
    (transitions : Nat → Nat → Score)
    (hmask : ∀ a b, transitions a b ≠ .bot →
      ∃ prev curr, labels[a]? = some prev ∧ labels[b]? = some curr ∧
        isValidBioTransition prev curr = true)
    (prev : Nat) (ps : List Nat) {x : Int}
    (hval : pathBodyScore es transitions prev ps = .val x) :
    isValidBioPath.checkPrev labels prev ps := by
  induction ps generalizing es prev x with
  | nil => trivial
  | cons curr tail ih =>
      cases es with
      | nil => simp [pathBodyScore] at hval
      | cons e0 es' =>
          simp only [pathBodyScore] at hval
          rcases Score.add_eq_val_iff.mp hval with ⟨u, v, hstep, htail, _⟩
          rcases Score.add_eq_val_iff.mp hstep with ⟨tval, _, htrans, _, _⟩
          have hne : transitions prev curr ≠ .bot := by rw [htrans]; intro h; cases h
          exact ⟨hmask prev curr hne, ih es' curr htail⟩

theorem pathScore_val_isValidBioPath (labels : List String) (emissions : List (Nat → Score))
    (transitions : Nat → Nat → Score) (startTrans endTrans : Nat → Score)
    (hstart : ∀ k, startTrans k ≠ .bot → ∃ lbl, labels[k]? = some lbl ∧ isValidBioStart lbl = true)
    (hmask : ∀ a b, transitions a b ≠ .bot →
      ∃ prev curr, labels[a]? = some prev ∧ labels[b]? = some curr ∧
        isValidBioTransition prev curr = true)
    (p : List Nat) {x : Int}
    (hval : pathScore emissions transitions startTrans endTrans p = .val x) :
    isValidBioPath labels p := by
  cases p with
  | nil => trivial
  | cons first rest =>
      cases emissions with
      | nil => simp [pathScore] at hval
      | cons emit0 emitRest =>
          simp only [pathScore] at hval
          rcases Score.add_eq_val_iff.mp hval with ⟨u, _, hpref, _, _⟩
          rcases Score.add_eq_val_iff.mp hpref with ⟨s0, b0, hstartEmit, hbody, _⟩
          rcases Score.add_eq_val_iff.mp hstartEmit with ⟨st, _, hstVal, _, _⟩
          have hstNe : startTrans first ≠ .bot := by rw [hstVal]; intro h; cases h
          exact ⟨hstart first hstNe, pathBodyScore_val_bio labels emitRest transitions hmask first rest hbody⟩

/-- Corollary: `viterbi` under a BIO mask never emits an invalid BIO sequence
    whenever a finite-score path exists. -/
theorem viterbi_bio_valid (labels : List String) (emissions : List (Nat → Score))
    (transitions : Nat → Nat → Score) (startTrans endTrans : Nat → Score)
    (hstart : ∀ k, startTrans k ≠ .bot → ∃ lbl, labels[k]? = some lbl ∧ isValidBioStart lbl = true)
    (hmask : ∀ a b, transitions a b ≠ .bot →
      ∃ prev curr, labels[a]? = some prev ∧ labels[b]? = some curr ∧
        isValidBioTransition prev curr = true)
    {x : Int}
    (hval : (viterbi labels.length emissions transitions startTrans endTrans).score = .val x) :
    isValidBioPath labels (viterbi labels.length emissions transitions startTrans endTrans).path := by
  have ⟨_, _, hscore⟩ := viterbi_attains_score labels.length emissions transitions startTrans endTrans hval
  exact pathScore_val_isValidBioPath labels emissions transitions startTrans endTrans hstart hmask _ hscore

end Formal.Decoder.Viterbi
