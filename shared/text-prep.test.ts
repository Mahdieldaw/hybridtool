import {
  cleanTextForProcessing,
  prepareForEmbedding,
  stripInlineMarkdown,
  structuredTruncate,
} from './text-prep';

describe('shared text prep', () => {
  test('strips inline markdown without treating snake_case as emphasis', () => {
    expect(stripInlineMarkdown('Use **bold** text, `code`, and snake_case ids.')).toBe(
      'Use bold text, code, and snake_case ids.'
    );
  });

  test('structured truncation keeps structural lines within the character budget', () => {
    const input = [
      'Opening context that should be kept at the head.',
      '- keep this requirement because it is structural',
      'Middle detail '.repeat(20),
      'Closing instruction that should survive at the tail.',
    ].join('\n');

    const output = structuredTruncate(input, 140);

    expect(output.length).toBeLessThanOrEqual(140);
    expect(output).toContain('- keep this requirement');
    expect(output).toContain('Opening context');
    expect(output).toContain('tail.');
  });

  test('cleanTextForProcessing strips table separator rows exactly', () => {
    expect(cleanTextForProcessing('| --- | --- |')).toBe('');
  });

  test('prepareForEmbedding applies BGE query prefix only for allowlisted query embeddings', () => {
    const text = 'Find relevant passages';
    expect(prepareForEmbedding('query', text, 'bge-base-en-v1.5')).toBe(
      'Represent this sentence for searching relevant passages: Find relevant passages'
    );
    expect(prepareForEmbedding('query', text, 'minilm-anything')).toBe(text);
    expect(prepareForEmbedding('statement', text, 'bge-base-en-v1.5')).toBe(text);
  });

  test('query preparation is byte-identical for geometry, regenerate, and corpus-search callers', () => {
    const query = 'Find **this** [passage](https://example.com)';
    const modelId = 'bge-base-en-v1.5';
    const geometryRunnerPrepared = prepareForEmbedding('query', query, modelId);
    const regeneratePrepared = prepareForEmbedding('query', String(query), modelId);
    const corpusSearchPrepared = prepareForEmbedding('query', query.trim(), modelId);

    expect(geometryRunnerPrepared).toBe(regeneratePrepared);
    expect(regeneratePrepared).toBe(corpusSearchPrepared);
  });
});
