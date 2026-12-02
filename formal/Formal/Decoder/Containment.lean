/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and acyclicity/preservation proofs for Mailwoman's
  address tree containment DAG (`packages/core/lib/decoder/containment.ts`,
  `build-tree.ts`, and `validate-tree.ts`).
-/

namespace Formal.Decoder

/-- Canonical address component tag enumeration (`packages/codex/lib/component.ts`). -/
inductive ComponentTag where
  | country
  | region
  | locality
  | dependent_locality
  | postcode
  | subregion
  | house_number
  | street
  | street_prefix
  | street_prefix_particle
  | street_suffix
  | intersection_a
  | intersection_b
  | unit
  | venue
  | attention
  | po_box
  | cedex
  | prefecture
  | municipality
  | district
  | block
  | sub_block
  | building_number
  | building_name
  | locality_unit
  deriving DecidableEq, Repr

namespace ComponentTag

def toString : ComponentTag → String
  | .country => "country"
  | .region => "region"
  | .locality => "locality"
  | .dependent_locality => "dependent_locality"
  | .postcode => "postcode"
  | .subregion => "subregion"
  | .house_number => "house_number"
  | .street => "street"
  | .street_prefix => "street_prefix"
  | .street_prefix_particle => "street_prefix_particle"
  | .street_suffix => "street_suffix"
  | .intersection_a => "intersection_a"
  | .intersection_b => "intersection_b"
  | .unit => "unit"
  | .venue => "venue"
  | .attention => "attention"
  | .po_box => "po_box"
  | .cedex => "cedex"
  | .prefecture => "prefecture"
  | .municipality => "municipality"
  | .district => "district"
  | .block => "block"
  | .sub_block => "sub_block"
  | .building_number => "building_number"
  | .building_name => "building_name"
  | .locality_unit => "locality_unit"

def ofString? : String → Option ComponentTag
  | "country" => some .country
  | "region" => some .region
  | "locality" => some .locality
  | "dependent_locality" => some .dependent_locality
  | "postcode" => some .postcode
  | "subregion" => some .subregion
  | "house_number" => some .house_number
  | "street" => some .street
  | "street_prefix" => some .street_prefix
  | "street_prefix_particle" => some .street_prefix_particle
  | "street_suffix" => some .street_suffix
  | "intersection_a" => some .intersection_a
  | "intersection_b" => some .intersection_b
  | "unit" => some .unit
  | "venue" => some .venue
  | "attention" => some .attention
  | "po_box" => some .po_box
  | "cedex" => some .cedex
  | "prefecture" => some .prefecture
  | "municipality" => some .municipality
  | "district" => some .district
  | "block" => some .block
  | "sub_block" => some .sub_block
  | "building_number" => some .building_number
  | "building_name" => some .building_name
  | "locality_unit" => some .locality_unit
  | _ => none

theorem ofString?_toString (t : ComponentTag) : ofString? (toString t) = some t := by
  cases t <;> rfl

end ComponentTag

/-- Containment rule variant: Western default or settlement house-numbering countries. -/
inductive ContainmentMode where
  | western
  | settlement
  deriving DecidableEq, Repr

/-- Preferred parent ordering for Western containment (`WESTERN_PARENT_OF`). -/
def westernParentOf : ComponentTag → List ComponentTag
  | .country => []
  | .region => [.country]
  | .subregion => [.region, .country]
  | .locality => [.subregion, .region, .country]
  | .dependent_locality => [.locality]
  | .postcode => [.locality, .subregion, .region, .country]
  | .cedex => [.postcode, .locality]
  | .street => [.locality_unit, .dependent_locality, .locality, .subregion, .region]
  | .street_prefix => [.street]
  | .street_prefix_particle => [.street_prefix, .street]
  | .street_suffix => [.street]
  | .house_number => [.street, .locality_unit, .sub_block, .block, .district]
  | .unit => [.street, .house_number, .venue]
  | .intersection_a => [.street, .locality]
  | .intersection_b => [.street, .locality]
  | .venue => [.street, .locality]
  | .attention => [.venue]
  | .po_box => [.locality, .subregion, .region]
  | .prefecture => [.country]
  | .municipality => [.prefecture]
  | .district => [.municipality]
  | .block => [.district]
  | .sub_block => [.block]
  | .building_number => [.sub_block, .block]
  | .building_name => [.building_number, .sub_block, .block]
  | .locality_unit => [.dependent_locality, .locality, .subregion, .region]

