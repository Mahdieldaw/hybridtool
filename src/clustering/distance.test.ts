import { cosineSimilarity } from './distance';

describe('cosineSimilarity', () => {
  test('throws on mismatched dimensions', () => {
    expect(() => cosineSimilarity(new Float32Array(384), new Float32Array(768))).toThrow();
  });

  test('does not throw and returns correct value for equal-length vectors', () => {
    const result = cosineSimilarity(new Float32Array([0.6, 0.8]), new Float32Array([0.6, 0.8]));
    expect(result).toBeCloseTo(1);
  });

  test('returns dot product for normalized equal-length vectors', () => {
    const a = new Float32Array([1, 0]);
    const b = new Float32Array([0, 1]);
    expect(cosineSimilarity(a, b)).toBeCloseTo(0);
  });
});
