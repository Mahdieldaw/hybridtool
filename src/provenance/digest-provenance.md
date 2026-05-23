# `src/provenance` directory guide

This directory is the provenance layer of the analysis pipeline. It decides which claims own which statements, validates relationships between claims, turns that ownership into routing and surface-level risk signals, and finally classifies what remains unclaimed.

At a high level, the runtime flow is:

- `measure.ts` builds the foundational provenance structures.
- `validate.ts` validates conflicts and resolves jointly-owned statements.
- `surface.ts` turns provenance into routing and blast-surface outputs.
- `structure.ts` analyzes the claim graph topology.
- `classify.ts` groups claimed and unclaimed statements.
- `engine.ts` orchestrates the whole sequence.

This folder also contains a semantic-mapper prompt/parser, a structural fingerprint adapter, and several focused tests for the newer measurement model.

## File-by-file

### `engine.ts`

This is the top-level provenance orchestrator.

`buildProvenancePipeline()` currently:

1. runs `measureProvenance()`
2. filters table-cell statements out of the downstream measurement path
3. runs `validateEdgesAndAllegiance()`
4. builds claim structural fingerprints
5. runs `computeTopologicalSurface()`
6. runs `runStructurePhase()`
7. runs `computeStatementClassification()`

Important current behavior:

- the engine keeps `enrichedClaims` from upstream as the downstream claim objects
- table cells stay attached to claims for editorial/synthesis consumers
- table cells are stripped from the provenance structures that feed validation, routing, and classification
- the output now includes `claimStructuralFingerprints` and `claimConcordance` in addition to the older provenance outputs

If you need to understand the live provenance call graph, start here.

### `measure.ts`

This is the foundational provenance builder and the biggest file in the directory.

Its job is to construct the core ownership substrate that every later phase reads from.

It currently handles:

- claim embeddings
- claim-to-paragraph similarity measurement
- competitive assignment of paragraphs to claims
- mixed-method merging of competitive and claim-centric pools
- canonical statement selection
- ownership accumulation
- exclusivity derivation
- claim density profiles
- statement-level passage extraction
- claim footprint measurement
- claim concordance
- claim paragraph environment measurement
- scope denominator table generation

Important exported pieces:

- `measureProvenance()` is the main phase entry point
- `computeClaimFootprintMeasurement()` builds the claim footprint rollups now used heavily by surface and fingerprint logic
- `computeClaimParagraphEnvironment()` builds a fuller paragraph partition from a claim’s point of view
- `buildScopeDenominatorTable()` builds the denominator table consumed by `shared/scoped-mass.ts`
- `buildClaimConcordance()` computes pairwise overlap diagnostics between claims

This file is the source of truth for:

- `ownershipMap`
- `canonicalSets`
- `canonicalStatementIds`
- `exclusiveIds`
- `claimDensity`

If those structures look wrong downstream, the bug usually starts here.

### `validate.ts`

This file performs Phase 2 of provenance.

It has two main jobs:

- validate claim conflicts
- refine jointly-owned statements down to a primary claim when possible

Conflict validation currently uses:

- triangle residual when a query embedding is available
- cross-pool proximity as the fallback

Provenance refinement currently uses a tiered approach:

- calibrated allegiance when enough local evidence exists
- centroid fallback when calibration is too thin
- passage-dominance fallback when embeddings do not resolve the case

The main export is `validateEdgesAndAllegiance()`.

This is the file to read when claim-vs-claim conflict validation or shared-statement resolution looks suspicious.

### `surface.ts`

This file performs Phase 3 and is one of the most behaviorally important provenance modules.

It turns the ownership and density substrate into:

- `passageRoutingResult`
- `blastSurfaceResult`

Its responsibilities include:

- mass- and footprint-based routing inputs
- route planning and claim ordering
- label-excision compatibility work
- twin-map computation
- deletion and degradation risk analysis
- speculative mixed-resolution analysis
- source continuity generation for downstream editorial consumers

Important exports:

- `computeTopologicalSurface()` is the main phase entry point
- `buildMassEligibilityDiagnostic()` exposes the diagnostic view of eligibility decisions
- `buildSourceContinuityMap()` builds linked-list style passage continuity metadata
- `computeNounSurvivalRatio()` is the local semantic-density helper used in degradation scoring

Important current direction:

- routing now centers on structural route plans, not the old named landscape labels
- footprint-derived values are first-class inputs
- many older scalar labels remain only as compatibility or diagnostic concerns, not routing authority

If you are debugging routed claim order, blast-surface scores, or label-excision migration, this is the file to inspect.

### `structure.ts`

This file performs Phase 4: global graph topology analysis over the claim graph.

It computes:

- connected components
- prerequisite chains
- hub detection
- articulation points
- convergence points
- tradeoff pairs
- cascade risks
- layered problem-structure summaries
- secondary structural patterns like keystone, chain, fragile, challenged, and conditional

The main export is `analyzeGlobalStructure()`, with `runStructurePhase` and `computeStructuralAnalysis` as aliases.

This file is about the claim graph itself, not about embeddings or statement ownership.

### `classify.ts`

This file performs Phase 5: statement classification.

`computeStatementClassification()` groups statements into:

- claimed statements, using `ownershipMap` directly
- unclaimed paragraph groups, assigned by nearest claim embedding

Important current behavior:

- `ownershipMap` is required input, not reconstructed internally
- passage membership is derived from `claimDensityResult.statementPassages`
- unclaimed groups carry similarity and query-relevance summary stats

This is the file that translates provenance outputs into the claimed/unclaimed structures the rest of the app can present.

### `semantic-mapper.ts`

This file is adjacent to the deterministic provenance pipeline rather than inside it.

It provides:

- `buildSemanticMapperPrompt()`
- `parseSemanticMapperOutput()`

The current prompt framing is cross-read oriented: the model is asked to read all responses together and surface convergence, tension, and singular contributions instead of just answering the original question.

This file feeds the claim and edge inputs that provenance later consumes, but it is not part of the five deterministic provenance phases.

### `claim-structural-fingerprint.ts`

This file builds a read-only structural summary per claim from existing provenance outputs.

`buildClaimStructuralFingerprints()` combines:

- footprint rollups
- statement passages
- mixed provenance assignment data
- optional provenance refinement signals

It produces per-claim fingerprints covering:

- footprint structure
- passage shape
- model treatment
- assignment health
- diagnostic flags

This module is especially useful when you need a compact, inspection-friendly structural snapshot of a claim rather than the full lower-level provenance substrate.

### `digest.txt`

This appears to be a large reference or scratch artifact, not a runtime module. It is not part of the normal provenance execution path.

Treat it as supporting material unless a task explicitly needs it.

## Tests in this directory

### `claim-paragraph-environment.test.tsx`

This file covers the newer paragraph-environment and denominator-table logic in `measure.ts`.

It verifies things like:

- per-statement and per-entry mass partitions
- owned-footprint vs competitive-candidate behavior
- relationship between footprint output and paragraph environment
- scope denominator and `scopedShare()` behavior

If you change claim paragraph environment logic, this is the key safety net.

### `claim-structural-fingerprint.test.tsx`

This file covers the claim structural fingerprint layer and related footprint behavior.

It checks:

- canonical footprint atoms and rollups
- zero-presence claim behavior
- contested paragraph accounting
- fingerprint output shape
- diagnostic measurement guard behavior

### `phase4-label-excision.test.tsx`

This file covers the surface/routing migration away from older landscape-style labels.

It verifies that:

- routing is driven by `routePlan`
- legacy route mirrors are absent
- `claimStatus` replaces older compatibility outputs
- editorial prompt construction stays free of the removed landscape label vocabulary

This is the test to watch when changing `surface.ts` routing outputs.

### `surface.mass-eligibility.test.tsx`

This file covers the newer footprint-based routing eligibility and related scalar migration in `surface.ts`.

It checks:

- eligibility based on canonical footprint mass
- zero-footprint behavior
- replacement scalar fields
- route plan behavior
- ordering based on continuous dominance metrics
- global sovereign share semantics
- query distance staying diagnostic rather than routing-active

## How the directory fits together

The live deterministic flow is:

`engine.ts` -> `measure.ts` -> `validate.ts` -> `surface.ts` -> `structure.ts` -> `classify.ts`

And alongside that flow:

- `semantic-mapper.ts` helps produce the upstream claim and edge inputs
- `claim-structural-fingerprint.ts` builds an analysis-friendly structural summary from provenance results

## Current design notes that matter

A few current behaviors are easy to miss if you are reading older docs:

- provenance now leans heavily on claim footprint rollups, not just older paragraph-majority concepts
- table cells are preserved for some downstream consumers but filtered out of the measurement-safe provenance path
- `statementPassages` are the primary passage structure
- routing now centers on structural route plans and claim status rather than the old landscape labels
- the engine returns structural fingerprints and concordance alongside the classic provenance outputs

## Practical reading order

For most provenance tasks, read these files in this order:

1. `engine.ts` for the live phase order
2. `measure.ts` for ownership and canonical source construction
3. `surface.ts` for routing and blast-surface behavior
4. `validate.ts` for conflict validation and shared-statement resolution
5. `classify.ts` for claimed/unclaimed output behavior
6. `structure.ts` for graph topology
7. `claim-structural-fingerprint.ts` if you need the compact structural summary layer

If the task is specifically about mapper prompts or parser behavior, jump to `semantic-mapper.ts` early instead.