/-- Preferred parent ordering for settlement house-numbering countries (`SETTLEMENT_PARENT_OF`). -/
def settlementParentOf : ComponentTag → List ComponentTag
  | .house_number => [.street, .locality_unit, .sub_block, .block, .district, .dependent_locality, .locality]
  | t => westernParentOf t

/-- Active containment table (`containmentFor`). -/
def parentOf (mode : ContainmentMode) (tag : ComponentTag) : List ComponentTag :=
  match mode with
  | .western => westernParentOf tag
  | .settlement => settlementParentOf tag

/-- Strict dependent tags (`STRICT_DEPENDENTS` in `validate-tree.ts`). -/
def isStrictDependent : ComponentTag → Bool
  | .street_prefix
  | .street_prefix_particle
  | .street_suffix
  | .house_number
  | .unit
  | .dependent_locality
  | .attention
  | .cedex => true
  | _ => false

/-- Topological rank witnessing acyclicity: every permitted parent has strictly smaller rank. -/
def tagRank : ComponentTag → Nat
  | .country => 0
  | .region => 1
  | .prefecture => 1
  | .subregion => 2
  | .municipality => 2
  | .locality => 3
  | .district => 3
  | .dependent_locality => 4
  | .postcode => 4
  | .po_box => 4
  | .block => 4
  | .locality_unit => 5
  | .cedex => 5
  | .sub_block => 5
  | .street => 6
  | .building_number => 6
  | .street_prefix => 7
  | .street_suffix => 7
  | .house_number => 7
  | .intersection_a => 7
  | .intersection_b => 7
  | .venue => 7
  | .building_name => 7
  | .street_prefix_particle => 8
  | .unit => 8
  | .attention => 8

/-- Every permitted parent edge strictly decreases `tagRank`. -/
theorem parent_rank_lt (mode : ContainmentMode) (c p : ComponentTag)
    (h : p ∈ parentOf mode c) : tagRank p < tagRank c := by
  cases mode <;> cases c <;> simp [parentOf, westernParentOf, settlementParentOf] at h
  all_goals
    rcases h with rfl | rfl | rfl | rfl | rfl | rfl | rfl <;> decide

/-- No tag is its own permitted parent under either containment mode. -/
theorem parent_irrefl (mode : ContainmentMode) (c : ComponentTag) :
    c ∉ parentOf mode c := by
  intro h
  have hlt := parent_rank_lt mode c c h
  omega

/-- Non-empty directed path in the containment graph (from child to ancestor). -/
inductive AncestorPath (mode : ContainmentMode) : ComponentTag → ComponentTag → Prop where
  | single {c p : ComponentTag} (h : p ∈ parentOf mode c) : AncestorPath mode c p
  | step {c m a : ComponentTag} (h : m ∈ parentOf mode c) (rest : AncestorPath mode m a) :
      AncestorPath mode c a

theorem ancestor_rank_lt {mode : ContainmentMode} {c a : ComponentTag}
    (hp : AncestorPath mode c a) : tagRank a < tagRank c := by
  induction hp with
  | single h => exact parent_rank_lt mode _ _ h
  | step h _ ih =>
      have h1 := parent_rank_lt mode _ _ h
      omega

/-- Both `westernParentOf` and `settlementParentOf` are strictly acyclic DAGs. -/
theorem containment_acyclic (mode : ContainmentMode) (t : ComponentTag) :
    ¬ AncestorPath mode t t := by
  intro h
  have hlt := ancestor_rank_lt h
  omega

/-- One emitted span entering tree assembly. -/
structure Span where
  id : Nat
  tag : ComponentTag
  start : Nat
  stop : Nat
  deriving DecidableEq, Repr

