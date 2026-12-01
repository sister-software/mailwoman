/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and soundness/optimality proofs for Mailwoman's semi-Markov
  segment decoder (`packages/neural/lib/decode/semi-markov.ts`) and its training-side
  BIO/segment round-trip (`packages/trainer/crates/trainer-model/src/span.rs`):
  exact `[0, seqLen)` partitioning, `O` length-1 enforcement, exact tropical `Score`
  optimality without `-1e4` sentinel underflow, k-best structural invariants, and
  `goldSegments (expandSegments segs) = (segs, true)` round-trip inversion.
-/

import Formal.Decoder.Viterbi

namespace Formal.Decoder.SemiMarkov

open Formal.Decoder.Viterbi

/-- Segment type id reserved for outside (`O`) tokens. -/
def oTypeID : Nat := 0

/-- One decoded segment covering token positions `[start, start + length)`. -/
structure Segment where
  start : Nat
  length : Nat
  typeID : Nat
  deriving DecidableEq, Repr

/-- Validity of one segment under `maxSpan`, `numTypes`, and the `O` length-1 rule. -/
def ValidSegment (maxSpan numTypes : Nat) (s : Segment) : Prop :=
  1 ≤ s.length ∧ s.length ≤ maxSpan ∧ s.typeID < numTypes ∧ (s.typeID = oTypeID → s.length = 1)

/-- Exact contiguous partition of `[lo, hi)` with no gaps and no overlaps. -/
def PartitionsRange (lo hi : Nat) : List Segment → Prop
  | [] => lo = hi
  | s :: rest =>
      s.start = lo ∧ 1 ≤ s.length ∧ s.start + s.length ≤ hi ∧
        PartitionsRange (s.start + s.length) hi rest

/-- A valid segmentation of `[0, seqLen)` under `(maxSpan, numTypes)`. -/
def ValidSegmentation (seqLen maxSpan numTypes : Nat) (segs : List Segment) : Prop :=
  PartitionsRange 0 seqLen segs ∧ ∀ s ∈ segs, ValidSegment maxSpan numTypes s

/-- Every token index covered by `segs`, in segment order. -/
def coveredPositions : List Segment → List Nat
  | [] => []
  | s :: rest => (List.range s.length).map (fun offset => s.start + offset) ++ coveredPositions rest

private theorem range_map_add_append (lo a b : Nat) :
    (List.range a).map (fun o => lo + o) ++ (List.range b).map (fun o => lo + a + o) =
      (List.range (a + b)).map (fun o => lo + o) := by
  induction b with
  | zero =>
      simp
  | succ b ih =>
      have hSucc : a + (b + 1) = (a + b) + 1 := by omega
      rw [hSucc, List.range_succ, List.range_succ, List.map_append, List.map_append,
        ← List.append_assoc, ih]
      simp [Nat.add_assoc]

/-- Any segmentation satisfying `PartitionsRange lo hi` covers every index in `[lo, hi)`
    exactly once in ascending order. -/
theorem partitionsRange_coveredPositions {lo hi : Nat} {segs : List Segment}
    (hp : PartitionsRange lo hi segs) :
    coveredPositions segs = (List.range (hi - lo)).map (fun o => lo + o) := by
  induction segs generalizing lo with
  | nil =>
      simp only [PartitionsRange] at hp
      subst hp
      simp [coveredPositions]
  | cons s rest ih =>
      rcases hp with ⟨hStart, _, hEndLe, hRest⟩
      subst hStart
      simp only [coveredPositions]
      rw [ih hRest]
      have hSplit : s.length + (hi - (s.start + s.length)) = hi - s.start := by omega
      rw [range_map_add_append s.start s.length (hi - (s.start + s.length)), hSplit]

/-- Every valid segmentation of `[0, seqLen)` covers `0, 1, ..., seqLen - 1` with no gaps
    and no overlaps. -/
theorem validSegmentation_covers_exact {seqLen maxSpan numTypes : Nat} {segs : List Segment}
    (hv : ValidSegmentation seqLen maxSpan numTypes segs) :
    coveredPositions segs = List.range seqLen := by
  have h := partitionsRange_coveredPositions hv.1
  simpa using h

/-- Appending one segment of length `len` at `mid` extends a partition of `[0, mid)` to
    `[0, mid + len)`. -/
theorem partitionsRange_append_singleton {lo mid : Nat} {segs : List Segment} {s : Segment}
    (hp : PartitionsRange lo mid segs) (hStart : s.start = mid) (hPos : 1 ≤ s.length) :
    PartitionsRange lo (mid + s.length) (segs ++ [s]) := by
  induction segs generalizing lo with
  | nil =>
      simp only [PartitionsRange] at hp
      subst hp
      simp only [List.nil_append, PartitionsRange]
      exact ⟨hStart, hPos, by omega, by omega⟩
  | cons hd tl ih =>
      rcases hp with ⟨hHdStart, hHdPos, hHdEnd, hTl⟩
      simp only [List.cons_append, PartitionsRange]
      refine ⟨hHdStart, hHdPos, by omega, ih hTl⟩

/-- Splitting a non-empty partition of `[lo, hi)` at its last segment. -/
theorem partitionsRange_snoc_inv {lo hi : Nat} {init : List Segment} {last : Segment}
    (hp : PartitionsRange lo hi (init ++ [last])) :
    PartitionsRange lo last.start init ∧
      1 ≤ last.length ∧ last.start + last.length = hi := by
  induction init generalizing lo with
  | nil =>
      simp only [List.nil_append, PartitionsRange] at hp
      rcases hp with ⟨hStart, hPos, _, hEnd⟩
      exact ⟨hStart.symm, hPos, hEnd⟩
  | cons hd tl ih =>
      simp only [List.cons_append, PartitionsRange] at hp
      rcases hp with ⟨hHdStart, hHdPos, _, hTl⟩
      rcases ih hTl with ⟨hInit, hLastPos, hLastEnd⟩
      have hMidLe : hd.start + hd.length ≤ last.start := by
        clear hLastPos hLastEnd hHdStart hHdPos
        induction tl generalizing hd with
        | nil =>
            simp only [PartitionsRange] at hInit
            omega
        | cons x xs _ =>
            rcases hInit with ⟨hxStart, hxPos, hxEnd, _⟩
            omega
      exact ⟨⟨hHdStart, hHdPos, hMidLe, hInit⟩, hLastPos, hLastEnd⟩

private theorem getLast?_append_singleton {α : Type} (xs : List α) (x : α) :
    (xs ++ [x]).getLast? = some x := by
  induction xs with
  | nil => rfl
  | cons hd tl ih =>
      cases tl with
      | nil => rfl
      | cons y ys =>
          simpa using ih

