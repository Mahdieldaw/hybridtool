import { EMBEDDING_VERSION, TEXT_PREP_VERSION } from './text-prep';

export interface RequiredEmbeddingMeta {
  embeddingModelId: string;
  dimensions: number;
  textPrepVersion: number;
  sourceHash: string;
  embeddingVersion: number;
}

export interface EmbeddingMetaExpectation {
  embeddingModelId: string;
  dimensions: number;
  sourceHash: string;
  textPrepVersion?: number;
  embeddingVersion?: number;
}

export interface EmbeddingMetaValidation {
  ok: boolean;
  reasons: string[];
}

export function computeEmbeddingSourceHash(inputs: readonly string[]): string {
  let h = 5381;
  for (const input of inputs) {
    const s = String(input ?? '');
    for (let i = 0; i < s.length; i++) {
      h = ((h << 5) + h) ^ s.charCodeAt(i);
    }
    h = ((h << 5) + h) ^ 0x1e;
  }
  return (h >>> 0).toString(16);
}

export function buildEmbeddingMeta(
  expectation: EmbeddingMetaExpectation
): RequiredEmbeddingMeta {
  return {
    embeddingModelId: expectation.embeddingModelId,
    dimensions: expectation.dimensions,
    textPrepVersion: expectation.textPrepVersion ?? TEXT_PREP_VERSION,
    sourceHash: expectation.sourceHash,
    embeddingVersion: expectation.embeddingVersion ?? EMBEDDING_VERSION,
  };
}

export function validateEmbeddingMeta(
  actual: unknown,
  expectation: EmbeddingMetaExpectation
): EmbeddingMetaValidation {
  const expected = buildEmbeddingMeta(expectation);
  const reasons: string[] = [];

  if (!actual || typeof actual !== 'object') {
    return { ok: false, reasons: ['missing meta'] };
  }

  const meta = actual as Partial<RequiredEmbeddingMeta>;
  for (const field of [
    'embeddingModelId',
    'dimensions',
    'textPrepVersion',
    'sourceHash',
    'embeddingVersion',
  ] as const) {
    if (meta[field] === undefined || meta[field] === null || meta[field] === '') {
      reasons.push(`missing ${field}`);
    } else if (meta[field] !== expected[field]) {
      reasons.push(`${field} ${String(meta[field])} != ${String(expected[field])}`);
    }
  }

  return { ok: reasons.length === 0, reasons };
}

export function assertEmbeddingMeta(
  actual: unknown,
  expectation: EmbeddingMetaExpectation,
  label: string
): RequiredEmbeddingMeta {
  const validation = validateEmbeddingMeta(actual, expectation);
  if (!validation.ok) {
    throw new Error(`${label} embedding metadata mismatch: ${validation.reasons.join('; ')}`);
  }
  return buildEmbeddingMeta(expectation);
}
