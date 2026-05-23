# shadow - file digest

This digest covers the source files in `src/shadow`. Test files and generated dump-style digest files are intentionally excluded.

## Role In The System

`shadow` mechanically extracts statement-level structure from model responses. It does not call LLMs and does not use embeddings. It converts raw model text into `ShadowStatement` records, classifies each statement by stance, attaches relationship signals, filters obvious non-claims, and projects statements back into paragraph-level summaries for downstream geometry, provenance, and corpus work.

## Data Flow

```text
Model response text
  -> split markdown tables from prose
  -> split prose into paragraph/list/sentence candidates
  -> clean candidate text for classification
  -> discard non-substantive candidates
  -> classify stance by regex evidence
  -> apply hard/soft exclusion rules
  -> detect sequence/tension/conditional signals
  -> emit ShadowStatement records with source location
  -> group statements by model + paragraph
  -> emit ShadowParagraph records
```

## statement-types.ts

Defines stance taxonomy, regex evidence, signal regexes, and stance classification helpers.

### Stances

`Stance` has seven values:

- `prescriptive`: action/recommendation language.
- `cautionary`: warning/risk/avoidance language.
- `prerequisite`: before/first/requires/enables language.
- `dependent`: after/once/downstream language.
- `assertive`: factual/default claim language.
- `uncertain`: hedged/contingent/unclear language.
- `unclassified`: reserved fallback value.

`STANCE_PRIORITY` orders stances from strongest structural priority to lowest fallback:

```text
prerequisite -> dependent -> cautionary -> prescriptive -> uncertain -> assertive -> unclassified
```

Higher priority wins when competing stances have equal evidence.

### Pattern Sets

`STANCE_PATTERNS` maps each stance to regular expressions. These are inclusion signals, not final proof that a candidate should survive.

`SIGNAL_PATTERNS` detects three independent booleans:

- `sequence`: ordering/dependency terms.
- `tension`: contrast, conflict, tradeoff, or alternative terms.
- `conditional`: if/when/unless/dependent-context terms.

Signals are orthogonal to stance. A statement can be assertive and still carry a tension signal, for example.

### Functions

`getStancePriority(stance)`

- Converts priority-list position into a numeric score.
- Unknown values return `0`.

`classifyStance(text)`

- Counts regex matches for every stance.
- If no stance pattern matches, returns `assertive` at confidence `0.5`.
- Otherwise chooses the stance with the most matches, using priority as the tiebreaker.
- Computes confidence from winner count and penalizes cross-stance contamination through `winnerCount / totalMatches`.

`detectSignals(text)`

- Returns `{ sequence, tension, conditional }`.
- Each value is true if any regex in that signal family matches.

## exclusion-rules.ts

Second-pass filtering after stance classification.

Exports:

- `ExclusionResult`
- `ExclusionRule`
- `EXCLUSION_RULES`
- `isExcluded(text, stance, opts?)`

### Rule Model

Each rule has:

- `id`
- `appliesTo`
- `pattern`
- `reason`
- `severity`: `hard` or `soft`

Hard rules reject a candidate outright. Soft rules multiply confidence by `0.7`; multiple soft matches compound.

### Rule Families

Universal rules reject questions, very short strings, meta-framing, note-style meta-commentary, and quoted material.

Stance-specific rules catch false positives such as:

- Epistemic or counterfactual `should` in prescriptive candidates.
- Hypothetical/generic warnings in cautionary candidates.
- Temporal narration mistaken for prerequisites/dependents.
- Narrative evaluations or metaphors mistaken for assertive claims.
- Rhetorical/polite uncertainty language.

Special case: list items that end in `?` are demoted from hard question rejection to a soft confidence penalty. This preserves rhetorical list headings that may still carry useful structure.

## shadow-extractor.ts

Main extraction pipeline.

Exports:

- `TableCellMeta`
- `ShadowStatement`
- `ShadowStatementLocation`
- `ShadowExtractionResult`
- `extractShadowStatements(responses)`

### Text Cleaning

`cleanTextForProcessing(raw)` is internal and only prepares text for classification/filtering. It strips header prefixes, blockquote prefixes, table pipes, and inline markdown. The original extracted text is preserved in `ShadowStatement.text`.

`splitIntoSentences(paragraph)` protects common abbreviations and decimals before splitting on ASCII sentence punctuation, CJK sentence punctuation, and newlines.

`countWords(text)` is CJK-aware. CJK, Hangul, Katakana, and Hiragana characters count as individual words, while the remainder is split by whitespace.

`isSubstantive(cleanText, rawText?)` requires at least three CJK-aware words and rejects structural leftovers, short markdown-only headings, isolated bullets/numbers, table remnants, and common meta-commentary.

### Tables, Lists, And Prose

