import type { NodeLocalStats } from './types';
import type { ShadowParagraph } from '../shadow/shadow-paragraph-projector';
import type { ShadowStatement } from '../shadow/shadow-extractor';
import { computeQueryRelevance } from './annotate';
import { cosineSimilarity } from '../clustering/distance';

function makeStatement(id: string, modelIndex: number): ShadowStatement {
  return {
    id,
    modelIndex,
    text: `Statement ${id}`,
    cleanText: `Statement ${id}`,
    stance: 'assertive',
    confidence: 1,
    signals: { sequence: false, tension: false, conditional: false },
    location: { paragraphIndex: 0, sentenceIndex: 0 },
    fullParagraph: `Paragraph for ${id}`,
  };
}

function makeParagraph(
  id: string,
  modelIndex: number,
  paragraphIndex: number,
  statementIds: string[]
): ShadowParagraph {
  return {
    id,
    modelIndex,
    paragraphIndex,
    statementIds,
    dominantStance: 'assertive',
    stanceHints: ['assertive'],
    contested: false,
    confidence: 1,
    signals: { sequence: false, tension: false, conditional: false },
    statements: statementIds.map((sid) => ({
      id: sid,
      text: `Statement ${sid}`,
      stance: 'assertive',
      signals: [],
    })),
    _fullParagraph: `Full ${id}`,
  };
}

describe('computeQueryRelevance', () => {
  const nodes: NodeLocalStats[] = [
    {
      paragraphId: 'p0',
      modelIndex: 0,
      dominantStance: 'assertive',
      contested: false,
      statementIds: ['s0'],
      recognitionMass: 0,
      mutualNeighborhoodPatch: ['p0', 'p1'],
      mutualRankDegree: 4,
    },
    {
      paragraphId: 'p1',
      modelIndex: 1,
      dominantStance: 'assertive',
      contested: false,
      statementIds: ['s1'],
      recognitionMass: 0,
      mutualNeighborhoodPatch: ['p1', 'p0'],
      mutualRankDegree: 4,
    },
    {
      paragraphId: 'p2',
      modelIndex: 0,
      dominantStance: 'assertive',
      contested: false,
      statementIds: ['s2'],
      recognitionMass: 1,
      mutualNeighborhoodPatch: [],
      mutualRankDegree: 0,
    },
  ];

  const statements: ShadowStatement[] = nodes.map((n, i) => makeStatement(`s${i}`, n.modelIndex));
  const paragraphs: ShadowParagraph[] = nodes.map((n, i) =>
    makeParagraph(n.paragraphId, n.modelIndex, i, [`s${i}`])
  );

  const queryEmbedding = new Float32Array([1, 0]);
  const statementEmbeddings = new Map<string, Float32Array>([
    ['s0', new Float32Array([1, 0])],
    ['s1', new Float32Array([1, 0])],
    ['s2', new Float32Array([0, 1])],
  ]);
  const paragraphEmbeddings = new Map<string, Float32Array>([
    ['p0', new Float32Array([1, 0])],
    ['p1', new Float32Array([1, 0])],
    ['p2', new Float32Array([0, 1])],
  ]);

  test('statementQuerySimilarity equals cosineSimilarity(queryEmbedding, statementEmbedding)', () => {
    const result = computeQueryRelevance({
      queryEmbedding,
      statements,
      statementEmbeddings,
      paragraphEmbeddings: null,
      paragraphs,
    });

    const s0 = result.statementScores.get('s0');
    const s2 = result.statementScores.get('s2');

    expect(s0).toBeDefined();
    expect(s2).toBeDefined();

    expect(s0!.statementQuerySimilarity).toBeCloseTo(
      cosineSimilarity(queryEmbedding, statementEmbeddings.get('s0')!),
      6
    );
    expect(s2!.statementQuerySimilarity).toBeCloseTo(
      cosineSimilarity(queryEmbedding, statementEmbeddings.get('s2')!),
      6
    );

    // s0 aligned with query
    expect(s0!.statementQuerySimilarity).toBeGreaterThan(0.9);
    // s2 orthogonal
    expect(s2!.statementQuerySimilarity).toBeCloseTo(0.0, 1);
  });

  test('paragraphQuerySimilarity equals cosineSimilarity(queryEmbedding, paragraphEmbedding) when present', () => {
    const result = computeQueryRelevance({
      queryEmbedding,
      statements,
      statementEmbeddings,
      paragraphEmbeddings,
      paragraphs,
    });

    const s0 = result.statementScores.get('s0');
    const s2 = result.statementScores.get('s2');

    expect(s0!.paragraphQuerySimilarity).toBeCloseTo(
      cosineSimilarity(queryEmbedding, paragraphEmbeddings.get('p0')!),
      6
    );
    expect(s2!.paragraphQuerySimilarity).toBeCloseTo(
      cosineSimilarity(queryEmbedding, paragraphEmbeddings.get('p2')!),
      6
    );
  });

  test('paragraphQuerySimilarity is null when paragraph embedding absent', () => {
    const result = computeQueryRelevance({
      queryEmbedding,
      statements,
      statementEmbeddings,
      paragraphEmbeddings: null,
      paragraphs,
    });

    for (const [, score] of result.statementScores) {
      expect(score.paragraphQuerySimilarity).toBeNull();
    }
  });

  test('no code path assigns a paragraph cosine to statementQuerySimilarity', () => {
    // Use paragraph embeddings that differ from statement embeddings
    const altParaEmb = new Map<string, Float32Array>([
      ['p0', new Float32Array([0, 1])], // orthogonal to query [1,0]
      ['p1', new Float32Array([0, 1])],
      ['p2', new Float32Array([1, 0])],
    ]);

    const result = computeQueryRelevance({
      queryEmbedding,
      statements,
      statementEmbeddings,
      paragraphEmbeddings: altParaEmb,
      paragraphs,
    });

    const s0 = result.statementScores.get('s0');
    // Statement embedding [1,0] · query [1,0] = 1, not 0 (para emb [0,1] · [1,0] = 0)
    expect(s0!.statementQuerySimilarity).toBeGreaterThan(0.9);
    // paragraphQuerySimilarity should reflect the paragraph embedding, not statement
    expect(s0!.paragraphQuerySimilarity).toBeCloseTo(0, 1);
  });

  test('throws with missing IDs when statement embedding is absent', () => {
    const partialEmbeddings = new Map<string, Float32Array>([
      ['s0', new Float32Array([1, 0])],
      // s1 and s2 missing
    ]);

    expect(() =>
      computeQueryRelevance({
        queryEmbedding,
        statements,
        statementEmbeddings: partialEmbeddings,
        paragraphEmbeddings: null,
        paragraphs,
      })
    ).toThrow(/s1/);
  });

  test('throws for each statement when statementEmbeddings is null (no embedding provided)', () => {
    // When no statementEmbeddings map provided, each statement without emb throws at access
    expect(() =>
      computeQueryRelevance({
        queryEmbedding,
        statements,
        statementEmbeddings: null,
        paragraphEmbeddings: null,
        paragraphs,
      })
    ).toThrow();
  });
});
