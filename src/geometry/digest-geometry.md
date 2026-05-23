# `src/geometry` directory guide

This directory is the geometry layer for the extension's analysis pipeline. It turns paragraph embeddings into a structural view of the corpus, then uses that structure to annotate statements with basin, region, and query-relevance information.

The directory is easiest to understand as one public pipeline plus a set of supporting files:

- `measure.ts` builds the geometric substrate from paragraph embeddings.
- `interpret.ts` turns that substrate into regions, basin structure, and periphery signals.
- `annotate.ts` writes geometry back onto statements and computes query relevance.
- `engine.ts` is the top-level orchestrator that runs those phases in order.
- `index.ts` is the public export surface for the rest of the codebase.

## File-by-file

### `index.ts`

This is the module boundary for `src/geometry`.

It re-exports:

- core types from `types.ts`
- substrate-building functions from `measure.ts`
- interpretation functions from `interpret.ts`
- annotation and query-relevance functions from `annotate.ts`
- the full pipeline entry point from `engine.ts`

If another part of the app imports from `src/geometry`, this is the file it should usually target.

### `types.ts`

This is the schema file for the whole geometry subsystem.

It defines the main shapes used across the directory and acts as the contract boundary between geometry and the rest of the pipeline.

The types are grouped into a few distinct layers:

- `GeometricSubstrate` and `DegenerateSubstrate`
- pairwise similarity and mutual-rank graph types
- `MeasuredRegion`
- gate and periphery result types
- `SubstrateInterpretation`
- per-node structural and basin profiles

More specifically:

- `ExtendedSimilarityStats` and `PairwiseFieldStats` describe the similarity distribution that the rest of the module reasons over.
- `PairwiseField` holds both the dense pairwise similarity matrix and the sorted per-node neighbor lists.
- `MutualRankGraph`, `MutualRankEdge`, and related threshold/node stat types describe the thresholded recognition graph derived from the field.
- `NodeLocalStats` is the measured node-level summary attached to each paragraph.
- `SubstrateHealth` is the pre-computed gate input used by `interpret.ts`.
- `MeasuredRegion` is the flat region object that downstream code consumes.
- `PeripheryResult`, `BasinNodeProfile`, and `NodeStructuralProfile` hold the higher-level interpretation layer outputs.
- `SubstrateInterpretation` is the full interpreted result returned by `interpretSubstrate()`.

Three details matter here:

- `recognitionMass` is the current per-node connectivity signal. Older docs may still refer to `isolationScore`; that is no longer the field name used on nodes.
- regions and basins are modeled as separate lenses. `regions` come from gap regionalization, while basin membership is tracked separately in interpretation results.
- `nodeAnnotations` is the current mechanism for attaching basin and region IDs back to nodes without mutating the substrate shape in place.

### `measure.ts`

This file builds the base geometry substrate from paragraph embeddings.

The easiest way to read it is as four layers plus degenerate handling:

1. utilities for quantization and summary statistics
2. pairwise field construction
3. mutual-recognition graph construction
4. node and health derivation
5. degenerate substrate fallback

Its responsibilities are:

- computing the full pairwise similarity field
- quantizing similarities for deterministic thresholds
- building the mutual-recognition graph
- deriving per-node stats like `recognitionMass` and `mutualRankDegree`
- deriving health metrics used by downstream gate logic
- computing optional 2D UMAP layout data
- returning a degenerate substrate when geometry cannot be meaningfully built

Important exports:

- `measureSubstrate()` is the main entry point
- `buildGeometricSubstrate` is a backward-compat alias
- `buildMutualRankGraph()`, `computeNodeStats()`, and `computeExtendedStatsFromArray()` are reusable helpers

Internal breakdown:

- `quantize()` enforces the fixed six-decimal rounding policy used throughout the substrate.
- `computeExtendedStatsFromArray()` computes the percentile and variance summary for similarity values.
- `buildPairwiseField()` creates the symmetric pairwise similarity matrix, the per-node sorted neighbor ranking, and the histogram/discrimination stats.
- `buildMutualRankGraph()` computes a per-node `mean + stddev` threshold, keeps only mutual above-threshold recognition edges, and builds adjacency plus threshold diagnostics.
- `computeNodeStats()` translates graph connectivity back onto paragraphs as `NodeLocalStats`, including `recognitionMass` percentile ranking.
- `deriveHealth()` condenses the substrate into the small health summary that gating later reads.
- `buildDegenerateSubstrate()` returns a structurally valid empty-ish substrate for failure or too-thin-input cases.
- `measureSubstrate()` sequences everything and adds `layout2d` as a side computation.

Current degenerate reasons are:

- `embedding_failure`
- `insufficient_paragraphs`
- `all_embeddings_identical`

This is the file that answers: "given paragraphs and embeddings, what does the graph of local recognition look like?"

### `interpret.ts`

This file turns a measured substrate into a structural reading of the corpus.

This is the most interpretation-heavy file in the directory. It does not touch raw embeddings directly except where it needs them for gap regionalization or centroid-style region comparison; most of its work is about turning the measured substrate into stable higher-level structures.

Its responsibilities are:

- gate evaluation to decide whether geometry is strong enough to use
- running basin inversion
- running gap regionalization when embeddings are available
- constructing `MeasuredRegion[]`
- computing corpus mode and periphery
- producing node-to-region and node-to-basin annotations
- building structural profiles used by downstream UI and analysis

Important current behavior:

- basin detection is computed internally with `algorithms/basin-inversion-bayesian.ts`
- region construction is gap-based, not basin-based
- `identifyPeriphery()` treats basin structure as the authority for dominant-core vs parallel-core decisions

Internal breakdown:

- `evaluateGate()` reads only `substrate.health` plus the degenerate flag and decides whether geometry should proceed, be skipped, or be treated as insufficiently structured.
- `buildTopologyIndex()` creates plain maps for basin membership, gap membership, node neighborhood, and node recognition values before typed regions are constructed.
- `collectRegionIdentities()` converts gap regions into raw region identities containing node IDs, statement IDs, model indices, and source IDs.
- `computePopulationMetrics()` computes the metrics later attached to each region, including density, average internal similarity, recognition mass, and nearest-carrier similarity.
- `constructMeasuredRegions()` turns identity plus metrics into final `MeasuredRegion` objects.
- `identifyPeriphery()` is the basin-authoritative periphery classifier. It decides dominant-core vs parallel-cores and marks peripheral nodes, optionally consulting singleton gap regions.
- `buildBasinNodeProfiles()` computes per-node intra-basin vs inter-basin separation signals.
- `buildStructuralProfiles()` adds normalized connectivity, gap strength, and basin separation information for each node.
- `interpretSubstrate()` orchestrates all of the above and builds the final `SubstrateInterpretation`.

Important design choices in this file:

- basin topology and region topology are intentionally kept separate
- regions are currently always sourced from gap regionalization
- periphery is decided from basin structure, not from the region list
- node annotations are derived maps rather than mutations on substrate nodes

This is the file that answers: "now that we have a graph, what shape does the corpus have?"

### `annotate.ts`

This file projects geometry back onto extracted statements.

It does two related jobs:

- `enrichStatementsWithGeometry()` attaches `geometricCoordinates` to each `ShadowStatement`
- `computeQueryRelevance()` scores statements against a query embedding

`annotateStatements()` is the convenience wrapper when both are needed together.

Internal breakdown:

- statement enrichment works by mapping statement IDs to paragraph IDs, then paragraph IDs to substrate nodes
- interpretation data is optional, but when present it supplies region and basin IDs
- query relevance prefers statement embeddings and falls back to paragraph embeddings
- `querySimilarity` is the raw cosine score; `querySimilarityNormalized` exists for display-oriented consumers

More specifically:

- `EnrichmentResult` is defined locally here because it is specific to the statement-enrichment operation.
- `QueryRelevanceStatementScore` and `QueryRelevanceResult` are also owned here because they are statement-facing outputs rather than substrate types.
- `enrichStatementsWithGeometry()` enriches in place and records failures such as `no_paragraph` or `no_node`.
- table-cell statements get special handling: if their paragraph exists but no node is found, they still receive a minimal geometry object instead of being counted as a hard failure.
- `computeQueryRelevance()` builds a `statementScores` map keyed by statement ID and keeps both raw cosine and normalized display form.
- `annotateStatements()` exists to avoid repeating the statement-to-paragraph index build when both enrichment and relevance are needed in one call.

This is the file that answers: "how do we attach geometry to the statements the UI actually renders?"

### `engine.ts`

This is the thin orchestrator for the full geometry pipeline.

`buildGeometryPipeline()` currently does four steps:

1. measure the substrate
2. interpret the substrate
3. enrich statements with geometry
4. optionally compute query relevance

It returns:

- `substrate`
- `interpretation`
- `queryRelevance`

This file is intentionally small. Its main value is not complexity but call-site simplification and phase discipline.

Its role is:

- accept the full cross-phase input bundle in one place
- run the geometry phases in the right order
- make query relevance clearly optional
- ensure statement enrichment happens after interpretation, not before

Callers that need the whole geometry stack should usually use this file. Callers that need only one phase should import that phase directly.