`splitTablesAndProse(content)` separates markdown tables from prose. Valid table rows become `TableCell` entries formatted from row header, column header, and value. Each cell becomes its own assertive statement with confidence `1.0`.

`splitContentBlocks(content)` groups contiguous markdown list items separately from prose. List items skip sentence splitting and are evaluated as direct candidates. Prose blocks are sentence-split.

### Main Extraction

`extractShadowStatements(responses)` takes `{ modelIndex, content }[]`.

For each response:

- Tables are extracted inline before prose processing.
- Prose is split by blank-line paragraph blocks.
- List candidates and sentence candidates are cleaned, checked for substance, classified, filtered, signaled, and emitted.
- IDs are assigned sequentially as `s_0`, `s_1`, etc.

`ShadowStatement` carries:

- Stable extraction id.
- Source `modelIndex`.
- Raw `text` and derived `cleanText`.
- `stance`, `confidence`, and signal booleans.
- Source `location` with paragraph and sentence index.
- `fullParagraph` context.
- Optional table metadata.
- Optional downstream geometric coordinates (`paragraphId`, `regionId`, `basinId`).

### Safety Limits And Metadata

The extractor has two circuit breakers:

- `SENTENCE_LIMIT = 10000`
- `CANDIDATE_LIMIT = 10000`

If either trips, extraction stops, `meta.truncated` is true, and `meta.truncatedAtModel` records the model index.

Metadata includes:

- `totalStatements`
- `byModel`
- `byStance`
- `bySignal`
- `processingTimeMs`
- `candidatesProcessed`
- `candidatesExcluded`
- `sentencesProcessed`
- truncation diagnostics

`candidatesExcluded` counts hard exclusions. Soft exclusions remain in output with reduced confidence.

## shadow-paragraph-projector.ts

Groups extracted statements back into paragraph records.

Exports:

- `ShadowParagraph`
- `ParagraphProjectionResult`
- `projectParagraphs(statements)`

### Grouping And Ordering

Statements are grouped by:

```text
modelIndex:paragraphIndex
```

Paragraph groups are emitted in ascending model index, then paragraph index. Statements inside a paragraph are sorted by sentence index, encounter order, then statement id.

Paragraph IDs are assigned sequentially as `p_0`, `p_1`, etc.

### Dominant Stance

The projector sums confidence by stance within each paragraph.

It marks a paragraph as contested when it contains one of these stance pairs:

- `prescriptive` + `cautionary`
- `assertive` + `uncertain`
- `prerequisite` + `dependent`
- `cautionary` + `uncertain`
- `prescriptive` + `uncertain`

If contested, the dominant stance is the highest-priority stance present. If not contested, the stance with highest summed confidence wins, with priority and lexical order as tie-breakers.

`stanceHints` lists stances present in global priority order.

### Paragraph Surface

Each `ShadowParagraph` includes:

- Source model/paragraph indexes.
- Constituent `statementIds`.
- Dominant stance, stance hints, contestation flag, and max statement confidence.
- Aggregated signal booleans.
- A display-safe `statements` array where each statement text is clipped to 320 characters and signal names are rendered as `SEQ`, `TENS`, and `COND`.
- `_fullParagraph` from the first statement in the group.

Projection metadata records total paragraphs, counts by model, contested paragraph count, and processing time.

## index.ts

Public barrel for the shadow module.

Exports:

- Types from `statement-types`, `exclusion-rules`, `shadow-extractor`, and `shadow-paragraph-projector`.
- Constants: `STANCE_PRIORITY`, `STANCE_PATTERNS`, `SIGNAL_PATTERNS`, `EXCLUSION_RULES`.
- Functions: `getStancePriority`, `classifyStance`, `detectSignals`, `isExcluded`, `extractShadowStatements`, `projectParagraphs`.

There are no legacy alias exports in the current barrel.

## Integration Notes

- `clustering/embeddings.ts` consumes `ShadowParagraph` and `ShadowStatement` to build paragraph and statement embedding text.
- Geometry can populate `ShadowStatement.geometricCoordinates` later.
- Provenance and corpus utilities depend on stable statement IDs, model indexes, paragraph indexes, and paragraph projection IDs.
- The extractor is deliberately deterministic and local; changes to regexes or exclusions can affect downstream claim geometry and semantic mapping.

## Load-Bearing Invariants

- Preserve raw extracted text in `ShadowStatement.text`; use `cleanText` only for classification/filtering.
- Keep statement IDs stable within one extraction run by assigning monotonically in encounter order.
- Keep table cells as assertive one-cell statements with table metadata.
- Do not let soft exclusions remove statements; they only reduce confidence.
- Keep paragraph grouping keyed to source model and paragraph index, not generated paragraph id.
