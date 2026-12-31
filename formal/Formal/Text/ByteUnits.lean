/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and parity proofs for Mailwoman's deterministic Unicode
  byte-unit segmenter and fixed-window byte packer
  (`packages/mtf/crates/mtf-channels/src/byte_units.rs` and
   `packages/neural/lib/input/byte-units.ts`).
-/

namespace Formal.Text.ByteUnits

/-- Byte vocabulary padding id (`BYTE_PAD_ID` in `byte_units.rs` and `byte-units.ts`). -/
def bytePadID : Nat := 256

/-- Five character classes used by `segment_byte_units` / `segmentByteUnits`. -/
inductive CharKind where
  | space
  | cjkSingle
  | digit
  | word
  | single
  deriving DecidableEq, Repr

/-- Exact Python 3.12 `str.isspace` codepoints (`isUnicodeSpace` in `byte-units.ts`). -/
def isUnicodeSpace (cp : Nat) : Bool :=
  (0x0009 ≤ cp && cp ≤ 0x000D) ||
  (0x001C ≤ cp && cp ≤ 0x0020) ||
  cp == 0x0085 ||
  cp == 0x00A0 ||
  cp == 0x1680 ||
  (0x2000 ≤ cp && cp ≤ 0x200A) ||
  cp == 0x2028 ||
  cp == 0x2029 ||
  cp == 0x202F ||
  cp == 0x205F ||
  cp == 0x3000

/-- Exact unspaced East Asian ideograph, kana, and Hangul ranges (`is_unspaced_cjk_or_kana` in `byte_units.rs`). -/
def isUnspacedCjkOrKana (cp : Nat) : Bool :=
  (0x1100 ≤ cp && cp ≤ 0x11FF) ||
  (0x2E80 ≤ cp && cp ≤ 0x2FDF) ||
  (0x3040 ≤ cp && cp ≤ 0x309F) ||
  (0x30A0 ≤ cp && cp ≤ 0x30FF) ||
  (0x3130 ≤ cp && cp ≤ 0x318F) ||
  (0x31F0 ≤ cp && cp ≤ 0x31FF) ||
  (0x3400 ≤ cp && cp ≤ 0x4DBF) ||
  (0x4E00 ≤ cp && cp ≤ 0x9FFF) ||
  (0xAC00 ≤ cp && cp ≤ 0xD7A3) ||
  (0xF900 ≤ cp && cp ≤ 0xFAFF) ||
  (0xFF65 ≤ cp && cp ≤ 0xFF9F) ||
  (0x20000 ≤ cp && cp ≤ 0x2FA1F) ||
  (0x30000 ≤ cp && cp ≤ 0x323AF)

/-- Number of UTF-16 code units occupied by a Unicode scalar (`cp > 0xFFFF ? 2 : 1`). -/
def utf16CharLen (c : Char) : Nat :=
  if c.toNat > 0xFFFF then 2 else 1

/-- Total UTF-16 code-unit length of a scalar list. -/
def utf16Length : List Char → Nat
  | [] => 0
  | c :: cs => utf16CharLen c + utf16Length cs

theorem utf16CharLen_pos (c : Char) : 1 ≤ utf16CharLen c := by
  unfold utf16CharLen
  split <;> omega

theorem utf16Length_append (xs ys : List Char) :
    utf16Length (xs ++ ys) = utf16Length xs + utf16Length ys := by
  induction xs with
  | nil => simp [utf16Length]
  | cons x rest ih =>
      simp [utf16Length, ih]
      omega

theorem utf16Length_ge_length (xs : List Char) : xs.length ≤ utf16Length xs := by
  induction xs with
  | nil => simp [utf16Length]
  | cons x rest ih =>
      have hpos := utf16CharLen_pos x
      simp only [List.length_cons, utf16Length]
      omega

/-- One segmented unit carrying both scalar offsets (Rust `begin..end`) and
    UTF-16 offsets (TypeScript `start..end`) alongside its scalar slice. -/
structure UnitSpan where
  scalarStart : Nat
  scalarEnd : Nat
  utf16Start : Nat
  utf16End : Nat
  chars : List Char
  deriving DecidableEq, Repr

/-- Takes the longest leading run of characters with class `target`, returning
    `(run, remaining)`. -/
def takeKindRun (classify : Char → CharKind) (target : CharKind) :
    List Char → List Char × List Char
  | [] => ([], [])
  | c :: rest =>
      if classify c == target then
        let (run, tail) := takeKindRun classify target rest
        (c :: run, tail)
      else
        ([], c :: rest)

