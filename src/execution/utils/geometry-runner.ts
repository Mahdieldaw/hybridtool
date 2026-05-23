// @ts-nocheck
import {
  DEFAULT_CONFIG,
  generateEmbeddings,
  generateTextEmbeddings,
  generateStatementEmbeddings,
  getEmbeddingStatus,
} from '../../clustering/index.js';
import { prepareForEmbedding, TEXT_PREP_VERSION } from '../../../shared/text-prep.js';
import type { EmbeddingConfig, EmbeddingResult, StatementEmbeddingResult } from '../../clustering/embeddings.js';
import { getErrorMessage } from '../../errors/handler.js';
import {
  buildGeometricSubstrate,
  isDegenerate,
  buildPreSemanticInterpretation,
  computeQueryRelevance,
} from '../../geometry/index.js';
import type { GeometricSubstrate, DegenerateSubstrate, SubstrateInterpretation } from '../../geometry/types.js';
import type { QueryRelevanceResult } from '../../geometry/annotate.js';
import { packEmbeddingMap } from '../../persistence/embedding-codec.js';
import type { ShadowParagraph } from '../../shadow/shadow-paragraph-projector.js';
import type { ShadowStatement } from '../../shadow/shadow-extractor.js';
import { logInfraError } from '../../errors';

// ─── Local shape types inferred from usage ───────────────────────────────────

interface ParagraphResult {
  paragraphs: ShadowParagraph[];
}

interface ShadowResult {
  statements: ShadowStatement[];
}

interface IndexedSourceData {
  // Unused in current implementation — placeholder for future use
  [key: string]: unknown;
}

interface GeometryContext {
  sessionId?: string;
  canonicalAiTurnId?: string;
  userMessage?: string;
}

interface GeometryPayload {
  originalPrompt?: string;
  providerContexts?: Record<string, unknown>;
  useThinking?: boolean;
}

interface GeometryOptions {
  sessionManager?: {
    persistEmbeddings: (
      aiTurnId: string,
      data: {
        statementEmbeddings?: ArrayBuffer;
        paragraphEmbeddings?: ArrayBuffer;
        queryEmbedding?: ArrayBuffer;
        meta: {
          embeddingModelId: string;
          dimensions: number;
          hasStatements: boolean;
          hasParagraphs: boolean;
          hasQuery: boolean;
          statementCount?: number;
          statementIndex?: string[];
          paragraphCount?: number;
          paragraphIndex?: string[];
          embeddingVersion: number;
          textPrepVersion?: number;
          sourceHash?: string;
          timestamp: number;
        };
      }
    ) => Promise<void>;
  };
}

interface GeometryDiagnostics {
  embeddingBackendFailure?: boolean;
  stages: Record<string, unknown>;
}

// ─── Result shape ─────────────────────────────────────────────────────────────

interface GeometryAsyncResults {
  embeddingResult: EmbeddingResult | null;
  statementEmbeddingResult: StatementEmbeddingResult | null;
  geometryParagraphEmbeddings: Map<string, Float32Array> | null;
  queryEmbedding: Float32Array | null;
  queryRelevance: QueryRelevanceResult | null;
  substrateSummary: {
    meta: {
      embeddingSuccess: boolean;
      embeddingBackend: string;
      nodeCount: number;
      mutualRankEdgeCount: number;
      buildTimeMs: number;
    };
    nodes: {
      contestedCount: number;
    };
  } | null;
  substrateDegenerate: boolean | null;
  substrateDegenerateReason: string | null;
  preSemanticInterpretation: SubstrateInterpretation | null;
  substrate: GeometricSubstrate | DegenerateSubstrate | null;
}

/**
 * Build geometry async pipeline, processing embeddings and substrate.
 * Returns an object with all computed geometry results; mutates geometryDiagnostics.
 */
