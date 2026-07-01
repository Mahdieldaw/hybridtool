// ═══════════════════════════════════════════════════════════════════════════
// TEXT PREPARATION — SINGLE SOURCE OF TRUTH FOR EMBEDDING POLICY
// ═══════════════════════════════════════════════════════════════════════════

// ─── Embedding policy constants ───────────────────────────────────────────────

/**
 * Bumped whenever cleanTextForProcessing or prepareForEmbedding semantics change.
 * Any change here must also bump TEXT_PREP_VERSION in the same PR.
 */
export const TEXT_PREP_VERSION = 1;

/**
 * Embedding cache schema/version for persisted vector payloads.
 * Bumped when the binary embedding payload interpretation changes.
 */
export const EMBEDDING_VERSION = 2;

/**
 * BGE 512-token safe budget for query text (chars).
 * BGE tokenizes roughly 3–4 chars/token; 1200 chars ≈ 300–400 tokens, well within 512.
 */
export const EMBEDDING_BUDGET_QUERY = 1200;

/**
 * Statement embedding budget (chars).
 * Single sentences are rarely >500 chars; 800 provides headroom for long list items.
 */
export const EMBEDDING_BUDGET_STATEMENT = 800;

/**
 * Paragraph embedding budget (chars).
 * Paragraphs are joined statements; 1200 chars ≈ 300–400 tokens, within BGE 512-token limit.
 */
export const EMBEDDING_BUDGET_PARAGRAPH = 1200;

/**
 * Claim embedding budget (chars).
 * Claims are label + text; 1200 chars matches the query budget for consistent comparison.
 */
export const EMBEDDING_BUDGET_CLAIM = 1200;

/**
 * Explicit allowlist of model IDs that require the BGE search prefix on query embeddings.
 * Only these model IDs produce retrieval-optimized query vectors with the prefix.
 * Do NOT add IDs here for non-BGE models.
 */
export const BGE_PREFIX_MODEL_IDS: string[] = [
  'bge-base-en-v1.5',
];

// ─── BGE search prefix ────────────────────────────────────────────────────────

const BGE_QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';

// ─── Structural truncation ────────────────────────────────────────────────────

const STRUCTURAL_LINE_RE =
  /^\s*(?:[-*•]\s+|\d+[.)]\s+|#{1,6}\s+|(?:you must|ensure that|do not|always|never|important|note|warning|requirement)[:\s])/i;

interface TextRange {
  start: number;
  end: number;
}

export function structuredTruncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;

  const lines = text.split('\n');
  const structuralRanges: TextRange[] = [];
  let offset = 0;

  for (const line of lines) {
    if (STRUCTURAL_LINE_RE.test(line)) {
      structuralRanges.push({ start: offset, end: offset + line.length });
    }
    offset += line.length + 1;
  }

  const structuralBudget = Math.floor(maxChars * 0.6);
  let structuralChars = 0;
  const keptStructural: TextRange[] = [];
  for (const range of structuralRanges) {
    const len = range.end - range.start;
    const joinCost = keptStructural.length > 0 ? 1 : 0;
    if (structuralChars + joinCost + len > structuralBudget) break;
    keptStructural.push(range);
    structuralChars += joinCost + len;
  }

  const newlineBudget = keptStructural.length + 1;
  const remaining = Math.max(0, maxChars - structuralChars - newlineBudget);
  const headBudget = Math.floor(remaining * 0.5);
  const tailBudget = remaining - headBudget;

  const headRange: TextRange = { start: 0, end: Math.min(headBudget, text.length) };
  const tailRange: TextRange = {
    start: Math.max(0, text.length - tailBudget),
    end: text.length,
  };

  const allRanges = [...keptStructural, headRange, tailRange].sort((a, b) => a.start - b.start);

  const merged: TextRange[] = [];
  for (const range of allRanges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ start: range.start, end: range.end });
    }
  }

  const assembled = merged.map((range) => text.slice(range.start, range.end)).join('\n');
  return assembled.length > maxChars ? assembled.slice(0, maxChars) : assembled;
}

// ─── Inline markdown stripping ────────────────────────────────────────────────