theorem takeKindRun_append (classify : Char → CharKind) (target : CharKind) (xs : List Char) :
    (takeKindRun classify target xs).1 ++ (takeKindRun classify target xs).2 = xs := by
  induction xs with
  | nil => rfl
  | cons c rest ih =>
      unfold takeKindRun
      split
      · simp only [List.cons_append, ih]
      · rfl

theorem takeKindRun_all (classify : Char → CharKind) (target : CharKind) (xs : List Char) :
    ∀ c ∈ (takeKindRun classify target xs).1, classify c = target := by
  induction xs with
  | nil => intro _ h; cases h
  | cons c rest ih =>
      unfold takeKindRun
      split
      · rename_i hEq
        intro x hx
        simp only [List.mem_cons] at hx
        rcases hx with rfl | hmem
        · exact eq_of_beq hEq
        · exact ih x hmem
      · intro _ h; cases h

theorem takeKindRun_snd_length_le (classify : Char → CharKind) (target : CharKind) (xs : List Char) :
    (takeKindRun classify target xs).2.length ≤ xs.length := by
  have happ := takeKindRun_append classify target xs
  have hlen := congrArg List.length happ
  simp only [List.length_append] at hlen
  omega

/-- Parametric left-to-right segmentation loop tracking both scalar and UTF-16 cursors. -/
def segmentLoop (classify : Char → CharKind) (sPos uPos : Nat) : List Char → List UnitSpan
  | [] => []
  | c :: rest =>
      let cu := utf16CharLen c
      match classify c with
      | .space => segmentLoop classify (sPos + 1) (uPos + cu) rest
      | .cjkSingle | .single =>
          {
            scalarStart := sPos
            scalarEnd := sPos + 1
            utf16Start := uPos
            utf16End := uPos + cu
            chars := [c]
          } :: segmentLoop classify (sPos + 1) (uPos + cu) rest
      | .digit =>
          match htake : takeKindRun classify .digit rest with
          | (more, tail) =>
              let run := c :: more
              let sLen := run.length
              let uLen := utf16Length run
              have : tail.length < (c :: rest).length := by
                have hle := takeKindRun_snd_length_le classify .digit rest
                rw [htake] at hle
                dsimp only at hle
                simp only [List.length_cons]
                omega
              {
                scalarStart := sPos
                scalarEnd := sPos + sLen
                utf16Start := uPos
                utf16End := uPos + uLen
                chars := run
              } :: segmentLoop classify (sPos + sLen) (uPos + uLen) tail
      | .word =>
          match htake : takeKindRun classify .word rest with
          | (more, tail) =>
              let run := c :: more
              let sLen := run.length
              let uLen := utf16Length run
              have : tail.length < (c :: rest).length := by
                have hle := takeKindRun_snd_length_le classify .word rest
                rw [htake] at hle
                dsimp only at hle
                simp only [List.length_cons]
                omega
              {
                scalarStart := sPos
                scalarEnd := sPos + sLen
                utf16Start := uPos
                utf16End := uPos + uLen
                chars := run
              } :: segmentLoop classify (sPos + sLen) (uPos + uLen) tail
termination_by xs => xs.length

def segmentByKind (classify : Char → CharKind) (chars : List Char) : List UnitSpan :=
  segmentLoop classify 0 0 chars

/-- Adjacent units are strictly ordered and disjoint in both scalar and UTF-16 coordinates. -/
def unitsOrderedFrom (minS minU : Nat) : List UnitSpan → Prop
  | [] => True
  | u :: rest =>
      minS ≤ u.scalarStart ∧ u.scalarStart < u.scalarEnd ∧
      minU ≤ u.utf16Start ∧ u.utf16Start < u.utf16End ∧
      u.chars.length = u.scalarEnd - u.scalarStart ∧
      utf16Length u.chars = u.utf16End - u.utf16Start ∧
      unitsOrderedFrom u.scalarEnd u.utf16End rest

private theorem unitsOrderedFrom_mono {minS1 minS2 minU1 minU2 : Nat} {us : List UnitSpan}
    (hs : minS1 ≤ minS2) (hu : minU1 ≤ minU2) (h : unitsOrderedFrom minS2 minU2 us) :
    unitsOrderedFrom minS1 minU1 us := by
  cases us with
  | nil => trivial
  | cons u rest =>
      rcases h with ⟨h1, h2, h3, h4, h5, h6, h7⟩
      exact ⟨Nat.le_trans hs h1, h2, Nat.le_trans hu h3, h4, h5, h6, h7⟩