/-! ### BIO Expansion and `goldSegments` Round-Trip Inversion -/

/-- Token-level BIO tag parameterized by segment type id (`0` is `O`). -/
inductive BioToken where
  | o
  | b (typeID : Nat)
  | i (typeID : Nat)
  deriving DecidableEq, Repr

/-- Expands one segment into BIO tokens, matching `decodeSemiMarkov` in `semi-markov.ts`. -/
def expandSegment (s : Segment) : List BioToken :=
  if s.typeID == oTypeID then
    List.replicate s.length .o
  else
    match s.length with
    | 0 => []
    | n + 1 => .b s.typeID :: List.replicate n (.i s.typeID)

/-- Expands a full segmentation into BIO tokens. -/
def expandSegments : List Segment → List BioToken
  | [] => []
  | s :: rest => expandSegment s ++ expandSegments rest

/-- Counts leading `I-typeID` continuation tokens, returning `(count, remaining)`. -/
def consumeInside (typeID : Nat) : List BioToken → Nat × List BioToken
  | .i t :: rest =>
      if t == typeID then
        let res := consumeInside typeID rest
        (res.1 + 1, res.2)
      else
        (0, .i t :: rest)
  | toks => (0, toks)

private theorem consumeInside_length_le (typeID : Nat) (toks : List BioToken) :
    (consumeInside typeID toks).2.length ≤ toks.length := by
  induction toks with
  | nil => simp [consumeInside]
  | cons tok rest ih =>
      cases tok with
      | o => simp [consumeInside]
      | b _ => simp [consumeInside]
      | i t =>
          unfold consumeInside
          split
          · simp only [List.length_cons]
            omega
          · simp

/-- `gold_segments` from `packages/trainer/crates/trainer-model/src/span.rs`:
    converts BIO tokens starting at `pos` into `(segments, representable)` where
    `representable` holds iff every entity segment has length `≤ maxSpan`. -/
def goldSegmentsAt (pos maxSpan : Nat) : List BioToken → List Segment × Bool
  | [] => ([], true)
  | .o :: rest =>
      let recRes := goldSegmentsAt (pos + 1) maxSpan rest
      ({ start := pos, length := 1, typeID := oTypeID } :: recRes.1, recRes.2)
  | .b t :: rest =>
      let consumed := consumeInside t rest
      let len := consumed.1 + 1
      let recRes := goldSegmentsAt (pos + len) maxSpan consumed.2
      ({ start := pos, length := len, typeID := t } :: recRes.1, recRes.2 && decide (len ≤ maxSpan))
  | .i t :: rest =>
      let consumed := consumeInside t rest
      let len := consumed.1 + 1
      let recRes := goldSegmentsAt (pos + len) maxSpan consumed.2
      ({ start := pos, length := len, typeID := t } :: recRes.1, recRes.2 && decide (len ≤ maxSpan))
termination_by toks => toks.length
decreasing_by
  · simp only [List.length_cons]
    omega
  · have h := consumeInside_length_le t rest
    simp only [List.length_cons]
    omega
  · have h := consumeInside_length_le t rest
    simp only [List.length_cons]
    omega

/-- Top-level `goldSegments` starting at position 0. -/
def goldSegments (maxSpan : Nat) (toks : List BioToken) : List Segment × Bool :=
  goldSegmentsAt 0 maxSpan toks

