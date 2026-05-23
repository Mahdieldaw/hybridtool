// ═══════════════════════════════════════════════════════════════════════════
// SIMILARITY UTILITIES
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Cosine similarity between two normalized vectors.
 * Assumes vectors are already L2 normalized.
 * Throws if dimensions do not match — dimension mismatch is always a bug.
 */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) {
    throw new Error(
      `cosineSimilarity: dimension mismatch — left has ${a.length} dims, right has ${b.length} dims`
    );
  }

  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

/**
 * Cosine similarity for non-normalized vectors (computes norms explicitly).
 * Returns 0 when either vector is the zero vector.
 * Used by gap-regionalization which operates on unnormalized embeddings.
 * Throws if dimensions do not match.
 */
export function cosineSimilarityRaw(
  a: Float32Array | number[],
  b: Float32Array | number[]
): number {
  if (a.length !== b.length) {
    throw new Error(
      `cosineSimilarityRaw: dimension mismatch — left has ${a.length} dims, right has ${b.length} dims`
    );
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return normA === 0 || normB === 0 ? 0 : dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