/-- Character distance between two spans (`distance` in `build-tree.ts`). -/
def spanDistance (a b : Span) : Nat :=
  if a.stop ≤ b.start then b.start - a.stop
  else if b.stop ≤ a.start then a.start - b.stop
  else 0

theorem spanDistance_symm (a b : Span) (ha : a.start ≤ a.stop) (hb : b.start ≤ b.stop) :
    spanDistance a b = spanDistance b a := by
  unfold spanDistance
  split <;> split <;> omega

/-- Nearest span in `candidates` to `target` (first wins ties, matching `build-tree.ts`). -/
def nearestTo (target : Span) : List Span → Option Span
  | [] => none
  | first :: rest =>
      some (rest.foldl
        (fun closest cand =>
          if spanDistance cand target < spanDistance closest target then cand else closest)
        first)

private theorem foldl_nearest_mem (target : Span) (acc : Span) (xs : List Span)
    (P : Span → Prop) (hacc : P acc) (hxs : ∀ x ∈ xs, P x) :
    P (xs.foldl
      (fun closest cand =>
        if spanDistance cand target < spanDistance closest target then cand else closest)
      acc) := by
  induction xs generalizing acc with
  | nil => exact hacc
  | cons x rest ih =>
      simp only [List.foldl_cons]
      have hx : P x := hxs x (by simp)
      have hrest : ∀ y ∈ rest, P y := fun y hy => hxs y (by simp [hy])
      split
      · exact ih x hx hrest
      · exact ih acc hacc hrest

theorem nearestTo_prop {target : Span} {xs : List Span} {p : Span} {P : Span → Prop}
    (h : nearestTo target xs = some p) (hxs : ∀ x ∈ xs, P x) : P p := by
  cases xs with
  | nil => simp [nearestTo] at h
  | cons first rest =>
      simp only [nearestTo, Option.some.injEq] at h
      subst h
      exact foldl_nearest_mem target first rest P
        (hxs first (by simp))
        (fun y hy => hxs y (by simp [hy]))

/-- Parent search walking `parentOf mode span.tag` in priority order (`findParent`). -/
def findParentFrom (span : Span) (all : List Span) : List ComponentTag → Option Span
  | [] => none
  | parentTag :: rest =>
      let matches_ := all.filter (fun s => decide (s.id ≠ span.id ∧ s.tag = parentTag))
      match nearestTo span matches_ with
      | some p => some p
      | none => findParentFrom span all rest

def findParent (mode : ContainmentMode) (span : Span) (all : List Span) : Option Span :=
  findParentFrom span all (parentOf mode span.tag)

theorem findParentFrom_sound {span p : Span} {all : List Span} {tags : List ComponentTag}
    (h : findParentFrom span all tags = some p) :
    p ∈ all ∧ p.id ≠ span.id ∧ p.tag ∈ tags := by
  induction tags with
  | nil => simp [findParentFrom] at h
  | cons t rest ih =>
      simp only [findParentFrom] at h
      cases hnear : nearestTo span (all.filter (fun s => decide (s.id ≠ span.id ∧ s.tag = t))) with
      | some q =>
          rw [hnear] at h
          injection h with hqp
          subst hqp
          have hmem : q ∈ all ∧ q.id ≠ span.id ∧ q.tag = t := by
            have hfilt : q ∈ all.filter (fun s => decide (s.id ≠ span.id ∧ s.tag = t)) :=
              nearestTo_prop hnear (fun x hx => hx)
            rw [List.mem_filter] at hfilt
            have hdec := of_decide_eq_true hfilt.2
            exact ⟨hfilt.1, hdec.1, hdec.2⟩
          exact ⟨hmem.1, hmem.2.1, by simp [hmem.2.2]⟩
      | none =>
          rw [hnear] at h
          have ⟨h1, h2, h3⟩ := ih h
          exact ⟨h1, h2, by simp [h3]⟩

/-- Every parent selected by `findParent` is a legal containment edge (zero `illegal-edge`). -/
theorem findParent_legal_edge {mode : ContainmentMode} {span p : Span} {all : List Span}
    (h : findParent mode span all = some p) :
    p ∈ all ∧ p.id ≠ span.id ∧ p.tag ∈ parentOf mode span.tag :=
  findParentFrom_sound h

