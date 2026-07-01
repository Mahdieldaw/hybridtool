const { __test__ } = require('./embedding-worker.js');

describe('embedding worker output strictness', () => {
  afterEach(() => {
    __test__.__clearModels();
  });

  test('throws on model output dimension differing from requested config dimension', async () => {
    __test__.__setModel('fixture-model', async () => ({
      dims: [1, 384],
      data: new Float32Array(384),
    }));

    await expect(
      __test__.generateEmbeddings(['hello'], 768, 'fixture-model')
    ).rejects.toThrow(/model produced 384 dims, config requested 768 dims/);
  });

  test('throws when typed-output view length is oversized', async () => {
    __test__.__setModel('fixture-model', async () => ({
      dims: [1, 2],
      data: new Float32Array([1, 0, 99]),
    }));

    await expect(
      __test__.generateEmbeddings(['hello'], 2, 'fixture-model')
    ).rejects.toThrow(/model produced 3 floats, expected 2 floats/);
  });

  test('throws when array fallback length is undersized', async () => {
    __test__.__setModel('fixture-model', async () => ({
      dims: [1, 2],
      tolist: () => [[1]],
    }));

    await expect(
      __test__.generateEmbeddings(['hello'], 2, 'fixture-model')
    ).rejects.toThrow(/model produced 1 floats for row 0, expected 2 dims/);
  });
});