/-- Master structural invariant on `segmentLoop`:
    1. Every unit is non-empty, ordered, disjoint, and has exact scalar/UTF-16 widths.
    2. Every unit stays within `[sPos, sPos + xs.length]` and `[uPos, uPos + utf16Length xs]`.
    3. Flattening all emitted unit characters equals `xs.filter (fun c => classify c != .space)`. -/
private theorem segmentLoop_spec (classify : Char → CharKind) (sPos uPos : Nat) (xs : List Char) :
    let units := segmentLoop classify sPos uPos xs
    unitsOrderedFrom sPos uPos units ∧
    (∀ u ∈ units, u.scalarEnd ≤ sPos + xs.length ∧ u.utf16End ≤ uPos + utf16Length xs) ∧
    (units.map (·.chars)).flatten = xs.filter (fun c => classify c != .space) := by
  fun_induction segmentLoop classify sPos uPos xs with
  | case1 sPos uPos =>
      exact ⟨trivial, (fun _ h => by cases h), rfl⟩
  | case2 sPos uPos c rest cu hcls ih =>
      rcases ih with ⟨hord, hbound, hflat⟩
      have hcu : 1 ≤ cu := utf16CharLen_pos c
      refine ⟨unitsOrderedFrom_mono (by omega) (by omega) hord, ?_, ?_⟩
      · intro u hu
        have ⟨hs, hu'⟩ := hbound u hu
        simp only [List.length_cons, utf16Length]
        exact ⟨by omega, by omega⟩
      · simp [hcls, hflat]
  | case3 sPos uPos c rest cu hcls ih =>
      rcases ih with ⟨hord, hbound, hflat⟩
      have hcu : 1 ≤ cu := utf16CharLen_pos c
      refine ⟨?_, ?_, ?_⟩
      · dsimp only [unitsOrderedFrom]
        exact ⟨Nat.le_refl _, by omega, Nat.le_refl _, by omega, by simp, by simp [utf16Length, cu], hord⟩
      · intro u hu
        simp only [List.mem_cons] at hu
        rcases hu with rfl | hmem
        · simp only [List.length_cons, utf16Length]
          exact ⟨by omega, by omega⟩
        · have ⟨hs, hu'⟩ := hbound u hmem
          simp only [List.length_cons, utf16Length]
          exact ⟨by omega, by omega⟩
      · simp [hcls, hflat]
  | case4 sPos uPos c rest cu hcls ih =>
      rcases ih with ⟨hord, hbound, hflat⟩
      have hcu : 1 ≤ cu := utf16CharLen_pos c
      refine ⟨?_, ?_, ?_⟩
      · dsimp only [unitsOrderedFrom]
        exact ⟨Nat.le_refl _, by omega, Nat.le_refl _, by omega, by simp, by simp [utf16Length, cu], hord⟩
      · intro u hu
        simp only [List.mem_cons] at hu
        rcases hu with rfl | hmem
        · simp only [List.length_cons, utf16Length]
          exact ⟨by omega, by omega⟩
        · have ⟨hs, hu'⟩ := hbound u hmem
          simp only [List.length_cons, utf16Length]
          exact ⟨by omega, by omega⟩
      · simp [hcls, hflat]
  | case5 sPos uPos c rest hcls more tail htake run sLen uLen _ ih =>
      rcases ih with ⟨hord, hbound, hflat⟩
      have happ : more ++ tail = rest := by
        have := takeKindRun_append classify .digit rest
        rw [htake] at this
        exact this
      have hlenRest : more.length + tail.length = rest.length := by
        have := congrArg List.length happ
        simp only [List.length_append] at this
        exact this
      have hutfRest : utf16Length more + utf16Length tail = utf16Length rest := by
        have := congrArg utf16Length happ
        rw [utf16Length_append] at this
        exact this
      have hcu : 1 ≤ utf16CharLen c := utf16CharLen_pos c
      have huPos : 1 ≤ uLen := by
        change 1 ≤ utf16CharLen c + utf16Length more
        omega
      refine ⟨?_, ?_, ?_⟩
      · dsimp only [unitsOrderedFrom]
        exact ⟨Nat.le_refl _, by simp [sLen, run], Nat.le_refl _, by omega, by omega, by omega, hord⟩
      · intro u hu
        simp only [List.mem_cons] at hu
        rcases hu with rfl | hmem
        · simp only [List.length_cons, utf16Length]
          change sPos + (more.length + 1) ≤ sPos + (rest.length + 1) ∧
            uPos + (utf16CharLen c + utf16Length more) ≤ uPos + (utf16CharLen c + utf16Length rest)
          omega
        · have ⟨hs, hu'⟩ := hbound u hmem
          simp only [List.length_cons, utf16Length]
          change u.scalarEnd ≤ sPos + (rest.length + 1) ∧
            u.utf16End ≤ uPos + (utf16CharLen c + utf16Length rest)
          have hs' : u.scalarEnd ≤ sPos + (more.length + 1) + tail.length := hs
          have hu'' : u.utf16End ≤ uPos + (utf16CharLen c + utf16Length more) + utf16Length tail := hu'
          omega
      · simp only [List.map_cons, List.flatten_cons, hflat]
        have hmoreFilter : more.filter (fun ch => classify ch != .space) = more := by
          apply List.filter_eq_self.mpr
          intro ch hch
          have hall := takeKindRun_all classify .digit rest
          rw [htake] at hall
          have hchCls := hall ch hch
          simp [hchCls]
        rw [← happ, List.filter_cons, hcls]
        simp only [bne_iff_ne, ne_eq, reduceCtorEq, not_false_eq_true, ↓reduceIte,
          List.filter_append, hmoreFilter]
        rfl
  | case6 sPos uPos c rest hcls more tail htake run sLen uLen _ ih =>
      rcases ih with ⟨hord, hbound, hflat⟩
      have happ : more ++ tail = rest := by
        have := takeKindRun_append classify .word rest
        rw [htake] at this
        exact this
      have hlenRest : more.length + tail.length = rest.length := by
        have := congrArg List.length happ
        simp only [List.length_append] at this
        exact this
      have hutfRest : utf16Length more + utf16Length tail = utf16Length rest := by
        have := congrArg utf16Length happ
        rw [utf16Length_append] at this
        exact this
      have hcu : 1 ≤ utf16CharLen c := utf16CharLen_pos c
      have huPos : 1 ≤ uLen := by
        change 1 ≤ utf16CharLen c + utf16Length more
        omega
      refine ⟨?_, ?_, ?_⟩
      · dsimp only [unitsOrderedFrom]
        exact ⟨Nat.le_refl _, by simp [sLen, run], Nat.le_refl _, by omega, by omega, by omega, hord⟩
      · intro u hu
        simp only [List.mem_cons] at hu
        rcases hu with rfl | hmem
        · simp only [List.length_cons, utf16Length]
          change sPos + (more.length + 1) ≤ sPos + (rest.length + 1) ∧
            uPos + (utf16CharLen c + utf16Length more) ≤ uPos + (utf16CharLen c + utf16Length rest)
          omega
        · have ⟨hs, hu'⟩ := hbound u hmem
          simp only [List.length_cons, utf16Length]
          change u.scalarEnd ≤ sPos + (rest.length + 1) ∧
            u.utf16End ≤ uPos + (utf16CharLen c + utf16Length rest)
          have hs' : u.scalarEnd ≤ sPos + (more.length + 1) + tail.length := hs
          have hu'' : u.utf16End ≤ uPos + (utf16CharLen c + utf16Length more) + utf16Length tail := hu'
          omega
      · simp only [List.map_cons, List.flatten_cons, hflat]
        have hmoreFilter : more.filter (fun ch => classify ch != .space) = more := by
          apply List.filter_eq_self.mpr
          intro ch hch
          have hall := takeKindRun_all classify .word rest
          rw [htake] at hall
          have hchCls := hall ch hch
          simp [hchCls]
        rw [← happ, List.filter_cons, hcls]
        simp only [bne_iff_ne, ne_eq, reduceCtorEq, not_false_eq_true, ↓reduceIte,
          List.filter_append, hmoreFilter]
        rfl