/-- Every parent selected by `findParent` strictly lowers `tagRank`. -/
theorem findParent_rank_lt {mode : ContainmentMode} {span p : Span} {all : List Span}
    (h : findParent mode span all = some p) :
    tagRank p.tag < tagRank span.tag := by
  have ⟨_, _, htag⟩ := findParent_legal_edge h
  exact parent_rank_lt mode span.tag p.tag htag

/-- Repeated parent pointers in `all` form a chain of strictly decreasing `tagRank`,
    so every span reaches a root in at most `tagRank span.tag` steps and no cycle exists. -/
def rootOf (mode : ContainmentMode) (all : List Span) (span : Span) : Span :=
  match h : findParent mode span all with
  | none => span
  | some p =>
      have : tagRank p.tag < tagRank span.tag := findParent_rank_lt h
      rootOf mode all p
termination_by tagRank span.tag

theorem rootOf_is_root (mode : ContainmentMode) (all : List Span) (span : Span) :
    findParent mode (rootOf mode all span) all = none := by
  fun_induction rootOf mode all span with
  | case1 s h => exact h
  | case2 s p h _ ih => exact ih

theorem rootOf_mem (mode : ContainmentMode) (all : List Span) (span : Span)
    (hs : span ∈ all) : rootOf mode all span ∈ all := by
  fun_induction rootOf mode all span with
  | case1 s _ => exact hs
  | case2 s p h _ ih =>
      have ⟨hp, _, _⟩ := findParent_legal_edge h
      exact ih hp

/-- Strict well-founded parent order that makes future self-nesting `venue -> venue`
    cycle-free by construction: parent must have strictly smaller `tagRank`, or
    equal `venue` tag with strictly smaller `start` (or equal `start` and strictly larger `stop`). -/
def StrictSpanParentOrder (p c : Span) : Prop :=
  tagRank p.tag < tagRank c.tag ∨
    (p.tag = .venue ∧ c.tag = .venue ∧
      (p.start < c.start ∨ (p.start = c.start ∧ c.stop < p.stop)))

theorem strictSpanParentOrder_irrefl (s : Span) : ¬ StrictSpanParentOrder s s := by
  intro h
  rcases h with hlt | ⟨_, _, hord⟩
  · omega
  · rcases hord with h1 | ⟨_, h2⟩ <;> omega

theorem strictSpanParentOrder_trans {a b c : Span}
    (h1 : StrictSpanParentOrder a b) (h2 : StrictSpanParentOrder b c) :
    StrictSpanParentOrder a c := by
  rcases h1 with hr1 | ⟨ha, hb, ho1⟩
  · rcases h2 with hr2 | ⟨hb2, hc2, _⟩
    · exact Or.inl (Nat.lt_trans hr1 hr2)
    · rw [hb2, ← hc2] at hr1
      exact Or.inl hr1
  · rcases h2 with hr2 | ⟨_, hc, ho2⟩
    · rw [hb, ← ha] at hr2
      exact Or.inl hr2
    · right
      refine ⟨ha, hc, ?_⟩
      rcases ho1 with hs1 | ⟨he1, hst1⟩ <;> rcases ho2 with hs2 | ⟨he2, hst2⟩
      · exact Or.inl (Nat.lt_trans hs1 hs2)
      · exact Or.inl (he2 ▸ hs1)
      · exact Or.inl (he1 ▸ hs2)
      · exact Or.inr ⟨he1.trans he2, Nat.lt_trans hst2 hst1⟩

/-- Because `StrictSpanParentOrder` is irreflexive and transitive, no finite cycle can exist
    even when `venue -> venue` nesting is enabled. -/
theorem strictSpanParentOrder_asymm {a b : Span}
    (h1 : StrictSpanParentOrder a b) : ¬ StrictSpanParentOrder b a := by
  intro h2
  exact strictSpanParentOrder_irrefl a (strictSpanParentOrder_trans h1 h2)

end Formal.Decoder
