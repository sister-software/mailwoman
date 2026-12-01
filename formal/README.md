# Mailwoman Formal Verification (`formal/`)

Pure Lean 4 (`Init` and `Std`, zero Mathlib) specifications, machine-checked proofs, and a native JSON oracle for Mailwoman's pure mathematical subsystems.

## Toolchain

`formal/lean-toolchain` pins `leanprover/lean4:v4.36.0`. Build every proof and the differential oracle executable from `formal/`:

```sh
cd formal && lake build
```

## Policy

Every file under `formal/` must compile with zero `sorry`, zero custom `axiom` declarations, and zero `native_decide` uses. The `formal-soundness` repository health check enforces this boundary.

## Modules

- `Formal.Decoder.Containment`: canonical `ComponentTag` enumeration with string round-trip, `westernParentOf` / `settlementParentOf` containment DAG acyclicity proofs, strict well-founded parent order for self-nesting venues, `findParent` zero `illegal-edge` soundness, and terminating `rootOf` reachability.
- `Formal.Decoder.Cardinality`: `isSingletonTag`, `repeatsSingletonTag`, equivalence with `emitSpanTags` singleton counts over a shared span-boundary specification, and `selectCardinalityClean` non-fallback validity.
- `Formal.Decoder.Viterbi`: exact tropical semiring (`WithBot Int`) Viterbi DP with global optimality (`viterbi_optimal`), attainment (`viterbi_attains_score`), and BIO validity soundness (`viterbi_bio_valid`).
- `Formal.Decoder.SemiMarkov`: exact tropical semi-Markov segment decoder proving `[0, seqLen)` gapless/non-overlapping partitions (`validSegmentation_covers_exact`), `O` length-1 enforcement, DP global optimality (`bestSegmentationScore_ge_valid`), k-best descending order and cardinality bounds, and `goldSegments (expandSegments segs) = (segs, true)` round-trip inversion.
- `Formal.Resolver.Ordering`: `outcomeSatisfies` partial-order laws (reflexivity, antisymmetry, transitivity), `orderGroup` / `reorderClass` / `partitionByOutcome` permutation and length proofs (`List.Perm`), and slot-by-slot `conformanceKey` preservation.
- `Formal.Resolver.Outcome`: `outcomeSatisfies` partial-order laws on `String`, `checkOutcomeOptions` validation soundness, `unionOutcomes` membership / contested-monotonicity / source-union preservation, `partitionByContainment` permutation (`List.Perm`) / exact-tier slot preservation / within-tier stability, and `adminContainmentVerdict` characterization.
- `Formal.Router.ScriptRouter`: single-segment and leading-script declaration-order independence under pairwise-disjoint `routingScripts`, abstention-extension monotonicity of `routeFamilyWithLeadingRun` and `routeFamilyWithPostcode`, confidence threshold filtering (`0.9` / 900 bps), and refusal of families without `routingScripts`.
- `Formal.Evidence.Coverage`: `CoverageBasis`, `supportsExclusion`, and the `requireExclusionBasis` soundness and refusal theorems proving an `Exclusion` requires designated/surveyed coverage, matching fold identities, and admitted country scope.
- `Formal.License.Machines`: single-step and multi-step trace precedence safety for `licenseMachine`, absorbing-state trace theorems for `emailMachine` and `jobMachine`, and `publicLicenseStatus` mapping.
- `Formal.License.Entitlement`: Gregorian `CalendarDate` validation and inclusive UTC expiry arithmetic, `mwl1`/`mwt1` training and deployment entitlement refusal/admission proofs, and structured SPDX AST (`SpdxExpr`) obligation choices.
- `Formal.License.Spdx`: linear-time SPDX lexer and recursive-descent parser (`WITH > AND > OR` precedence), exact DNF branch-obligation soundness and completeness (`satisfies_iff_exists_branch`), Boolean lattice laws (`AND`/`OR` commutativity, associativity, idempotence, distributivity, monotonicity), fail-closed behavior on unrecognized identifiers, and flat-union dominance (`branch_subset_flatUnion`).
- `Formal.Eval.Verdict`: held-out provenance lattice isolation and monotonicity under corpus overlap, per-check bound decision and zero-width refusal soundness, and overall `aggregateVerdict` pass/fail dominance proofs.
- `Formal.Eval.Certificate`: exact base-10 decimal certificate verifier (`verifyReleaseCertificate`) proving that any accepted `.pass` certificate satisfies artifact digest equality, global prerequisites, provenance isolation, positive interval width, and threshold attainment on every check.
- `Formal.Text.Splice`: monotone single-edit span retargeting (`retargetSpan`) preserving well-formedness, disjointness/order, and untouched substrings (`spliceChars_preserves_before`, `spliceChars_preserves_after`).
- `Formal.Text.ByteUnits`: deterministic Unicode byte-unit segmentation proving exact non-whitespace partition, strict scalar and UTF-16 ordering/disjointness, exact UTF-16 width correspondence across astral scalars, and byte-window packing bounds (`0..=256`).
- `Main`: native NDJSON oracle CLI (`lake exe mw-formal-oracle`) exercised by `lib/formal/oracle.test.ts` against the TypeScript implementations.
- `VerifyVerdict`: standalone release-verdict certificate verifier CLI (`lake exe mw-verify-verdict`) auditing `ReleaseVerdict` JSON emitted by `evaluateReleaseSpec`.
- `ExportTables`: canonical table exporter CLI (`lake exe mw-formal-tables`) emitting `formal/generated/tables.json`, checked against production TypeScript tables by the `formal-tables` repository health check.