/-- Theorem 1: `segmentByKind` partitions every non-whitespace scalar without drops,
    reordering, or whitespace leakage. -/
theorem segmentByKind_partitions_nonspace (classify : Char → CharKind) (chars : List Char) :
    ((segmentByKind classify chars).map (·.chars)).flatten =
      chars.filter (fun c => classify c != .space) :=
  (segmentLoop_spec classify 0 0 chars).2.2

/-- Theorem 2: all emitted units are non-empty, strictly ordered, disjoint, and carry exact
    scalar and UTF-16 widths (`utf16Length u.chars = u.utf16End - u.utf16Start`). -/
theorem segmentByKind_ordered_and_exact_widths (classify : Char → CharKind) (chars : List Char) :
    unitsOrderedFrom 0 0 (segmentByKind classify chars) :=
  (segmentLoop_spec classify 0 0 chars).1

/-- Theorem 3: every unit's scalar and UTF-16 end offsets stay within input bounds. -/
theorem segmentByKind_in_bounds (classify : Char → CharKind) (chars : List Char) :
    ∀ u ∈ segmentByKind classify chars,
      u.scalarEnd ≤ chars.length ∧ u.utf16End ≤ utf16Length chars := by
  unfold segmentByKind
  simpa using (segmentLoop_spec classify 0 0 chars).2.1

