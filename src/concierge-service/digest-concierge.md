# concierge-service - file digest

This digest covers the source files in `src/concierge-service`. Test files and generated dump-style digest files are intentionally excluded.

## Role In The System

`concierge-service` prepares the final synthesis context for the singularity answer. It does three related jobs:

- Builds a concierge prompt around the user query and optional evidence substrate.
- Asks an editorial mapper to arrange already-extracted claim and unclaimed evidence into reading threads.
- Resolves those editorial threads back into text for the singularity prompt, with a separate position brief for claim arrangement.

The current implementation is claim/unclaimed-run based. It does not build the older passage-density or passage-routing index described by previous digests.

## Current Flow

```text
CorpusTree + claimed statement ids
  -> buildUnclaimedRuns()
  -> buildEditorialPrompt()
  -> editorial model returns JSON
  -> parseEditorialOutput()
  -> artifact.editorialAST
  -> buildEvidenceSubstrate()
  -> buildConciergePrompt()
  -> singularity provider input
```

## concierge-service.ts

Builds the final singularity prompt.

Exports:

- `ConciergePromptOptions`
- `buildConciergePrompt(userMessage, options?)`
- `ConciergeService`

### Options

`ConciergePromptOptions` currently includes:

- `evidenceSubstrate?: string`
- `isFirstTurn?: boolean`

`isFirstTurn` is present in the type but is not currently used by `buildConciergePrompt`.

### User Message Escaping

The internal `escapeUserMessage(msg)` helper:

- Wraps the user message in a fenced code block.
- Escapes markdown code fences inside the message.
- Defuses `</query>` by rewriting it to avoid breaking the prompt's query wrapper.

### Prompt Shape

`buildConciergePrompt` returns a long-form "Singularity Prompt" string that:

- Frames the answer as a real decision for a real person.
- Places the sanitized user message inside `<query>...</query>`.
- Optionally injects `<EVIDENCE_SUBSTRATE>...</EVIDENCE_SUBSTRATE>`.
- Instructs the model to answer beyond the provided material if needed while staying rooted in the user's situation.

`ConciergeService` currently exposes only `buildConciergePrompt`.

## editorial-mapper.ts

Builds the editorial arrangement prompt, extracts unclaimed runs, and validates editorial JSON output.

Imports:

- Shared artifact/types: `Claim`, `EditorialAST`, `EditorialThread`, `EditorialThreadItem`, `SurfacedUnclaimedEntry`, `UnclaimedRun`.
- Corpus tree types: `CorpusTree`, `ModelNode`.
- `extractJsonFromContent` for parsing model output.

### Unclaimed Run Extraction

`buildUnclaimedRuns(corpus, claimedStatementIds)`

- Walks each model in corpus order.
- Sorts paragraphs by `paragraphOrdinal`.
- Sorts statements by `statementOrdinal`.
- Groups consecutive statements whose IDs are not in `claimedStatementIds`.
- Flushes a run whenever a claimed statement interrupts it.
- Emits stable run IDs in the form `u_m{modelIndex}_{ordinal}`.
- Stores `modelIndex`, `statementIds`, and concatenated run text.

This does not assign unclaimed runs to claims. It only preserves contiguous uncaptured source material for editorial selection.

`buildUnclaimedStatementMeta(corpus, claimedStatementIds)`

- Builds a map from unclaimed statement id to `{ modelIndex, paragraphOrdinal, statementOrdinal }`.
- Used later to validate surfaced unclaimed statement IDs and sort them back into canonical corpus order.

### Editorial Prompt Construction

`buildEditorialPrompt(userQuery, corpus, unclaimedRuns, claims, claimedStatementIds)`

Builds a prompt for an editorial model. The model is asked to arrange useful evidence into threads, not generate the final answer.

The prompt contains:

- User query.
- Full corpus by model in document order.
- Claimed text as normal prose.
- Unclaimed runs cordoned into `UNCLAIMED_RUN` blocks and individual unclaimed statements labeled with statement IDs.
- Claim inventory with claim id, label, and text.
- Thread construction instructions.
- Role definitions.
- Required JSON schema.

Allowed item roles:

- `anchor`
- `development`
- `alternative`

Allowed item types in output:

- `claim`, with an `id` from the claim inventory.
- `surfaced_unclaimed`, with `statement_ids` from unclaimed-run blocks.

Prompt invariants:

- Each thread should have an anchor.
- Each claim ID should appear at most once.
- Exactly one thread should have `start_here: true`.
- `thread_order` should include every thread.
- Unclaimed text should be selected by statement ID, not assigned to a claim.

### Editorial Output Parsing

`parseEditorialOutput(rawText, validClaimIds, unclaimedStatementMeta)`

Validates the editorial model's JSON and returns:

```ts
{
  success: boolean;
  ast?: EditorialAST;
  errors: string[];
}
```

Parser behavior:

- Extracts JSON from fenced or surrounding text with `extractJsonFromContent`.
- Requires `threads` to be an array.
- Accepts explicit claim items and legacy type-less claim-id items.
- Drops unknown or duplicate claim IDs.
- Drops surfaced-unclaimed items with no valid statement IDs.
- Sorts surfaced unclaimed statement IDs by corpus sort keys.
- Creates synthetic surfaced-unclaimed IDs as `su_{threadId}_{index}`.
- Records surfaced entries in `ast.surfacedUnclaimed`.
- Defaults unknown roles to `development`.
- Promotes the first valid item to `anchor` if a thread lacks an anchor.
- Drops threads that are empty after validation.
- Enforces exactly one `start_here` thread, defaulting to the first valid thread when missing.
- Completes or derives `thread_order`.
- Preserves diagnostics as `{ flat_corpus, notes }`.

Errors are accumulated for diagnostics. The parser can still succeed with recoverable errors as long as at least one valid thread remains.

## evidence-substrate.ts

Resolves an editorial AST back to readable evidence text for the concierge prompt.

Export:

- `buildEvidenceSubstrate(artifact, mappingText, citationSourceOrder)`

### Resolver

The internal `buildResolver(artifact, citationSourceOrder)` resolves editorial item IDs to text, model name, and claim label.

It builds lookup material from:

- `artifact.semantic.claims`
- `artifact.index.statementIndex`, when present
- `artifact.corpus.models` as fallback
- `artifact.mixedProvenanceResult` or `artifact.mixedProvenance`
- `artifact.editorialAST.surfacedUnclaimed`
- legacy `artifact.unclaimedRuns`

Resolution cases:

- Surfaced unclaimed synthetic ID: joins selected statement texts and reports one model name or "`N models`".
- Legacy unclaimed run ID: returns run text and model display name.
- Claim ID: prefers canonical statement texts from mixed provenance; falls back to claim text.

Model names are resolved through `resolveModelDisplayName`.

### Thread Formatting

The internal `formatEditorialThreads(ast, resolve)`:

- Starts with `ast.orientation` when present.
- Orders threads by `ast.thread_order`, appending any missing thread records afterward.
- Renders each thread label and `why_care`.
- Renders each resolvable item as `[ROLE | modelName | claimLabel]` followed by text.
- Skips items that cannot be resolved or have no text.

### Public Assembly

`buildEvidenceSubstrate(artifact, mappingText, citationSourceOrder)`

- Adds an `=== EDITORIAL THREADS ===` section when an artifact has a non-empty editorial AST.
- Adds an `=== MAPPING RESPONSE ===` section when `mappingText` is non-empty.
- Returns the sections joined by blank lines.
- Returns an empty string when neither section has content.

The function tolerates `artifact = null` and can still return a mapping-only substrate.

## position-brief.ts

Builds a spatial text arrangement of claims for concierge context.

Exports:

- `buildPositionBriefFromClaims(claims)`
- `buildPositionBrief(analysis)`

### Support-Ratio Ordering

`buildPositionBrief` expects `StructuralAnalysis` with `claimsWithLeverage` and `edges`.

Before sorting claims by support ratio it calls:

```ts
assertMeasurementConsumer('supportRatio', 'synthesis', 'position brief claim ordering')
```

This records that support ratio is being consumed by synthesis logic.

### Bucket-Anchor Algorithm

Behavior:

- Empty claim list returns an empty string.
- Claims are sorted by descending `supportRatio`.
- Top half becomes `mainstream`.
- Bottom half becomes `anchors`.
- Each anchor starts a bucket.
- Mainstream claims with an edge to an anchor go into that anchor's bucket.
- Unassigned mainstream claims are distributed round-robin across buckets.
- Bucket order is randomized with Fisher-Yates.

Within each bucket:

- Anchor text appears first.
- Conflict/tradeoff pairs among bucket mainstream claims are rendered side by side.
- Remaining mainstream claims are shuffled and appended.
- Buckets are separated by a visual divider.

`buildPositionBriefFromClaims` wraps a plain claim array in a minimal analysis-like object with no edges and delegates to `buildPositionBrief`.

### Non-Determinism

`shuffle` uses `Math.random()`, so position brief output order is intentionally non-deterministic.

## Integration Notes

- `editorial-mapper` expects a `CorpusTree` and claimed statement IDs, not the older density/routing artifacts.
- `parseEditorialOutput` produces surfaced unclaimed synthetic IDs that `evidence-substrate` later resolves through `artifact.editorialAST.surfacedUnclaimed`.
- `evidence-substrate` depends on mixed provenance canonical statement IDs when resolving claim text, but gracefully falls back to claim text.
- `buildConciergePrompt` simply embeds the evidence substrate; it does not inspect or validate the artifact itself.
- There is no local `index.ts` barrel in `src/concierge-service`.

## Load-Bearing Invariants

- Editorial mapper arranges evidence; it should not invent final answer prose.
- Claim IDs must come from the claim inventory and appear at most once in parsed output.
- Surfaced unclaimed text is selected by statement ID and remains separate from claim assignment.
- Parser recovery should preserve at least one valid thread when possible instead of failing on every recoverable issue.
- Evidence substrate must skip unresolved items instead of throwing, because incomplete artifacts should degrade to whatever evidence is available.
