# clustering - file digest

This digest covers the source files in `src/clustering`. Test files and generated dump-style digest files are intentionally excluded.

## Role In The System

`clustering` is the service-worker side of semantic embedding and similarity work. It requests embeddings from the Chrome offscreen document, decodes normalized vectors, exposes cosine similarity helpers, and provides a small pure corpus-search utility over paragraph embeddings.

The module is not an HTTP service. It runs inside the Chrome extension service worker and communicates with the offscreen embedding worker through `chrome.runtime.sendMessage`.

## Data Flow

```text
Shadow statements / paragraphs / free text
  -> ensure Chrome offscreen document exists
  -> send GENERATE_EMBEDDINGS message to offscreen worker
  -> receive binary IndexedDB key or JSON embedding arrays
  -> decode rows, validate dimensions/counts
  -> L2-normalize each returned vector
  -> return maps keyed by paragraph id, statement id, or input index
  -> cosineSimilarity/searchCorpus consume normalized vectors downstream
```

## config.ts

Thin compatibility wrapper around shared embedding configuration.

Exports from `shared/embedding-models`:

- `EmbeddingConfig`
- `EmbeddingModelEntry`
- `DEFAULT_CONFIG`
- `EMBEDDING_MODELS`
- `getConfigForModel`

This means model IDs, embedding dimensions, and available embedding-model metadata are owned in `shared/`, not locally in `src/clustering`.

## distance.ts

Similarity utilities for already-normalized vectors.

Exports:

- `cosineSimilarity(a, b)`
- `getCosineSimilarityDimensionMismatchCount()`
- `resetCosineSimilarityDimensionMismatchCount()`

`cosineSimilarity` computes a dot product over the shorter vector length. If the vector lengths differ, it increments a module-level mismatch counter and logs a warning with both lengths and the cumulative count. The function does not throw on mismatches.

Operational invariant: callers should pass L2-normalized vectors if they want true cosine similarity. The function itself only computes the dot product.

## corpus-search.ts

Pure ranking helper for query-to-paragraph search.

Export:

- `searchCorpus(queryEmbedding, paragraphEmbeddings, paragraphMeta, maxResults = 50)`

Inputs:

- A query embedding.
- A `Map<string, Float32Array>` of paragraph embeddings.
- Paragraph metadata containing `id`, `modelIndex`, and `paragraphIndex`.

Behavior:

- Skips paragraph metadata entries with no matching embedding.
- Computes raw cosine similarity through `cosineSimilarity`.
- Adds display-safe `normalizedSim = clamp((similarity + 1) / 2, 0, 1)`.
- Sorts descending by raw similarity.
- Returns at most `maxResults`.

Note: this file is a library file but is not currently re-exported from `src/clustering/index.ts`.

## embeddings.ts

Main embedding client for the service worker.

Imports:

- `ShadowParagraph` and `ShadowStatement` for paragraph/statement embedding entry points.
- `EmbeddingConfig` and `DEFAULT_CONFIG` from `config.ts`.
- `stripInlineMarkdown` from `shared/text-prep`.
- `logInfraError` for cleanup close failures.

Re-exports:

- `stripInlineMarkdown`
- `structuredTruncate`

### Types

- `EmbeddingResult`: paragraph embedding map, dimensions, and worker-reported elapsed time.
- `StatementEmbeddingResult`: statement embedding map, dimensions, statement count, and local elapsed time.
- `TextEmbeddingResult`: free-text embedding map keyed by input index string.

### Offscreen Setup

`ensureOffscreen()` is internal. It verifies that `chrome.offscreen` is available, checks existing offscreen contexts, and creates `offscreen.html` with `chrome.offscreen.Reason.WORKERS` if needed.

All public embedding/status calls run this check first.

### Decoding And Storage

The offscreen worker can return either:

- `embeddingsKey`: a key into IndexedDB database `htos-embeddings`, object store `buffers`.
- `embeddings`: JSON-serializable `number[][]` fallback.