### `layout.ts`

This is the visualization helper.

`computeUmapLayout()` projects paragraph embeddings into 2D coordinates using `umap-js`, normalizes them into `[-1, 1]`, and returns them as `Layout2DResult`.

Internal breakdown:

- it gathers only paragraphs that actually have embeddings
- it returns all-zero coordinates when there are fewer than two valid vectors
- it uses a seeded UMAP instance for stable projection behavior
- it normalizes the projected bounds into a common display range
- it fills any missing paragraph IDs with `[0, 0]`

This layout is a side computation, not a logic dependency. Geometry decisions do not depend on 2D placement.

### `queryRelevance.test.ts`

This is the local test coverage for query relevance scoring.

Right now it verifies that:

- each statement gets a `querySimilarity`
- aligned embeddings score highly
- orthogonal embeddings score near zero
- the old `simRaw` field is not part of the returned API

This file is useful as a lightweight contract check for `annotate.ts`.

### `digest.txt`

This appears to be a large scratch or reference artifact related to geometry work, not a runtime module. It is not part of the public geometry API and is not imported by the pipeline.

Treat it as supporting material unless a task explicitly needs it.

## `algorithms/`

This subdirectory contains the lower-level clustering and basin-detection routines used by the interpretation phase.

### `algorithms/basin-inversion-bayesian.ts`

This is the basin algorithm currently used by `interpret.ts`.

It works from the measured substrate rather than raw embeddings and uses:

- per-node change-point detection on sorted similarity profiles
- mutual inclusion between node neighborhoods
- Jaccard-gated union-find to avoid spurious transitive merges

It returns the shared `BasinInversionResult` shape used elsewhere in the app.

The file itself breaks down into:

- helper math and union-find utilities
- `computeNodeProfile()` for per-node change-point detection
- mutual-inclusion pair construction
- Jaccard-threshold derivation from the overlap distribution
- union-find basin extraction
- status, threshold, bridge-pair, and diagnostic assembly

If you are debugging current basin behavior, this is the first algorithm file to read.

### `algorithms/basin-inversion.ts`

This is an older or alternate basin-detection implementation based on global similarity distribution analysis and KDE valley finding.

Unlike the Bayesian version, it works from raw ID/vector inputs instead of a measured substrate. It still produces a compatible `BasinInversionResult`, which makes it useful as a reference implementation or fallback candidate, but it is not the current algorithm wired into `interpret.ts`.

The file is centered on:

- KDE sweeps over the pairwise similarity distribution
- peak and valley detection across bandwidth ladders
- selection of a stable valley threshold
- basin assignment via union-find
- diagnostic output about peaks, valleys, bandwidth windows, and bridge pairs

### `algorithms/gap-regionalization.ts`

This file computes gap-based regions directly from embeddings.

Its flow is:

- build pairwise similarities
- detect upper and lower gaps per node
- classify neighbors into upper, middle, and lower bands
- connect reciprocal-upper relationships
- build core components with union-find
- assign leftover nodes by voting

More concretely, it owns:

- `GapRegionalizationResult`, `GapRegion`, `NodeGapProfile`, and `GapRegionalizationMeta`
- the local cosine and summary-stat helpers it needs
- the reciprocal-upper edge construction used to define cores
- the vote-assignment step that places non-core nodes into nearby regions when possible

`interpret.ts` uses this file as the source of region membership. In the current design, regions come from here, while basin identity comes from basin inversion.

## How the directory fits together

The live call flow is:

`engine.ts` -> `measure.ts` -> `interpret.ts` -> `annotate.ts`

And inside interpretation:

- `interpret.ts` calls `algorithms/basin-inversion-bayesian.ts` for basin structure
- `interpret.ts` calls `algorithms/gap-regionalization.ts` for region construction

`layout.ts` is optional support during measurement, and `types.ts` is the shared contract layer for everything else.

## What is outdated in older docs

If you see older notes about this directory, a few things have changed:

- node-level geometry now centers on `recognitionMass`, not `isolationScore`
- region construction is gap-driven in current code
- the active basin algorithm is the Bayesian implementation
- `engine.ts` returns `substrate`, `interpretation`, and optional `queryRelevance`; statement enrichment happens in place

## Practical reading order

For most tasks, read these files in this order:

1. `index.ts` to see the public surface
2. `engine.ts` to see the top-level flow
3. `measure.ts` for substrate construction
4. `interpret.ts` for region and basin logic
5. `annotate.ts` for statement-facing behavior
6. `types.ts` when you need the exact contract

If the task is specifically about clustering behavior, jump from `interpret.ts` into `algorithms/`.