/-- Returns whether `b` is a UTF-8 continuation byte (`10xxxxxx`). -/
def isUtf8Continuation (b : UInt8) : Bool :=
  (b &&& 0xC0) == 0x80

/-- Rewinds past UTF-8 continuation bytes and the lead byte of a split multibyte scalar. -/
def rewindUtf8Lead (bytes : List UInt8) : Nat → Nat
  | 0 => 0
  | n + 1 =>
      match bytes[n]? with
      | some b => if isUtf8Continuation b then rewindUtf8Lead bytes n else n
      | none => n

/-- Clamps `bytes` to at most `maxBytes` bytes on a UTF-8 scalar boundary. -/
def clampUtf8Prefix (bytes : List UInt8) (maxBytes : Nat) : List UInt8 :=
  if bytes.length ≤ maxBytes then
    bytes
  else if maxBytes == 0 then
    []
  else
    match bytes[maxBytes]? with
    | some b =>
        if isUtf8Continuation b then
          bytes.take (rewindUtf8Lead bytes maxBytes)
        else
          bytes.take maxBytes
    | none => bytes.take maxBytes

/-- Pure specification of `encode_byte_window` / `packByteUnitsToWindow`:
    packs UTF-8 bytes of up to `maxLength` units into a `[maxLength * byteWindow]` buffer,
    clamping each unit on a UTF-8 scalar boundary and padding unused slots with `bytePadID = 256`. -/
def packByteWindow (unitBytes : List (List UInt8)) (maxLength byteWindow : Nat) : List Nat :=
  (List.range maxLength).flatMap fun row =>
    let bytes := clampUtf8Prefix ((unitBytes[row]?).getD []) byteWindow
    (List.range byteWindow).map fun col =>
      match bytes[col]? with
      | some b => b.toNat
      | none => bytePadID

/-- Every entry in `packByteWindow` lies in `0..=256` (raw UTF-8 byte or `BYTE_PAD_ID`). -/
theorem packByteWindow_values_le_pad (unitBytes : List (List UInt8)) (maxLength byteWindow : Nat) :
    ∀ v ∈ packByteWindow unitBytes maxLength byteWindow, v ≤ bytePadID := by
  intro v hv
  unfold packByteWindow at hv
  rw [List.mem_flatMap] at hv
  rcases hv with ⟨row, _, hcol⟩
  rw [List.mem_map] at hcol
  rcases hcol with ⟨col, _, rfl⟩
  cases h : (clampUtf8Prefix ((unitBytes[row]?).getD []) byteWindow)[col]? with
  | none => exact Nat.le_refl _
  | some b =>
      dsimp only
      have hb : b.toNat < 256 := b.toNat_lt
      unfold bytePadID
      omega

/-- Exact output length of `packByteWindow` is `maxLength * byteWindow`. -/
theorem packByteWindow_length (unitBytes : List (List UInt8)) (maxLength byteWindow : Nat) :
    (packByteWindow unitBytes maxLength byteWindow).length = maxLength * byteWindow := by
  unfold packByteWindow
  have hgen : ∀ (rows : List Nat),
      (rows.flatMap fun row =>
        let bytes := clampUtf8Prefix ((unitBytes[row]?).getD []) byteWindow
        (List.range byteWindow).map fun col =>
          match bytes[col]? with
          | some b => b.toNat
          | none => bytePadID).length = rows.length * byteWindow := by
    intro rows
    induction rows with
    | nil => simp
    | cons r rest ih =>
        simp only [List.flatMap_cons, List.length_append, List.length_map, List.length_range,
          List.length_cons, ih, Nat.succ_mul]
        omega
  simpa [List.length_range] using hgen (List.range maxLength)

end Formal.Text.ByteUnits