Internal helpers:

- `openEmbeddingsDb()` opens/creates `htos-embeddings` version 1 and times out after 8 seconds.
- `getEmbeddingsBuffer(key)` reads a stored ArrayBuffer from `buffers`.
- `cleanupPendingEmbeddingsBuffers()` deletes every pending binary buffer key recorded during decoding.
- `decodeEmbeddingsResultAsync(result, ids, expectedDims, label)` validates response dimensions, validates binary count when provided, guards malformed buffer length, copies each row to `expectedDims`, and normalizes every row.

`pendingEmbeddingsKeys` is a module-level set. Binary keys are added when decoded and cleared after successful cleanup.

### Normalization

`normalizeEmbedding(vec)` is internal and mutates the vector in place. Zero vectors are left unchanged.

### Public Embedding Functions

`generateEmbeddings(paragraphs, shadowStatements, config = DEFAULT_CONFIG)`

- Builds paragraph texts by joining the original `ShadowStatement.text` for each paragraph's `statementIds`.
- Does not use `_fullParagraph`; this keeps embedding text tied to the unclipped statement source.
- Sends `GENERATE_EMBEDDINGS` with `binary: true`.
- Sets `yieldBetweenBatches` when there are more than 64 texts.
- Returns a `Map<paragraphId, Float32Array>`.

`generateStatementEmbeddings(statements, config = DEFAULT_CONFIG)`

- Embeds individual statements.
- Strips inline markdown from `statement.text` before sending to the offscreen worker.
- Returns a `Map<statementId, Float32Array>`.
- Measures elapsed time locally with `performance.now()`.

`generateTextEmbeddings(texts, config = DEFAULT_CONFIG)`

- Embeds arbitrary text strings.
- Uses stringified input indexes (`"0"`, `"1"`, ...) as result keys.
- Returns only the embedding map.

`getEmbeddingStatus()`

- Sends `EMBEDDING_STATUS` to the offscreen worker.
- Returns `{ ready, backend, modelId }`, where backend is `webgpu`, `wasm`, or `null`.

### Failure Behavior

Embedding calls reject when:

- Chrome reports `runtime.lastError`.
- The offscreen worker returns `success: false`.
- Returned dimensions are lower than requested.
- Binary count, buffer length, or JSON rows do not match the requested IDs.
- IndexedDB open/get operations fail or time out.

## index.ts

Public barrel for most of the clustering module.

Exports:

- Config: `EmbeddingConfig`, `EmbeddingModelEntry`, `DEFAULT_CONFIG`, `EMBEDDING_MODELS`, `getConfigForModel`
- Similarity: `cosineSimilarity`, mismatch count getter/resetter
- Embeddings: `generateEmbeddings`, `generateStatementEmbeddings`, `generateTextEmbeddings`
- Status/cleanup: `getEmbeddingStatus`, `cleanupPendingEmbeddingsBuffers`
- Text prep passthroughs: `stripInlineMarkdown`, `structuredTruncate`

`searchCorpus` is not part of this barrel at the time of this digest.

## Integration Notes

- Upstream content comes from `shadow` paragraph and statement outputs.
- Embedding model config lives in `shared/embedding-models`, which is imported by both service worker and UI-adjacent code.
- The actual model execution happens in `src/offscreen/offscreen-entry.js`, outside the service worker context.
- Downstream geometry and corpus-search consumers expect normalized vectors.
- Binary embedding buffers are an implementation detail that must be cleaned up after decoding to avoid IndexedDB buildup.

## Load-Bearing Invariants

- Keep paragraph embedding IDs aligned with `paragraphs.map((p) => p.id)`.
- Keep statement embedding IDs aligned with `statements.map((s) => s.id)`.
- Do not silently accept lower-dimensional vectors.
- Normalize every decoded row regardless of whether it arrived through binary storage or JSON.
- Treat dimension mismatch warnings in `cosineSimilarity` as a signal that an upstream embedding/config boundary may have drifted.
