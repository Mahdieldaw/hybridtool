// @ts-nocheck
import { buildCitationSourceOrder, canonicalCitationOrder } from '../../../shared/provider-config.js';
import { extractShadowStatements, projectParagraphs } from '../../shadow/index.js';
import { executeBatchPhase } from './batch-phase.js';
import { executeGenericSingleStep } from '../utils/llm-runner.js';

/**
 * Thin compatibility facade for legacy StepExecutor tests.
 *
 * The production workflow now dispatches directly to phase modules. This keeps
 * the old test harnesses pointed at the same behavior without reviving the old
 * monolithic executor.
 */
export class StepExecutor {
  constructor(orchestrator, healthTracker) {
    this.orchestrator = orchestrator;
    this.healthTracker = healthTracker;
  }

  executePromptStep(step, context, options) {
    return executeBatchPhase(step, context, {
      ...options,
      orchestrator: this.orchestrator,
      healthTracker: this.healthTracker,
    });
  }

  executeMappingStep(step, context, _stepResults, _workflowContexts, options = {}) {
    const payload = step?.payload || {};
    const providerId = payload.mappingProvider || payload.providerId || 'mapper';
    const sourceData = Array.isArray(payload.sourceData) ? payload.sourceData : [];
    const citationOrder = canonicalCitationOrder(sourceData.map((s) => s.providerId));
    const sourceOrder = buildCitationSourceOrder(citationOrder);
    const batchSources = sourceData
      .map((s) => {
        const modelIndex = citationOrder.indexOf(s.providerId) + 1;
        return { modelIndex, content: String(s.text ?? s.content ?? '') };
      })
      .filter((s) => s.modelIndex > 0 && s.content.trim());

    const shadow = extractShadowStatements(batchSources);
    const paragraphs = projectParagraphs(shadow.statements).paragraphs;

    return new Promise((resolve, reject) => {
      this.orchestrator.executeParallelFanout('', [providerId], {
        sessionId: context?.sessionId,
        onPartial: (pid, chunk) => {
          options.streamingManager?.dispatchPartialDelta?.(
            context?.sessionId,
            step?.stepId,
            pid,
            chunk?.text ?? '',
            'Mapping'
          );
        },
        onAllComplete: (results, errors) => {
          if (errors?.size && !results?.size) {
            reject(errors.values().next().value);
            return;
          }
          const providerResult = results.get(providerId) || results.values().next().value || {};
          const text = String(providerResult.text || '');
          resolve({
            providerId,
            text,
            status: 'completed',
            meta: {
              ...(providerResult.meta || {}),
              citationSourceOrder: sourceOrder,
            },
            mapping: {
              artifact: {
                citationSourceOrder: sourceOrder,
                shadow: {
                  statements: shadow.statements,
                  paragraphs,
                },
              },
            },
          });
        },
        onError: reject,
      });
    });
  }

  _executeGenericSingleStep(
    step,
    context,
    providerId,
    prompt,
    stepType,
    options,
    parseOutputFn
  ) {
    return executeGenericSingleStep(
      step,
      context,
      providerId,
      prompt,
      stepType,
      {
        ...options,
        orchestrator: this.orchestrator,
        healthTracker: this.healthTracker,
      },
      parseOutputFn
    );
  }
}