export async function buildGeometryAsync(
  paragraphResult: ParagraphResult,
  shadowResult: ShadowResult,
  _indexedSourceData: IndexedSourceData,
  payload: GeometryPayload,
  context: GeometryContext,
  options: GeometryOptions,
  geometryDiagnostics: GeometryDiagnostics,
  nowMs: () => number,
  embeddingConfig: EmbeddingConfig = DEFAULT_CONFIG
): Promise<GeometryAsyncResults> {
  const startedAtMs = nowMs();
  const results: GeometryAsyncResults = {
    embeddingResult: null,
    statementEmbeddingResult: null,
    geometryParagraphEmbeddings: null,
    queryEmbedding: null,
    queryRelevance: null,
    substrateSummary: null,
    substrateDegenerate: null,
    substrateDegenerateReason: null,
    preSemanticInterpretation: null,
    substrate: null,
  };

  try {
    if (
      !paragraphResult ||
      !Array.isArray(paragraphResult.paragraphs) ||
      paragraphResult.paragraphs.length === 0
    ) {
      geometryDiagnostics.stages.embeddingsSkipped = {
        startedAtMs,
        timeMs: 0,
        reason: 'no_paragraphs',
      };
      return results;
    }

    const ensureOffscreenReady = async () => {
      if (typeof chrome === 'undefined' || !chrome?.runtime?.getContexts || !chrome?.offscreen)
        return;
      const existingContexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
      });
      if (existingContexts.length > 0) return;
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: [chrome.offscreen.Reason.WORKERS],
        justification: 'Embedding model inference for semantic clustering',
      });
    };

    const offscreenReadyPromise = ensureOffscreenReady().catch((err) => {
      geometryDiagnostics.embeddingBackendFailure = true;
      geometryDiagnostics.stages.offscreen = { status: 'failed', error: getErrorMessage(err) };
    });

    let embeddingBackend: 'none' | 'webgpu' | 'wasm' = 'none';
    try {
      const status = await getEmbeddingStatus();
      if (status?.backend === 'webgpu' || status?.backend === 'wasm') {
        embeddingBackend = status.backend;
      }
    } catch (err) {
      console.warn('[geometry-runner/buildGeometryAsync] getEmbeddingStatus failed (non-fatal):', err);
    }

    const rawQuery =
      (payload && typeof payload.originalPrompt === 'string' && payload.originalPrompt) ||
      (context && typeof context.userMessage === 'string' && context.userMessage) ||
      '';
    const queryTextForEmbedding = prepareForEmbedding(
      'query',
      String(rawQuery || ''),
      embeddingConfig.modelId
    );

    const queryEmbeddingPromise = (async () => {
      try {
        await offscreenReadyPromise;
        console.log(
          `[buildGeometryAsync] Query embedding: queryText length=${queryTextForEmbedding.length}, model=${embeddingConfig?.modelId || 'unknown'}`
        );
        const queryEmbeddingBatch = await generateTextEmbeddings(
          [queryTextForEmbedding],
          embeddingConfig
        );
        results.queryEmbedding = queryEmbeddingBatch.embeddings.get('0') ?? null;
        if (
          results.queryEmbedding &&
          results.queryEmbedding.length !== embeddingConfig.embeddingDimensions
        ) {
          throw new Error(
            `[buildGeometryAsync] Query embedding dimension mismatch: expected ${embeddingConfig.embeddingDimensions}, got ${results.queryEmbedding.length}`
          );
        }
        geometryDiagnostics.stages.queryEmbedding = {
          status: results.queryEmbedding ? 'ok' : 'failed',
          dimensions: results.queryEmbedding ? results.queryEmbedding.length : null,
        };
      } catch (err) {
        results.queryEmbedding = null;
        console.warn(`[buildGeometryAsync] Query embedding failed:`, getErrorMessage(err));
        geometryDiagnostics.stages.queryEmbedding = {
          status: 'failed',
          error: getErrorMessage(err),
        };
      }
    })();

    const paragraphEmbeddingPromise = (async () => {
      try {
        await offscreenReadyPromise;
        const paragraphEmbeddingResult = await generateEmbeddings(
          paragraphResult.paragraphs,
          shadowResult.statements,
          embeddingConfig
        );
        results.embeddingResult = paragraphEmbeddingResult;
        results.geometryParagraphEmbeddings = paragraphEmbeddingResult.embeddings;
        geometryDiagnostics.stages.paragraphEmbeddings = {
          status: 'ok',
          paragraphs: paragraphResult.paragraphs.length,
          paragraphEmbeddings: paragraphEmbeddingResult.embeddings.size,
        };
      } catch (err) {
        results.embeddingResult = null;
        results.geometryParagraphEmbeddings = null;
        geometryDiagnostics.embeddingBackendFailure = true;
        geometryDiagnostics.stages.paragraphEmbeddings = {
          status: 'failed',
          error: getErrorMessage(err),
        };
      }
    })();

    const statementEmbeddingPromise = (async () => {
      if (!Array.isArray(shadowResult?.statements) || shadowResult.statements.length === 0) {
        geometryDiagnostics.stages.statementEmbeddings = {
          status: 'skipped',
          reason: 'no_statements',
        };
        results.statementEmbeddingResult = null;
        return;
      }
      try {
        await offscreenReadyPromise;
        results.statementEmbeddingResult = await generateStatementEmbeddings(
          shadowResult.statements,
          embeddingConfig
        );
        geometryDiagnostics.stages.statementEmbeddings = {
          status: 'ok',
          statements: shadowResult.statements.length,
          embedded:
            typeof results.statementEmbeddingResult?.statementCount === 'number'
              ? results.statementEmbeddingResult.statementCount
              : null,
        };
      } catch (embeddingError) {
        console.warn(
          '[buildGeometryAsync] Statement embedding generation failed, continuing without embeddings:',
          getErrorMessage(embeddingError)
        );
        geometryDiagnostics.embeddingBackendFailure = true;
        geometryDiagnostics.stages.statementEmbeddings = {
          status: 'failed',
          error: getErrorMessage(embeddingError),
        };
        results.statementEmbeddingResult = null;
      }
    })();

    await Promise.all([queryEmbeddingPromise, paragraphEmbeddingPromise, statementEmbeddingPromise]);

    const firstParagraphEmbedding = results.geometryParagraphEmbeddings?.values?.().next?.().value;
    if (
      results.queryEmbedding &&
      firstParagraphEmbedding &&
      firstParagraphEmbedding.length !== results.queryEmbedding.length
    ) {
      throw new Error(
        `[buildGeometryAsync] Query/paragraph embedding dimension mismatch: query=${results.queryEmbedding.length}, paragraph=${firstParagraphEmbedding.length}`
      );
    }

    if (!results.geometryParagraphEmbeddings || results.geometryParagraphEmbeddings.size === 0) {
      console.log(
        `[buildGeometryAsync] Skipping embeddings/geometry (paragraph_embeddings_unavailable)`
      );
      geometryDiagnostics.stages.embeddingsSkipped = {
        startedAtMs,
        timeMs: 0,
        reason: 'paragraph_embeddings_unavailable',
      };
      return results;
    }

    const tableCellIds = new Set<string>();
    if (shadowResult?.statements) {
      for (const s of shadowResult.statements) {
        if (s.isTableCell) tableCellIds.add(s.id);
      }
    }

    const proseParagraphs = paragraphResult.paragraphs.filter((p) =>
      p.statementIds.some((sid) => !tableCellIds.has(sid))
    );

    results.substrate = buildGeometricSubstrate(
      proseParagraphs,
      results.geometryParagraphEmbeddings,
      embeddingBackend
    );

    geometryDiagnostics.stages.substrate = {
      status: 'ok',
      embeddingBackend,
    };

    try {
      results.substrateDegenerate = isDegenerate(results.substrate);
      results.substrateDegenerateReason = results.substrateDegenerate
        ? results.substrate &&
          typeof results.substrate === 'object' &&
          'degenerateReason' in results.substrate
          ? String((results.substrate as DegenerateSubstrate).degenerateReason)
          : 'unknown'
        : null;
    } catch (err) {
      console.warn(
        '[buildGeometryAsync] isDegenerate check failed, treating substrate as degenerate:',
        err
      );
      results.substrateDegenerate = true;
      results.substrateDegenerateReason = `degeneracy-check-error: ${err instanceof Error ? err.message : String(err)}`;
    }

    try {
      const substrate = results.substrate;
      const nodeCount = Array.isArray(substrate.nodes) ? substrate.nodes.length : 0;
      const contestedCount = Array.isArray(substrate.nodes)
        ? substrate.nodes.reduce((acc, n) => acc + (n?.contested ? 1 : 0), 0)
        : 0;
      const mutualRankEdgeCount = substrate.mutualRankGraph?.edges?.length ?? 0;

      results.substrateSummary = {
        meta: {
          embeddingSuccess: !!substrate?.meta?.embeddingSuccess,
          embeddingBackend: substrate?.meta?.embeddingBackend || 'none',
          nodeCount:
            typeof substrate?.meta?.nodeCount === 'number' ? substrate.meta.nodeCount : nodeCount,
          mutualRankEdgeCount,
          buildTimeMs:
            typeof substrate?.meta?.buildTimeMs === 'number' ? substrate.meta.buildTimeMs : 0,
        },
        nodes: {
          contestedCount,
        },
      };
    } catch (err) {
      logInfraError('geometry-runner/buildGeometryAsync: substrateSummary build failed', err);
      results.substrateSummary = null;
    }

    if (isDegenerate(results.substrate)) {
      console.warn(
        `[buildGeometryAsync] Degenerate substrate: ${(results.substrate as DegenerateSubstrate).degenerateReason}`
      );
    } else {
      console.log(
        `[buildGeometryAsync] Substrate: ${results.substrate.meta.nodeCount} nodes, ` +
        `${results.substrate.mutualRankGraph?.edges?.length ?? 0} mutual recognition edges`
      );
    }

    try {
      if (!results.substrateDegenerate && typeof buildPreSemanticInterpretation === 'function') {
        results.preSemanticInterpretation = buildPreSemanticInterpretation(
          results.substrate,
          results.geometryParagraphEmbeddings
        );
        // Basin inversion is now computed inside interpret — read from result
      } else {
        results.preSemanticInterpretation = null;
      }
      geometryDiagnostics.stages.preSemantic = {
        status: results.preSemanticInterpretation ? 'ok' : 'skipped',
        degenerate: !!results.substrateDegenerate,
      };
    } catch (err) {
      logInfraError('geometry-runner/buildGeometryAsync: buildPreSemanticInterpretation failed', err);
      results.preSemanticInterpretation = null;
      geometryDiagnostics.stages.preSemantic = {
        status: 'failed',
      };
    }

    try {
      if (results.queryEmbedding && results.substrate && !results.substrateDegenerate) {
        results.queryRelevance = computeQueryRelevance({
          queryEmbedding: results.queryEmbedding,
          statements: shadowResult.statements,
          statementEmbeddings: results.statementEmbeddingResult?.embeddings ?? null,
          paragraphEmbeddings: results.geometryParagraphEmbeddings ?? null,
          paragraphs: paragraphResult.paragraphs,
        });
        const qrCount = results.queryRelevance?.statementScores?.size ?? 0;
        console.log(`[buildGeometryAsync] Query relevance computed: ${qrCount} statements scored`);
        geometryDiagnostics.stages.queryRelevance = {
          status: results.queryRelevance ? 'ok' : 'failed',
          statementCount: qrCount,
          ...(results.queryRelevance?.meta ? { meta: results.queryRelevance.meta } : {}),
        };
      } else {
        results.queryRelevance = null;
        const skipReason = !results.queryEmbedding
          ? 'queryEmbedding=null'
          : !results.substrate
            ? 'substrate=null'
            : 'substrateDegenerate=true';
        console.warn(`[buildGeometryAsync] Query relevance SKIPPED: ${skipReason}`);
        geometryDiagnostics.stages.queryRelevance = {
          status: 'skipped',
          reason: skipReason,
        };
      }
    } catch (err) {
      results.queryRelevance = null;
      console.warn('[buildGeometryAsync] Query relevance scoring failed:', getErrorMessage(err));
      geometryDiagnostics.stages.queryRelevance = {
        status: 'failed',
        error: getErrorMessage(err),
      };
    }

    try {
      if (options.sessionManager && context.canonicalAiTurnId) {
        const stmtDim = results.statementEmbeddingResult?.embeddings?.values?.().next?.().value
          ?.length;
        const paraDim = results.geometryParagraphEmbeddings?.values?.().next?.().value?.length;
        const queryDim = results.queryEmbedding?.length;
        const dims =
          Number.isFinite(queryDim) && (queryDim ?? 0) > 0
            ? queryDim!
            : Number.isFinite(paraDim) && (paraDim ?? 0) > 0
              ? paraDim!
              : Number.isFinite(stmtDim) && (stmtDim ?? 0) > 0
                ? stmtDim!
                : embeddingConfig.embeddingDimensions;

        const packedStatements = results.statementEmbeddingResult?.embeddings
          ? packEmbeddingMap(results.statementEmbeddingResult.embeddings, dims)
          : null;
        const packedParagraphs = results.geometryParagraphEmbeddings
          ? packEmbeddingMap(results.geometryParagraphEmbeddings, dims)
          : null;
        const queryBuffer =
          results.queryEmbedding instanceof Float32Array
            ? results.queryEmbedding.buffer.slice(
              results.queryEmbedding.byteOffset,
              results.queryEmbedding.byteOffset + results.queryEmbedding.byteLength
            )
            : results.queryEmbedding
              ? new Float32Array(results.queryEmbedding as Float32Array).buffer
              : null;

        // Compute sourceHash over ordered cleaned statement source texts
        const computeSourceHashGR = (inputs: string[]): string => {
          let h = 5381;
          for (const s of inputs) {
            for (let i = 0; i < s.length; i++) {
              h = ((h << 5) + h) ^ s.charCodeAt(i);
            }
            h = ((h << 5) + h) ^ 0x1e;
          }
          return (h >>> 0).toString(16);
        };
        const stmtSourceHash = computeSourceHashGR(
          (shadowResult.statements || []).map((s: ShadowStatement) => s.cleanText)
        );

        if (packedStatements || packedParagraphs || queryBuffer) {
          try {
            await options.sessionManager.persistEmbeddings(context.canonicalAiTurnId, {
              ...(packedStatements ? { statementEmbeddings: packedStatements.buffer } : {}),
              ...(packedParagraphs ? { paragraphEmbeddings: packedParagraphs.buffer } : {}),
              ...(queryBuffer ? { queryEmbedding: queryBuffer } : {}),
              meta: {
                embeddingModelId: embeddingConfig.modelId,
                dimensions: dims,
                hasStatements: Boolean(packedStatements),
                hasParagraphs: Boolean(packedParagraphs),
                hasQuery: Boolean(queryBuffer),
                ...(packedStatements
                  ? {
                    statementCount: packedStatements.index.length,
                    statementIndex: packedStatements.index,
                  }
                  : {}),
                ...(packedParagraphs
                  ? {
                    paragraphCount: packedParagraphs.index.length,
                    paragraphIndex: packedParagraphs.index,
                  }
                  : {}),
                embeddingVersion: 2,
                textPrepVersion: TEXT_PREP_VERSION,
                sourceHash: stmtSourceHash,
                timestamp: Date.now(),
              },
            });
          } catch (err) {
            logInfraError('buildGeometryAsync: Embedding persistence FAILED', err);
            throw err;
          }
        }
      }
    } catch (err) {
      console.warn('[buildGeometryAsync] Embedding persistence setup failed (non-blocking):', err);
    }
  } catch (geometryError) {
    console.warn(
      '[buildGeometryAsync] Geometry pipeline failed, continuing without:',
      getErrorMessage(geometryError)
    );
    geometryDiagnostics.embeddingBackendFailure = true;
    geometryDiagnostics.stages.geometryFailure = {
      startedAtMs,
      timeMs: 0,
      error: getErrorMessage(geometryError),
    };
  }

  return results;
}