private theorem consumeInside_replicate_head_not_i (t : Nat) (n : Nat) (tail : List BioToken)
    (hHead : ∀ tok rest, tail = tok :: rest → tok ≠ .i t) :
    consumeInside t (List.replicate n (.i t) ++ tail) = (n, tail) := by
  induction n with
  | zero =>
      simp only [List.replicate_zero, List.nil_append]
      cases tail with
      | nil => rfl
      | cons tok rest =>
          have hNe := hHead tok rest rfl
          cases tok with
          | o => rfl
          | b _ => rfl
          | i t' =>
              have hTNe : t' ≠ t := fun hEq => hNe (by rw [hEq])
              have hBeq : (t' == t) = false := beq_false_of_ne hTNe
              simp [consumeInside, hBeq]
  | succ k ih =>
      simp only [List.replicate_succ, List.cons_append, consumeInside, beq_self_eq_true, ↓reduceIte, ih]

private theorem expandSegments_head_not_i {segs : List Segment} {t : Nat}
    (hValid : ∀ s ∈ segs, 1 ≤ s.length ∧ (s.typeID = oTypeID → s.length = 1)) :
    ∀ tok rest, expandSegments segs = tok :: rest → tok ≠ .i t := by
  cases segs with
  | nil =>
      intro tok rest hEq
      simp [expandSegments] at hEq
  | cons s tl =>
      intro tok rest hEq
      have hs := hValid s (by simp)
      simp only [expandSegments] at hEq
      unfold expandSegment at hEq
      by_cases hO : s.typeID = oTypeID
      · have hLen1 : s.length = 1 := hs.2 hO
        have hBeq : (s.typeID == oTypeID) = true := beq_iff_eq.mpr hO
        simp only [hBeq, ↓reduceIte, hLen1, List.replicate_one, List.cons_append,
          List.nil_append] at hEq
        injection hEq with hTok _
        subst hTok
        intro hContr
        cases hContr
      · have hBeq : (s.typeID == oTypeID) = false := beq_false_of_ne hO
        simp only [hBeq, Bool.false_eq_true, ↓reduceIte] at hEq
        rcases Nat.exists_eq_succ_of_ne_zero (by omega : s.length ≠ 0) with ⟨k, hk⟩
        rw [hk] at hEq
        simp only [List.cons_append] at hEq
        injection hEq with hTok _
        subst hTok
        intro hContr
        cases hContr

/-- Exact round-trip inversion: expanding any valid segmentation to BIO tokens and
    parsing it back with `goldSegmentsAt` recovers the exact segmentation and
    `representable = true`. -/
theorem goldSegmentsAt_expandSegments_roundtrip {lo hi maxSpan numTypes : Nat}
    {segs : List Segment}
    (hp : PartitionsRange lo hi segs)
    (hv : ∀ s ∈ segs, ValidSegment maxSpan numTypes s) :
    goldSegmentsAt lo maxSpan (expandSegments segs) = (segs, true) := by
  induction segs generalizing lo with
  | nil =>
      simp [expandSegments, goldSegmentsAt]
  | cons s rest ih =>
      rcases hp with ⟨hStart, _, _, hRestP⟩
      have hs := hv s (by simp)
      have hRestV : ∀ r ∈ rest, ValidSegment maxSpan numTypes r :=
        fun r hr => hv r (by simp [hr])
      have hRestSimple : ∀ r ∈ rest, 1 ≤ r.length ∧ (r.typeID = oTypeID → r.length = 1) :=
        fun r hr => ⟨(hRestV r hr).1, (hRestV r hr).2.2.2⟩
      simp only [expandSegments]
      unfold expandSegment
      by_cases hO : s.typeID = oTypeID
      · have hLen1 : s.length = 1 := hs.2.2.2 hO
        have hBeq : (s.typeID == oTypeID) = true := beq_iff_eq.mpr hO
        simp only [hBeq, ↓reduceIte, hLen1, List.replicate_one, List.cons_append, List.nil_append]
        rw [goldSegmentsAt.eq_def]
        dsimp only
        have hNext : lo + 1 = s.start + s.length := by omega
        rw [hNext, ih hRestP hRestV]
        have hSegEq : ({ start := lo, length := 1, typeID := oTypeID } : Segment) = s := by
          cases s
          simp_all
        rw [hSegEq]
      · have hBeq : (s.typeID == oTypeID) = false := beq_false_of_ne hO
        simp only [hBeq, Bool.false_eq_true, ↓reduceIte]
        rcases Nat.exists_eq_succ_of_ne_zero (by omega : s.length ≠ 0) with ⟨k, hk⟩
        rw [hk]
        simp only [List.cons_append]
        rw [goldSegmentsAt.eq_def]
        dsimp only
        have hConsume := consumeInside_replicate_head_not_i s.typeID k (expandSegments rest)
          (expandSegments_head_not_i hRestSimple)
        rw [hConsume]
        have hNext : lo + (k + 1) = s.start + s.length := by omega
        rw [hNext, ih hRestP hRestV]
        have hLenLe : s.length ≤ maxSpan := hs.2.1
        have hLe : decide (k + 1 ≤ maxSpan) = true := decide_eq_true (by omega)
        have hSegEq : ({ start := lo, length := k + 1, typeID := s.typeID } : Segment) = s := by
          cases s
          simp_all
        simp [hLe, hSegEq]

/-- Top-level round-trip theorem: `goldSegments maxSpan (expandSegments segs) = (segs, true)`
    for every valid segmentation of `[0, seqLen)`. -/
theorem goldSegments_expandSegments_roundtrip {seqLen maxSpan numTypes : Nat}
    {segs : List Segment} (hv : ValidSegmentation seqLen maxSpan numTypes segs) :
    goldSegments maxSpan (expandSegments segs) = (segs, true) :=
  goldSegmentsAt_expandSegments_roundtrip hv.1 hv.2

/-! ### Exact Tropical Semi-Markov Grammar, Scoring, and Optimality -/

/-- Exact semi-Markov CRF grammar over tropical `Score` (`WithBot Int`), eliminating
    finite `-1e4` sentinel underflow. -/
structure SemiMarkovGrammar where
  numTypes : Nat
  maxSpan : Nat
  /-- `spanScore start len typeID`: score of segment `[start, start + len)` with `1 ≤ len ≤ maxSpan`. -/
  spanScore : Nat → Nat → Nat → Score
  /-- `trans prev next`: transition score from `prev` to `next`. -/
  trans : Nat → Nat → Score
  startTrans : Nat → Score
  endTrans : Nat → Score

/-- Body score of a segment list given the optional previous segment type id. -/
def scoreBody (g : SemiMarkovGrammar) (prev : Option Nat) : List Segment → Score
  | [] => .val 0
  | s :: rest =>
      let tr := match prev with
        | none => g.startTrans s.typeID
        | some p => g.trans p s.typeID
      let step := Score.add tr (g.spanScore s.start s.length s.typeID)
      Score.add step (scoreBody g (some s.typeID) rest)

/-- Total score of a segmentation, including `endTrans` on the final segment. -/
def scoreSegmentation (g : SemiMarkovGrammar) (segs : List Segment) : Score :=
  match segs.getLast? with
  | none => .val 0
  | some last => Score.add (scoreBody g none segs) (g.endTrans last.typeID)

theorem scoreBody_append_singleton (g : SemiMarkovGrammar) (prev : Option Nat)
    (init : List Segment) (last : Segment) :
    scoreBody g prev (init ++ [last]) =
      Score.add (scoreBody g prev init)
        (Score.add
          (match init.getLast? with
           | none => match prev with | none => g.startTrans last.typeID | some p => g.trans p last.typeID
           | some p => g.trans p.typeID last.typeID)
          (g.spanScore last.start last.length last.typeID)) := by
  induction init generalizing prev with
  | nil =>
      simp only [List.nil_append, scoreBody, List.getLast?_nil]
      cases Score.add (match prev with | none => g.startTrans last.typeID | some p => g.trans p last.typeID)
          (g.spanScore last.start last.length last.typeID) with
      | bot => rfl
      | val v =>
          simp [Score.add]
  | cons hd tl ih =>
      simp only [List.cons_append, scoreBody]
      rw [ih (some hd.typeID), ← Score.add_assoc]
      cases tl with
      | nil => simp
      | cons x xs =>
          cases hLast : (x :: xs).getLast? with
          | none => simp at hLast
          | some p =>
              simp [List.getLast?_cons_cons, hLast]

/-- Maximum of `f` over `0, 1, ..., n - 1` under `Score.max`. -/
def maxOverNat (n : Nat) (f : Nat → Score) : Score :=
  match n with
  | 0 => .bot
  | k + 1 => Score.max (maxOverNat k f) (f k)

theorem le_maxOverNat {n k : Nat} (hk : k < n) (f : Nat → Score) :
    f k ≤ maxOverNat n f := by
  induction n with
  | zero => omega
  | succ m ih =>
      unfold maxOverNat
      by_cases hEq : k = m
      · subst hEq
        exact Score.le_max_right _ _
      · have hLt : k < m := by omega
        exact Score.le_trans (ih hLt) (Score.le_max_left _ _)

theorem maxOverNat_le {n : Nat} {f : Nat → Score} {bound : Score}
    (hAll : ∀ k < n, f k ≤ bound) :
    maxOverNat n f ≤ bound := by
  induction n with
  | zero => exact Score.bot_le bound
  | succ m ih =>
      unfold maxOverNat
      exact Score.max_le (ih (fun k hk => hAll k (by omega))) (hAll m (by omega))

/-- Exact tropical forward DP table: best body score of any valid segmentation of `[0, j)`
    whose last segment has type `lastType`. -/
def dpBest (g : SemiMarkovGrammar) (j : Nat) (lastType : Nat) : Score :=
  if _ : j = 0 then
    .bot
  else
    let spanLimit := min g.maxSpan j
    maxOverNat spanLimit fun offset =>
      let spanLen := offset + 1
      if lastType == oTypeID && spanLen != 1 then
        .bot
      else
        let start := j - spanLen
        let segSc := g.spanScore start spanLen lastType
        if _ : start = 0 then
          Score.add (g.startTrans lastType) segSc
        else
          maxOverNat g.numTypes fun prev =>
            Score.add (dpBest g start prev) (Score.add (g.trans prev lastType) segSc)
termination_by j
decreasing_by
  omega

/-- Best total score over all valid segmentations of `[0, seqLen)`. -/
def bestSegmentationScore (g : SemiMarkovGrammar) (seqLen : Nat) : Score :=
  if seqLen == 0 then
    .val 0
  else
    maxOverNat g.numTypes fun lastType =>
      Score.add (dpBest g seqLen lastType) (g.endTrans lastType)

/-- DP optimality invariant: every valid non-empty segmentation of `[0, j)` ending in
    segment `last` has body score `≤ dpBest g j last.typeID`. -/
theorem dpBest_ge_valid (g : SemiMarkovGrammar) (j : Nat) :
    ∀ (init : List Segment) (last : Segment),
      ValidSegmentation j g.maxSpan g.numTypes (init ++ [last]) →
      scoreBody g none (init ++ [last]) ≤ dpBest g j last.typeID := by
  refine Nat.strongRecOn j ?_
  intro j ih init last hv
  rcases partitionsRange_snoc_inv hv.1 with ⟨hInitP, hLastPos, hLastEnd⟩
  have hLastV := hv.2 last (by simp)
  have hjPos : j ≠ 0 := by omega
  rw [dpBest.eq_def]
  simp only [hjPos, ↓reduceDIte]
  have hOffsetLt : last.length - 1 < min g.maxSpan j := by
    have := hLastV.2.1
    omega
  have hStep := le_maxOverNat hOffsetLt fun offset =>
    let spanLen := offset + 1
    if last.typeID == oTypeID && spanLen != 1 then
      .bot
    else
      let start := j - spanLen
      let segSc := g.spanScore start spanLen last.typeID
      if _ : start = 0 then
        Score.add (g.startTrans last.typeID) segSc
      else
        maxOverNat g.numTypes fun prev =>
          Score.add (dpBest g start prev) (Score.add (g.trans prev last.typeID) segSc)
  refine Score.le_trans ?_ hStep
  have hSpanEq : last.length - 1 + 1 = last.length := by omega
  have hStartEq : j - last.length = last.start := by omega
  have hNotBadO : (last.typeID == oTypeID && (last.length - 1 + 1) != 1) = false := by
    by_cases hO : last.typeID = oTypeID
    · have hLen1 := hLastV.2.2.2 hO
      simp [hO, hLen1]
    · have hBeq : (last.typeID == oTypeID) = false := beq_false_of_ne hO
      simp [hBeq]
  dsimp only
  rw [hNotBadO]
  simp only [Bool.false_eq_true, ↓reduceIte]
  rw [hSpanEq, hStartEq]
  rw [scoreBody_append_singleton]
  cases hInitEq : init with
  | nil =>
      subst hInitEq
      simp only [PartitionsRange] at hInitP
      have hStartZero : last.start = 0 := hInitP.symm
      rw [hStartZero]
      simp only [↓reduceDIte, scoreBody, List.getLast?_nil]
      cases Score.add (g.startTrans last.typeID) (g.spanScore 0 last.length last.typeID) with
      | bot => exact Score.bot_le _
      | val v =>
          simp only [Score.add, Int.zero_add]
          exact Score.le_refl _
  | cons hd tl =>
      have hNeNil : init ≠ [] := by simp [hInitEq]
      rcases List.exists_cons_of_ne_nil (List.reverse_ne_nil_iff.mpr hNeNil) with ⟨prevSeg, revTail, hRev⟩
      have hInitSnoc : init = revTail.reverse ++ [prevSeg] := by
        have := congrArg List.reverse hRev
        simpa using this
      rw [hInitSnoc] at hInitP
      rcases partitionsRange_snoc_inv hInitP with ⟨_, hPrevPos, hPrevEnd⟩
      have hStartPos : last.start ≠ 0 := by omega
      simp only [hStartPos, ↓reduceDIte]
      have hPrevV : ValidSegment g.maxSpan g.numTypes prevSeg := by
        apply hv.2 prevSeg
        rw [hInitSnoc]
        simp
      have hInitValid : ValidSegmentation last.start g.maxSpan g.numTypes (revTail.reverse ++ [prevSeg]) := by
        refine ⟨hInitP, ?_⟩
        intro s hs
        apply hv.2 s
        rw [hInitSnoc]
        exact List.mem_append_left _ hs
      have hPrevDp : scoreBody g none (revTail.reverse ++ [prevSeg]) ≤ dpBest g last.start prevSeg.typeID :=
        ih last.start (by omega) revTail.reverse prevSeg hInitValid
      have hPrevBound := le_maxOverNat hPrevV.2.2.1 fun prev =>
        Score.add (dpBest g last.start prev) (Score.add (g.trans prev last.typeID) (g.spanScore last.start last.length last.typeID))
      rw [← hInitEq, hInitSnoc, getLast?_append_singleton]
      exact Score.le_trans (Score.add_le_add_right _ hPrevDp) hPrevBound

/-- Global optimality theorem: `bestSegmentationScore g seqLen` upper-bounds every valid
    segmentation of `[0, seqLen)`. -/
theorem bestSegmentationScore_ge_valid (g : SemiMarkovGrammar) (seqLen : Nat)
    (segs : List Segment) (hv : ValidSegmentation seqLen g.maxSpan g.numTypes segs) :
    scoreSegmentation g segs ≤ bestSegmentationScore g seqLen := by
  by_cases hZero : seqLen = 0
  · subst hZero
    cases segs with
    | nil =>
        simp [scoreSegmentation, bestSegmentationScore]
        exact Score.le_refl _
    | cons s rest =>
        rcases hv.1 with ⟨_, hPos, hEnd, _⟩
        omega
  · have hNeNil : segs ≠ [] := by
      intro hNil
      subst hNil
      simp [ValidSegmentation, PartitionsRange] at hv
      omega
    rcases List.exists_cons_of_ne_nil (List.reverse_ne_nil_iff.mpr hNeNil) with ⟨last, revInit, hRev⟩
    have hSnoc : segs = revInit.reverse ++ [last] := by
      have := congrArg List.reverse hRev
      simpa using this
    rw [hSnoc] at hv ⊢
    have hLastV := hv.2 last (by simp)
    have hDp := dpBest_ge_valid g seqLen revInit.reverse last hv
    have hBeqZero : (seqLen == 0) = false := beq_false_of_ne hZero
    unfold bestSegmentationScore
    simp only [hBeqZero, Bool.false_eq_true, ↓reduceIte]
    unfold scoreSegmentation
    rw [getLast?_append_singleton]
    have hMax := le_maxOverNat hLastV.2.2.1 fun lastType =>
      Score.add (dpBest g seqLen lastType) (g.endTrans lastType)
    exact Score.le_trans (Score.add_le_add_right (g.endTrans last.typeID) hDp) hMax

/-! ### Executable k-Best Semi-Markov Decoder (Matching `semi-markov.ts`) -/

/-- One decoded segmentation hypothesis with an exact integer score. -/
structure Hypothesis where
  score : Int
  segments : List Segment
  deriving DecidableEq, Repr

/-- Inserts `entry` into a descending score-sorted list, keeping at most `k` items. -/
def insertTopK (k : Nat) (entry : Hypothesis) : List Hypothesis → List Hypothesis
  | [] => if k == 0 then [] else [entry]
  | h :: hs =>
      if k == 0 then []
      else if entry.score > h.score then
        (entry :: h :: hs).take k
      else
        h :: insertTopK (k - 1) entry hs

/-- Descending score invariant on a hypothesis list. -/
def Descending : List Hypothesis → Prop
  | [] => True
  | [_] => True
  | a :: b :: rest => a.score ≥ b.score ∧ Descending (b :: rest)

private theorem take_descending (n : Nat) (xs : List Hypothesis) (hd : Descending xs) :
    Descending (xs.take n) := by
  induction xs generalizing n with
  | nil => simp [Descending]
  | cons a tl ih =>
      cases n with
      | zero => simp [Descending]
      | succ m =>
          cases tl with
          | nil => simp [Descending]
          | cons b rest =>
              cases m with
              | zero => simp [Descending]
              | succ r =>
                  simp only [List.take_succ_cons, Descending]
                  exact ⟨hd.1, ih (r + 1) hd.2⟩

private theorem descending_head_ge_all {h : Hypothesis} {hs : List Hypothesis}
    (hd : Descending (h :: hs)) : ∀ z ∈ (h :: hs), h.score ≥ z.score := by
  induction hs generalizing h with
  | nil =>
      intro z hz
      simp only [List.mem_singleton] at hz
      subst hz
      omega
  | cons h2 hs2 ih =>
      intro z hz
      simp only [List.mem_cons] at hz
      rcases hz with rfl | hRest
      · omega
      · have hTail := ih hd.2 z (List.mem_cons.mpr hRest)
        have hFirst := hd.1
        omega

theorem insertTopK_length_le (k : Nat) (entry : Hypothesis) (xs : List Hypothesis)
    (hLen : xs.length ≤ k) :
    (insertTopK k entry xs).length ≤ k := by
  induction xs generalizing k with
  | nil =>
      unfold insertTopK
      cases k <;> simp
  | cons h hs ih =>
      unfold insertTopK
      cases k with
      | zero => simp
      | succ m =>
          have hNe : (m + 1 == 0) = false := beq_false_of_ne (Nat.succ_ne_zero m)
          simp only [hNe, Bool.false_eq_true, ↓reduceIte]
          split
          · simp [List.length_take]
            omega
          · simp only [List.length_cons, Nat.add_sub_cancel]
            have hSub : hs.length ≤ m := by simp only [List.length_cons] at hLen; omega
            have := ih m hSub
            omega

theorem insertTopK_mem (k : Nat) (entry : Hypothesis) (xs : List Hypothesis)
    {x : Hypothesis} (hx : x ∈ insertTopK k entry xs) :
    x = entry ∨ x ∈ xs := by
  induction xs generalizing k with
  | nil =>
      unfold insertTopK at hx
      split at hx
      · cases hx
      · simp at hx
        exact Or.inl hx
  | cons h hs ih =>
      unfold insertTopK at hx
      split at hx
      · cases hx
      · split at hx
        · have hMem := List.mem_of_mem_take hx
          simp only [List.mem_cons] at hMem
          rcases hMem with rfl | rfl | hIn
          · exact Or.inl rfl
          · exact Or.inr (List.mem_cons_self ..)
          · exact Or.inr (List.mem_cons_of_mem _ hIn)
        · simp only [List.mem_cons] at hx
          rcases hx with rfl | hIn
          · exact Or.inr (List.mem_cons_self ..)
          · rcases ih (k - 1) hIn with rfl | hTail
            · exact Or.inl rfl
            · exact Or.inr (List.mem_cons_of_mem _ hTail)

theorem insertTopK_descending (k : Nat) (entry : Hypothesis) (xs : List Hypothesis)
    (hd : Descending xs) :
    Descending (insertTopK k entry xs) := by
  induction xs generalizing k with
  | nil =>
      unfold insertTopK
      split <;> simp [Descending]
  | cons h hs ih =>
      unfold insertTopK
      cases k with
      | zero => simp [Descending]
      | succ m =>
          have hNe : (m + 1 == 0) = false := beq_false_of_ne (Nat.succ_ne_zero m)
          simp only [hNe, Bool.false_eq_true, ↓reduceIte]
          split
          · rename_i hGt
            have hFull : Descending (entry :: h :: hs) := ⟨by omega, hd⟩
            exact take_descending (m + 1) (entry :: h :: hs) hFull
          · rename_i hNotGt
            simp only [Nat.add_sub_cancel]
            have hTailDesc : Descending (insertTopK m entry hs) :=
              ih m (by cases hs with | nil => trivial | cons _ _ => exact hd.2)
            cases hRes : insertTopK m entry hs with
            | nil => simp [Descending]
            | cons y ys =>
                simp only [Descending]
                refine ⟨?_, by rw [hRes] at hTailDesc; exact hTailDesc⟩
                have hYMem : y ∈ insertTopK m entry hs := by rw [hRes]; simp
                rcases insertTopK_mem m entry hs hYMem with rfl | hInHs
                · omega
                · exact descending_head_ge_all hd y (List.mem_cons_of_mem h hInHs)

/-- Merges two hypothesis lists into the top `k` descending hypotheses. -/
def mergeTopK (k : Nat) (acc candidates : List Hypothesis) : List Hypothesis :=
  candidates.foldl (fun cur h => insertTopK k h cur) acc

theorem mergeTopK_length_le (k : Nat) (acc candidates : List Hypothesis)
    (hLen : acc.length ≤ k) :
    (mergeTopK k acc candidates).length ≤ k := by
  induction candidates generalizing acc with
  | nil => exact hLen
  | cons c cs ih =>
      exact ih (insertTopK k c acc) (insertTopK_length_le k c acc hLen)

theorem mergeTopK_descending (k : Nat) (acc candidates : List Hypothesis)
    (hd : Descending acc) :
    Descending (mergeTopK k acc candidates) := by
  induction candidates generalizing acc with
  | nil => exact hd
  | cons c cs ih =>
      exact ih (insertTopK k c acc) (insertTopK_descending k c acc hd)

theorem mergeTopK_mem (k : Nat) (acc candidates : List Hypothesis)
    {x : Hypothesis} (hx : x ∈ mergeTopK k acc candidates) :
    x ∈ acc ∨ x ∈ candidates := by
  induction candidates generalizing acc with
  | nil => exact Or.inl hx
  | cons c cs ih =>
      rcases ih (insertTopK k c acc) hx with hInAcc | hInCs
      · rcases insertTopK_mem k c acc hInAcc with rfl | hOld
        · exact Or.inr (List.mem_cons_self ..)
        · exact Or.inl hOld
      · exact Or.inr (List.mem_cons_of_mem _ hInCs)

/-- Extensions from `prevType` into `(start, spanLen, t)` with score `segSc`. -/
def extendFromPrev (g : SemiMarkovGrammar) (prevRow : Array (List Hypothesis))
    (start spanLen t : Nat) (segSc : Int) (prevType : Nat) : List Hypothesis :=
  match g.trans prevType t with
  | .bot => []
  | .val tr =>
      (prevRow.getD prevType []).map fun h =>
        { score := h.score + segSc + tr
          segments := h.segments ++ [{ start := start, length := spanLen, typeID := t }] }

/-- One span-length extension step for cell `(j, t)`. -/
def extendAtSpan (g : SemiMarkovGrammar) (k : Nat) (prevTable : Array (Array (List Hypothesis)))
    (j t : Nat) (acc : List Hypothesis) (offset : Nat) : List Hypothesis :=
  let spanLen := offset + 1
  if t == oTypeID && spanLen != 1 then
    acc
  else
    let start := j - spanLen
    match g.spanScore start spanLen t with
    | .bot => acc
    | .val segSc =>
        if start == 0 then
          match g.startTrans t with
          | .bot => acc
          | .val tr =>
              insertTopK k { score := segSc + tr, segments := [{ start := 0, length := spanLen, typeID := t }] } acc
        else
          let prevRow := prevTable.getD start #[]
          (List.range g.numTypes).foldl
            (fun acc2 prevType => mergeTopK k acc2 (extendFromPrev g prevRow start spanLen t segSc prevType))
            acc

/-- Computes the top-`k` hypotheses for one cell `(j, t)`. -/
def buildDPCell (g : SemiMarkovGrammar) (k : Nat) (prevTable : Array (Array (List Hypothesis)))
    (j t : Nat) : List Hypothesis :=
  (List.range (min g.maxSpan j)).foldl (extendAtSpan g k prevTable j t) []

/-- Computes the column of top-`k` hypotheses for position `j` across all `t < numTypes`. -/
def buildDPColumn (g : SemiMarkovGrammar) (k : Nat) (prevTable : Array (Array (List Hypothesis)))
    (j : Nat) : Array (List Hypothesis) :=
  Array.ofFn (n := g.numTypes) fun ⟨t, _⟩ => buildDPCell g k prevTable j t

/-- Builds the full semi-Markov k-best DP table for positions `0..seqLen`. -/
def buildDPTable (g : SemiMarkovGrammar) (seqLen k : Nat) : Array (Array (List Hypothesis)) :=
  (List.range seqLen).foldl
    (init := #[Array.replicate g.numTypes []])
    fun table idx => table.push (buildDPColumn g k table (idx + 1))

/-- Finishes hypotheses ending in segment type `t` by adding `endTrans t`. -/
def finishForType (g : SemiMarkovGrammar) (finalRow : Array (List Hypothesis)) (t : Nat) :
    List Hypothesis :=
  match g.endTrans t with
  | .bot => []
  | .val endSc =>
      (finalRow.getD t []).map fun h => { score := h.score + endSc, segments := h.segments }

/-- Executable k-best semi-Markov decoder matching `decodeSegmentationsKBest` in
    `packages/neural/lib/decode/semi-markov.ts`, using exact tropical `Score` instead of `-1e4`. -/
def decodeSegmentationsKBest (g : SemiMarkovGrammar) (seqLen k : Nat) : List Hypothesis :=
  if seqLen == 0 || k == 0 then
    []
  else
    let finalRow := (buildDPTable g seqLen k).getD seqLen #[]
    (List.range g.numTypes).foldl (fun acc t => mergeTopK k acc (finishForType g finalRow t)) []

private theorem foldl_mergeTopK_descending {α : Type} (k : Nat) (xs : List α)
    (f : α → List Hypothesis) (init : List Hypothesis) (hd : Descending init) :
    Descending (xs.foldl (fun acc a => mergeTopK k acc (f a)) init) := by
  induction xs generalizing init with
  | nil => exact hd
  | cons a rest ih =>
      exact ih (mergeTopK k init (f a)) (mergeTopK_descending k init (f a) hd)

private theorem foldl_mergeTopK_length_le {α : Type} (k : Nat) (xs : List α)
    (f : α → List Hypothesis) (init : List Hypothesis) (hLen : init.length ≤ k) :
    (xs.foldl (fun acc a => mergeTopK k acc (f a)) init).length ≤ k := by
  induction xs generalizing init with
  | nil => exact hLen
  | cons a rest ih =>
      exact ih (mergeTopK k init (f a)) (mergeTopK_length_le k init (f a) hLen)

/-- Every k-best result list is sorted in descending score order. -/
theorem decodeSegmentationsKBest_descending (g : SemiMarkovGrammar) (seqLen k : Nat) :
    Descending (decodeSegmentationsKBest g seqLen k) := by
  unfold decodeSegmentationsKBest
  split
  · trivial
  · exact foldl_mergeTopK_descending k (List.range g.numTypes)
      (finishForType g ((buildDPTable g seqLen k).getD seqLen #[])) [] trivial

/-- Every k-best result list contains at most `k` hypotheses. -/
theorem decodeSegmentationsKBest_length_le (g : SemiMarkovGrammar) (seqLen k : Nat) :
    (decodeSegmentationsKBest g seqLen k).length ≤ k := by
  unfold decodeSegmentationsKBest
  split
  · simp
  · exact foldl_mergeTopK_length_le k (List.range g.numTypes)
      (finishForType g ((buildDPTable g seqLen k).getD seqLen #[])) [] (by simp)

/-- Helper invariant: every hypothesis in `table[j][t]` is a valid segmentation of `[0, j)`. -/
private def TableValid (g : SemiMarkovGrammar) (table : Array (Array (List Hypothesis))) : Prop :=
  ∀ (j t : Nat) (h : Hypothesis),
    h ∈ (table.getD j #[]).getD t [] →
      ValidSegmentation j g.maxSpan g.numTypes h.segments

private theorem foldl_step_valid {α : Type} (k : Nat) (P : Hypothesis → Prop)
    (xs : List α) (f : α → List Hypothesis) (init : List Hypothesis)
    (hInit : ∀ h ∈ init, P h)
    (hStep : ∀ a ∈ xs, ∀ h ∈ f a, P h) :
    ∀ h ∈ xs.foldl (fun acc a => mergeTopK k acc (f a)) init, P h := by
  induction xs generalizing init with
  | nil => exact hInit
  | cons a rest ih =>
      apply ih (mergeTopK k init (f a))
      · intro h hh
        rcases mergeTopK_mem k init (f a) hh with hInInit | hInF
        · exact hInit h hInInit
        · exact hStep a (by simp) h hInF
      · intro b hb
        exact hStep b (by simp [hb])

private theorem extendAtSpan_valid (g : SemiMarkovGrammar) (k : Nat)
    (table : Array (Array (List Hypothesis))) (hTable : TableValid g table)
    (j t : Nat) (ht : t < g.numTypes) (offset : Nat) (hOffLt : offset < min g.maxSpan j)
    (acc : List Hypothesis)
    (hAcc : ∀ x ∈ acc, ValidSegmentation j g.maxSpan g.numTypes x.segments) :
    ∀ x ∈ extendAtSpan g k table j t acc offset,
      ValidSegmentation j g.maxSpan g.numTypes x.segments := by
  intro x hx
  unfold extendAtSpan at hx
  dsimp only at hx
  by_cases hBadO : (t == oTypeID && (offset + 1) != 1) = true
  · simp only [hBadO, ↓reduceIte] at hx
    exact hAcc x hx
  · simp only [hBadO, Bool.false_eq_true, ↓reduceIte] at hx
    have hORule : t = oTypeID → offset + 1 = 1 := by
      intro hEq
      exact Decidable.byContradiction fun hNe1 =>
        hBadO (by
          have hOffNe : offset ≠ 0 := by omega
          simp [hEq, bne_iff_ne, hOffNe])
    have hOffMax : offset < g.maxSpan := Nat.lt_of_lt_of_le hOffLt (Nat.min_le_left _ _)
    have hOffJ : offset < j := Nat.lt_of_lt_of_le hOffLt (Nat.min_le_right _ _)
    have hSegValid : ValidSegment g.maxSpan g.numTypes
        { start := j - (offset + 1), length := offset + 1, typeID := t } :=
      ⟨by dsimp; omega, by dsimp; omega, ht, hORule⟩
    cases hSp : g.spanScore (j - (offset + 1)) (offset + 1) t with
    | bot =>
        simp only [hSp] at hx
        exact hAcc x hx
    | val segSc =>
        simp only [hSp] at hx
        by_cases hStart0 : j - (offset + 1) = 0
        · have hBeq0 : (j - (offset + 1) == 0) = true := beq_iff_eq.mpr hStart0
          simp only [hBeq0, ↓reduceIte] at hx
          cases hTr : g.startTrans t with
          | bot =>
              simp only [hTr] at hx
              exact hAcc x hx
          | val tr =>
              simp only [hTr] at hx
              rcases insertTopK_mem k _ acc hx with rfl | hOld
              · refine ⟨?_, ?_⟩
                · simp only [PartitionsRange]
                  exact ⟨trivial, by omega, by omega, by omega⟩
                · intro s hs
                  simp only [List.mem_singleton] at hs
                  subst hs
                  exact ⟨by dsimp; omega, by dsimp; omega, ht, hORule⟩
              · exact hAcc x hOld
        · have hBeq0 : (j - (offset + 1) == 0) = false := beq_false_of_ne hStart0
          simp only [hBeq0, Bool.false_eq_true, ↓reduceIte] at hx
          refine foldl_step_valid k
            (fun h => ValidSegmentation j g.maxSpan g.numTypes h.segments)
            (List.range g.numTypes)
            (extendFromPrev g (table.getD (j - (offset + 1)) #[]) (j - (offset + 1)) (offset + 1) t segSc)
            acc hAcc ?_ x hx
          intro prevType _ y hy
          unfold extendFromPrev at hy
          cases hTr : g.trans prevType t with
          | bot =>
              simp only [hTr] at hy
              cases hy
          | val tr =>
              simp only [hTr, List.mem_map] at hy
              rcases hy with ⟨prevH, hPrevMem, rfl⟩
              have hPrevValid := hTable (j - (offset + 1)) prevType prevH hPrevMem
              refine ⟨?_, ?_⟩
              · have hSum : j - (offset + 1) + (offset + 1) = j := by omega
                have hPart := partitionsRange_append_singleton
                  (s := { start := j - (offset + 1), length := offset + 1, typeID := t })
                  hPrevValid.1 rfl (by dsimp; omega)
                simpa [hSum] using hPart
              · intro s hs
                simp only [List.mem_append, List.mem_singleton] at hs
                rcases hs with hOld | rfl
                · exact hPrevValid.2 s hOld
                · exact hSegValid

private theorem buildDPCell_valid (g : SemiMarkovGrammar) (k : Nat)
    (table : Array (Array (List Hypothesis))) (hTable : TableValid g table)
    (j t : Nat) (ht : t < g.numTypes) :
    ∀ h ∈ buildDPCell g k table j t,
      ValidSegmentation j g.maxSpan g.numTypes h.segments := by
  unfold buildDPCell
  suffices hGen : ∀ (offsets : List Nat) (acc : List Hypothesis),
      (∀ o ∈ offsets, o < min g.maxSpan j) →
      (∀ x ∈ acc, ValidSegmentation j g.maxSpan g.numTypes x.segments) →
      ∀ x ∈ offsets.foldl (extendAtSpan g k table j t) acc,
        ValidSegmentation j g.maxSpan g.numTypes x.segments from
    hGen (List.range (min g.maxSpan j)) [] (fun o ho => List.mem_range.mp ho)
      (fun _ hEmpty => by cases hEmpty)
  intro offsets
  induction offsets with
  | nil =>
      intro acc _ hAcc
      exact hAcc
  | cons offset rest ih =>
      intro acc hOffs hAcc
      apply ih (extendAtSpan g k table j t acc offset)
      · intro o ho
        exact hOffs o (by simp [ho])
      · exact extendAtSpan_valid g k table hTable j t ht offset (hOffs offset (by simp)) acc hAcc

private theorem buildDPColumn_valid (g : SemiMarkovGrammar) (k : Nat)
    (table : Array (Array (List Hypothesis))) (hTable : TableValid g table) (j : Nat) :
    ∀ (t : Nat) (h : Hypothesis),
      h ∈ (buildDPColumn g k table j).getD t [] →
        ValidSegmentation j g.maxSpan g.numTypes h.segments := by
  intro t h hh
  unfold buildDPColumn at hh
  by_cases ht : t < g.numTypes
  · simp [Array.getD, ht] at hh
    exact buildDPCell_valid g k table hTable j t ht h hh
  · simp [Array.getD, ht] at hh

private theorem buildDPTable_valid (g : SemiMarkovGrammar) (seqLen k : Nat) :
    TableValid g (buildDPTable g seqLen k) := by
  unfold buildDPTable
  suffices hGen : ∀ (n : Nat),
      TableValid g ((List.range n).foldl (init := #[Array.replicate g.numTypes []]) fun table idx =>
        table.push (buildDPColumn g k table (idx + 1))) ∧
      ((List.range n).foldl (init := #[Array.replicate g.numTypes []]) fun table idx =>
        table.push (buildDPColumn g k table (idx + 1))).size = n + 1 from
    (hGen seqLen).1
  intro n
  induction n with
  | zero =>
      refine ⟨?_, by simp⟩
      intro j t h hh
      by_cases hj : j = 0
      · subst hj
        simp [Array.getD] at hh
      · have hGe : ¬ (j < 1) := by omega
        simp [Array.getD, hGe] at hh
  | succ m ih =>
      rcases ih with ⟨hPrevValid, hPrevSize⟩
      rw [List.range_succ, List.foldl_append, List.foldl_cons, List.foldl_nil]
      generalize hPrev : (List.range m).foldl (init := #[Array.replicate g.numTypes []]) (fun table idx =>
        table.push (buildDPColumn g k table (idx + 1))) = prevTable at hPrevValid hPrevSize ⊢
      refine ⟨?_, by simp [hPrevSize]⟩
      intro j t h hh
      by_cases hLt : j < prevTable.size
      · have hGet : (prevTable.push (buildDPColumn g k prevTable (m + 1))).getD j #[] =
            prevTable.getD j #[] := by
          simp [Array.getD, Array.size_push, hLt, Nat.lt_succ_of_lt hLt, Array.getElem_push_lt]
        rw [hGet] at hh
        exact hPrevValid j t h hh
      · by_cases hEq : j = prevTable.size
        · have hGet : (prevTable.push (buildDPColumn g k prevTable (m + 1))).getD j #[] =
              buildDPColumn g k prevTable (m + 1) := by
            simp [Array.getD, Array.size_push, hEq]
          rw [hGet] at hh
          have hjEq : j = m + 1 := by omega
          rw [hjEq]
          exact buildDPColumn_valid g k prevTable hPrevValid (m + 1) t h hh
        · have hNotLt : ¬ (j < prevTable.size + 1) := by omega
          have hGet : (prevTable.push (buildDPColumn g k prevTable (m + 1))).getD j #[] = #[] := by
            simp [Array.getD, Array.size_push, hNotLt]
          rw [hGet] at hh
          simp [Array.getD] at hh

/-- Soundness of k-best decoding: every returned hypothesis is a valid segmentation of
    `[0, seqLen)`, with no gaps, no overlaps, every segment length in `1..maxSpan`,
    every `typeID < numTypes`, and every `O` segment of length `1`. -/
theorem decodeSegmentationsKBest_valid (g : SemiMarkovGrammar) (seqLen k : Nat)
    {h : Hypothesis} (hh : h ∈ decodeSegmentationsKBest g seqLen k) :
    ValidSegmentation seqLen g.maxSpan g.numTypes h.segments := by
  unfold decodeSegmentationsKBest at hh
  split at hh
  · cases hh
  · have hTabValid := buildDPTable_valid g seqLen k
    refine foldl_step_valid k
      (fun x => ValidSegmentation seqLen g.maxSpan g.numTypes x.segments)
      (List.range g.numTypes)
      (finishForType g ((buildDPTable g seqLen k).getD seqLen #[]))
      [] (fun _ hEmpty => by cases hEmpty) ?_ h hh
    intro t _ y hy
    unfold finishForType at hy
    cases hEnd : g.endTrans t with
    | bot =>
        simp only [hEnd] at hy
        cases hy
    | val endSc =>
        simp only [hEnd, List.mem_map] at hy
        rcases hy with ⟨x, hxMem, rfl⟩
        exact hTabValid seqLen t x hxMem

/-- Corollary: no hypothesis returned by `decodeSegmentationsKBest` ever emits a multi-token `O`. -/
theorem decodeSegmentationsKBest_o_length_one (g : SemiMarkovGrammar) (seqLen k : Nat)
    {h : Hypothesis} (hh : h ∈ decodeSegmentationsKBest g seqLen k)
    {s : Segment} (hs : s ∈ h.segments) (hO : s.typeID = oTypeID) :
    s.length = 1 :=
  ((decodeSegmentationsKBest_valid g seqLen k hh).2 s hs).2.2.2 hO

/-- Corollary: every hypothesis returned by `decodeSegmentationsKBest` covers `[0, seqLen)`
    with zero gaps and zero overlaps. -/
theorem decodeSegmentationsKBest_covers_exact (g : SemiMarkovGrammar) (seqLen k : Nat)
    {h : Hypothesis} (hh : h ∈ decodeSegmentationsKBest g seqLen k) :
    coveredPositions h.segments = List.range seqLen :=
  validSegmentation_covers_exact (decodeSegmentationsKBest_valid g seqLen k hh)

end Formal.Decoder.SemiMarkov