export function stripInlineMarkdown(text: string, collapseWhitespace = true): string {
  let out = text;

  out = out.replace(/`{1,3}([^`]+?)`{1,3}/g, '$1');

  for (let i = 0; i < 3; i++) {
    const prev = out;
    out = out.replace(/(\*\*|__)([^\n]+?)\1/g, '$2');
    out = out.replace(
      /(\*|_)([^\n]+?)\1/g,
      (match, marker: string, inner: string, offset: number, full: string) => {
        const before = offset > 0 ? full[offset - 1] : '';
        const afterIndex = offset + match.length;
        const after = afterIndex < full.length ? full[afterIndex] : '';
        const beforeOk = before === '' || /[\s([{"'.,;:!?]/.test(before);
        const afterOk = after === '' || /[\s)\]}'".,;:!?]/.test(after);
        if (!beforeOk || !afterOk) return match;
        if (inner.trim().length === 0) return match;
        if (marker === '_' && /[A-Za-z0-9]$/.test(before) && /^[A-Za-z0-9]/.test(after)) {
          return match;
        }
        return inner;
      }
    );
    if (out === prev) break;
  }

  return collapseWhitespace ? out.replace(/\s{2,}/g, ' ').trim() : out.trim();
}

// ─── Full markdown clean for embedding ───────────────────────────────────────

/**
 * Strip markdown and HTML formatting for embedding text preparation.
 * Operates on the full document-level transforms before inline stripping.
 *
 * This is the canonical text cleaner for all embedding kinds.
 * Re-exported from shadow-extractor.ts for local use in extraction.
 */
export function cleanTextForProcessing(raw: string): string {
  let out = raw;
  // Strip image syntax first (before links, since image is link-like)
  out = out.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  // Strip inline links, keep visible text
  out = out.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  // Strip reference-style links, keep visible text
  out = out.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1');
  // Strip reference link definitions on their own lines
  out = out.replace(/^\s*\[[^\]]+\]:\s+\S+.*$/gm, '');
  // Strip footnote markers
  out = out.replace(/\[\^[^\]]+\]/g, '');
  // Strip strikethrough, keep content
  out = out.replace(/~~([^~]+)~~/g, '$1');
  // Strip HTML tags, keep inner text
  out = out.replace(/<[^>]+>/g, ' ');
  // Decode common HTML entities
  out = out
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  // Strip code fence marker lines (preserve content inside fences)
  out = out.replace(/^```+\w*$/gm, '');
  out = out.replace(/^~~~+\w*$/gm, '');
  // Strip header prefixes
  out = out.replace(/^#{1,6}\s+/gm, '');
  // Strip blockquote prefixes
  out = out.replace(/^>\s?/gm, '');
  // Strip table pipes → space
  out = out.replace(/\|/g, ' ');
  // Strip horizontal rules and table separator residue (3+ of -, =, _, or :)
  out = out.replace(/^[\s]*[-=_:\s*]{3,}[\s]*$/gm, '');
  // Strip bold/italic/backticks
  out = stripInlineMarkdown(out, false);
  return out.trim();
}

// ─── Embedding text funnel ────────────────────────────────────────────────────

/**
 * Canonical funnel for all embedding text preparation.
 *
 * All embedding kinds:
 *   1. Run cleanTextForProcessing
 *   2. Apply kind-specific budget via structuredTruncate
 *   3. Apply BGE prefix ONLY when kind === 'query' AND modelId is in BGE_PREFIX_MODEL_IDS
 *
 * No other file may call structuredTruncate or stripInlineMarkdown on embedding-bound text.
 * No prefix is applied for statement, paragraph, or claim kinds regardless of modelId.
 *
 * Output is bytewise-identical for identical inputs.
 */
export function prepareForEmbedding(
  kind: 'statement' | 'paragraph' | 'query' | 'claim',
  text: string,
  modelId: string
): string {
  const cleaned = cleanTextForProcessing(text);

  let budget: number;
  switch (kind) {
    case 'statement':
      budget = EMBEDDING_BUDGET_STATEMENT;
      break;
    case 'paragraph':
      budget = EMBEDDING_BUDGET_PARAGRAPH;
      break;
    case 'query':
      budget = EMBEDDING_BUDGET_QUERY;
      break;
    case 'claim':
      budget = EMBEDDING_BUDGET_CLAIM;
      break;
    default: {
      // TypeScript exhaustiveness — unreachable at runtime
      const _exhaustive: never = kind;
      throw new Error(`prepareForEmbedding: unknown kind ${String(_exhaustive)}`);
    }
  }

  const truncated = structuredTruncate(cleaned, budget);

  if (kind === 'query' && BGE_PREFIX_MODEL_IDS.includes(modelId)) {
    return BGE_QUERY_PREFIX + truncated;
  }

  return truncated;
}
