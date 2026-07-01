# Dependency Graph

## Most Imported Files (change these carefully)

- `shared\corpus-utils.ts` — imported by **16** files
- `ui\services\extension-api.ts` — imported by **16** files
- `ui\config\constants.ts` — imported by **16** files
- `shared\messaging.ts` — imported by **14** files
- `src\clustering\distance.ts` — imported by **13** files
- `src\shadow\shadow-paragraph-projector.ts` — imported by **11** files
- `src\shadow\shadow-extractor.ts` — imported by **10** files
- `src\errors\retry.ts` — imported by **9** files
- `shared\text-prep.ts` — imported by **9** files
- `shared\types\contract.ts` — imported by **9** files
- `src\shadow\index.ts` — imported by **9** files
- `src\geometry\types.ts` — imported by **9** files
- `src\errors\handler.ts` — imported by **8** files
- `src\geometry\annotate.ts` — imported by **8** files
- `src\providers\auth-manager.js` — imported by **8** files
- `src\shadow\statement-types.ts` — imported by **8** files
- `ui\utils\provider-helpers.ts` — imported by **8** files
- `ui\shared\CopyButton.tsx` — imported by **8** files
- `shared\parsing-utils.ts` — imported by **7** files
- `shared\types\provider.ts` — imported by **7** files

## Import Map (who imports what)

- `shared\corpus-utils.ts` ← `src\execution\deterministic-pipeline.ts`, `src\system\connection-handler.ts`, `ui\chat\TurnOutputRouter.tsx`, `ui\hooks\chat\usePortMessageHandler.ts`, `ui\hooks\instrument\useClaimCentroids.ts` +11 more
- `ui\services\extension-api.ts` ← `ui\App.tsx`, `ui\chat\ChatInput.tsx`, `ui\hooks\chat\useChat.ts`, `ui\hooks\chat\usePortMessageHandler.ts`, `ui\hooks\chat\useRoundActions.ts` +11 more
- `ui\config\constants.ts` ← `ui\chat\ChatInput.tsx`, `ui\chat\CouncilOrbs.tsx`, `ui\chat\CouncilOrbsVertical.tsx`, `ui\chat\SingularityOutputView.tsx`, `ui\chat\TurnOutputRouter.tsx` +11 more
- `shared\messaging.ts` ← `src\execution\io\context-manager.ts`, `src\execution\io\context-resolver.ts`, `src\execution\io\turn-emitter.ts`, `src\execution\pipeline\mapping-phase.ts`, `src\execution\pipeline\recompute-handler.ts` +9 more
- `src\clustering\distance.ts` ← `src\clustering\corpus-search.ts`, `src\clustering\distance.test.ts`, `src\clustering\index.ts`, `src\geometry\algorithms\basin-inversion.ts`, `src\geometry\algorithms\gap-regionalization.ts` +8 more
- `src\shadow\shadow-paragraph-projector.ts` ← `shared\corpus-utils.ts`, `src\clustering\embeddings.ts`, `src\execution\utils\geometry-runner.ts`, `src\geometry\annotate.ts`, `src\geometry\engine.ts` +6 more
- `src\shadow\shadow-extractor.ts` ← `shared\corpus-utils.ts`, `src\clustering\embeddings.ts`, `src\execution\utils\geometry-runner.ts`, `src\geometry\annotate.ts`, `src\geometry\engine.ts` +5 more
- `src\errors\retry.ts` ← `docs\test\retry-orchestrator.test.ts`, `docs\test\retry-policy.test.ts`, `docs\test\retry-policy.test.ts`, `docs\test\retry-policy.test.ts`, `src\errors\handler.ts` +4 more
- `shared\text-prep.ts` ← `shared\embedding-metadata.ts`, `src\clustering\embeddings.ts`, `src\execution\pipeline\mapping-phase.ts`, `src\execution\pipeline\recompute-handler.ts`, `src\execution\utils\geometry-runner.ts` +4 more
- `shared\types\contract.ts` ← `shared\types\index.ts`, `shared\types\turns.ts`, `src\execution\io\context-manager.ts`, `src\execution\io\context-resolver.ts`, `src\execution\pipeline\singularity-phase.ts` +4 more
