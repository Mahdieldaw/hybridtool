/**
 * Phase 1 — Measure
 *
 * Single-pass Collect-then-Construct: builds all canonical provenance
 * structures in one cohesive function. Foundational maps are built once
 * and shared across competitive assignment, mixed-method merge, ownership
 * accumulation, and density profiling.
 */

import type { ShadowParagraph, ShadowStatement } from '../shadow';
import type {
  MapperClaim,
  MixedProvenanceResult,
  MixedProvenanceClaimResult,
  MixedParagraphEntry,
  MixedStatementEntry,
  ParagraphOrigin,
  EnrichedClaim,
  ClaimDensityProfile,
  ClaimDensityResult,
  ClaimFootprintMeasurement,
  ClaimFootprintAtom,
  ClaimFootprintClaimRollup,
  ClaimFootprintModelRollup,
  ClaimFootprintParagraphRollup,
  ClaimConcordanceResult,
  ParagraphCoverageEntry,
  StatementPassageEntry,
  ClaimParagraphEnvironmentEntry,
  ClaimParagraphEnvironmentMeasurement,
  ClaimParagraphEnvironmentRelation,
  ClaimParagraphEnvironmentStatement,
  ScopeDenominator,
  ScopeDenominatorTable,
} from '../../shared/types';
import type { MeasuredRegion, PeripheryResult } from '../geometry';
import { cosineSimilarity } from '../clustering/distance';
import { generateTextEmbeddings } from '../clustering/embeddings';
import { getConfigForModel } from '../clustering/config';
import { prepareForEmbedding } from '../../shared/text-prep';

export interface ClaimExclusivity {
  exclusiveIds: string[];
}

export interface MeasurePhaseInput {
  mapperClaims: MapperClaim[];
  shadowStatements: ShadowStatement[];
  shadowParagraphs: ShadowParagraph[];
  paragraphEmbeddings: Map<string, Float32Array>;
  statementEmbeddings: Map<string, Float32Array> | null;
  regions: MeasuredRegion[];
  totalModelCount: number;
  periphery: PeripheryResult;
  precomputedClaimEmbeddings?: Map<string, Float32Array>;
  embeddingModelId?: string;
}

export interface MeasurePhaseOutput {
  enrichedClaims: EnrichedClaim[];
  mixedProvenance: MixedProvenanceResult;
  ownershipMap: Map<string, Set<string>>;
  claimDensity: ClaimDensityResult;
  canonicalSets: Map<string, Set<string>>;
  canonicalStatementIds: Map<string, string[]>;
  exclusiveIds: Map<string, string[]>;
  claimEmbeddings: Map<string, Float32Array>;
  competitiveWeights: Map<string, Map<string, number>>;
  competitiveExcess: Map<string, Map<string, number>>;
  competitiveThresholds: Map<string, number>;
  claimConcordance: ClaimConcordanceResult;
  claimParagraphEnvironment: ClaimParagraphEnvironmentMeasurement;
  scopeDenominators: ScopeDenominatorTable;
}

export function emptyClaimFootprintMeasurement(): ClaimFootprintMeasurement {
  const byClaim: ClaimFootprintClaimRollup = {
    claimId: '',
    claimPresenceCount: 0,
    territorialMass: 0,
    sharedTerritorialMass: 0,
    sovereignStatementCount: 0,
    sharedStatementCount: 0,
    paragraphPresenceCount: 0,
    contestedParagraphCount: 0,
    dominantParagraphCount: 0,
    sovereignRatio: null,
    contestedShareRatio: null,
  };
  return {
    schemaVersion: 2,
    atoms: [],
    rollups: { byParagraph: [], byModel: [], byClaim },
  };
}

function emptyClaimRollup(claimId: string): ClaimFootprintClaimRollup {
  return {
    claimId,
    claimPresenceCount: 0,
    territorialMass: 0,
    sharedTerritorialMass: 0,
    sovereignStatementCount: 0,
    sharedStatementCount: 0,
    paragraphPresenceCount: 0,
    contestedParagraphCount: 0,
    dominantParagraphCount: 0,
    sovereignRatio: null,
    contestedShareRatio: null,
  };
}

function finalizeClaimRollup(rollup: ClaimFootprintClaimRollup): ClaimFootprintClaimRollup {
  return {
    ...rollup,
    sovereignRatio:
      rollup.claimPresenceCount > 0
        ? rollup.sovereignStatementCount / rollup.claimPresenceCount
        : null,
    contestedShareRatio:
      rollup.sharedStatementCount > 0
        ? rollup.sharedTerritorialMass / rollup.sharedStatementCount
        : null,
  };
}

export function computeClaimFootprintMeasurement({
  claimId,
  canonicalStatementIds,
  ownershipMap,
  stmtToParagraphId,
  statementsById,
  paragraphOrder,
  paragraphMeta,
}: {
  claimId: string;
  canonicalStatementIds: Iterable<string>;
  ownershipMap: Map<string, Set<string>>;
  stmtToParagraphId: Map<string, string>;
  statementsById: Map<string, ShadowStatement>;
  paragraphOrder: Map<string, number>;
  paragraphMeta?: Map<string, { modelIndex: number; paragraphIndex: number; totalStatements: number }>;
}): ClaimFootprintMeasurement {
  const atoms: ClaimFootprintAtom[] = [];
  const claimsByParagraph = new Map<string, Set<string>>();

  for (const [statementId, ownerSet] of ownershipMap) {
    const paragraphId = stmtToParagraphId.get(statementId);
    if (!paragraphId) continue;
    let paragraphOwners = claimsByParagraph.get(paragraphId);
    if (!paragraphOwners) {
      paragraphOwners = new Set<string>();
      claimsByParagraph.set(paragraphId, paragraphOwners);
    }
    for (const owner of ownerSet) paragraphOwners.add(String(owner));
  }

  for (const statementId of canonicalStatementIds) {
    const statement = statementsById.get(statementId);
    if (statement?.isTableCell) continue;

    const paragraphId = stmtToParagraphId.get(statementId);
    if (!paragraphId) continue;

    const ownerSet = ownershipMap.get(statementId);
    const owners = Array.from(new Set([claimId, ...Array.from(ownerSet ?? [])]))
      .map(String)
      .sort();
    const ownerCount = Math.max(owners.length, 1);
    const isSovereign = ownerCount === 1 && owners[0] === claimId;
    const isShared = ownerCount > 1;

    atoms.push({
      claimId,
      statementId,
      paragraphId,
      modelIndex: statement?.modelIndex ?? paragraphMeta?.get(paragraphId)?.modelIndex ?? 0,
      owners,
      ownerCount,
      claimPresence: 1,
      ownershipShare: 1 / ownerCount,
      isSovereign,
      isShared,
    });
  }

  atoms.sort(
    (a, b) =>
      (paragraphOrder.get(a.paragraphId) ?? Number.MAX_SAFE_INTEGER) -
        (paragraphOrder.get(b.paragraphId) ?? Number.MAX_SAFE_INTEGER) ||
      a.statementId.localeCompare(b.statementId)
  );

  const byParagraphMap = new Map<string, ClaimFootprintParagraphRollup>();
  const byModelMap = new Map<number, ClaimFootprintModelRollup>();
  const byClaim = emptyClaimRollup(claimId);

  const ensureParagraph = (atom: ClaimFootprintAtom): ClaimFootprintParagraphRollup => {
    let rollup = byParagraphMap.get(atom.paragraphId);
    if (!rollup) {
      const meta = paragraphMeta?.get(atom.paragraphId);
      rollup = {
        paragraphId: atom.paragraphId,
        modelIndex: meta?.modelIndex ?? atom.modelIndex,
        paragraphIndex: meta?.paragraphIndex ?? paragraphOrder.get(atom.paragraphId) ?? 0,
        claimPresenceCount: 0,
        totalStatementMass: 0,
        territorialMass: 0,
        paragraphTerritoryShare: null,
        sharedTerritorialMass: 0,
        sovereignStatementCount: 0,
        sharedStatementCount: 0,
        contested: false,
        dominant: false,
      };
      byParagraphMap.set(atom.paragraphId, rollup);
    }
    return rollup;
  };

  const ensureModel = (modelIndex: number): ClaimFootprintModelRollup => {
    let rollup = byModelMap.get(modelIndex);
    if (!rollup) {
      rollup = {
        modelIndex,
        claimPresenceCount: 0,
        territorialMass: 0,
        sharedTerritorialMass: 0,
        sovereignStatementCount: 0,
        sharedStatementCount: 0,
        paragraphPresenceCount: 0,
        contestedParagraphCount: 0,
        dominantParagraphCount: 0,
      };
      byModelMap.set(modelIndex, rollup);
    }
    return rollup;
  };

  for (const atom of atoms) {
    const para = ensureParagraph(atom);
    para.claimPresenceCount += atom.claimPresence;
    para.territorialMass += atom.ownershipShare;
    if (atom.isShared) {
      para.sharedTerritorialMass += atom.ownershipShare;
      para.sharedStatementCount += 1;
    }
    if (atom.isSovereign) para.sovereignStatementCount += 1;

    byClaim.claimPresenceCount += atom.claimPresence;
    byClaim.territorialMass += atom.ownershipShare;
    if (atom.isShared) {
      byClaim.sharedTerritorialMass += atom.ownershipShare;
      byClaim.sharedStatementCount += 1;
    }
    if (atom.isSovereign) byClaim.sovereignStatementCount += 1;
  }

  const byParagraph = Array.from(byParagraphMap.values()).sort(
    (a, b) => (paragraphOrder.get(a.paragraphId) ?? Number.MAX_SAFE_INTEGER) - (paragraphOrder.get(b.paragraphId) ?? Number.MAX_SAFE_INTEGER)
  );

  for (const para of byParagraph) {
    const totalStatements = Math.max(
      paragraphMeta?.get(para.paragraphId)?.totalStatements ??
        Array.from(stmtToParagraphId.values()).filter((pid) => pid === para.paragraphId).length,
      1
    );
    para.totalStatementMass = totalStatements;
    para.paragraphTerritoryShare =
      totalStatements > 0 ? para.territorialMass / totalStatements : null;
    para.dominant = (para.paragraphTerritoryShare ?? 0) > 0.5;

    byClaim.paragraphPresenceCount += 1;
    const paragraphOwners = claimsByParagraph.get(para.paragraphId) ?? new Set([claimId]);
    const isContestedParagraph = Array.from(paragraphOwners).some((owner) => owner !== claimId);
    para.contested = isContestedParagraph;
    if (isContestedParagraph) byClaim.contestedParagraphCount += 1;
    if (para.dominant) byClaim.dominantParagraphCount += 1;

    const model = ensureModel(para.modelIndex);
    model.claimPresenceCount += para.claimPresenceCount;
    model.territorialMass += para.territorialMass;
    model.sharedTerritorialMass += para.sharedTerritorialMass;
    model.sovereignStatementCount += para.sovereignStatementCount;
    model.sharedStatementCount += para.sharedStatementCount;
    model.paragraphPresenceCount += 1;
    if (isContestedParagraph) model.contestedParagraphCount += 1;
    if (para.dominant) model.dominantParagraphCount += 1;
  }

  return {
    schemaVersion: 2,
    atoms,
    rollups: {
      byParagraph,
      byModel: Array.from(byModelMap.values()).sort((a, b) => a.modelIndex - b.modelIndex),
      byClaim: finalizeClaimRollup(byClaim),
    },
  };
}

export function buildClaimConcordance(
  canonicalSets: Map<string, Set<string>>
): ClaimConcordanceResult {
  const claimIds = Array.from(canonicalSets.keys()).sort();
  const pairs: ClaimConcordanceResult['pairs'] = [];

  for (let i = 0; i < claimIds.length; i++) {
    for (let j = i + 1; j < claimIds.length; j++) {
      const claimAId = claimIds[i];
      const claimBId = claimIds[j];
      const aSet = canonicalSets.get(claimAId) ?? new Set<string>();
      const bSet = canonicalSets.get(claimBId) ?? new Set<string>();
      const sharedStatementIds = Array.from(aSet)
        .filter((sid) => bSet.has(sid))
        .sort();
      const unionStatementCount = new Set([...Array.from(aSet), ...Array.from(bSet)]).size;
      const overlapCount = sharedStatementIds.length;

      pairs.push({
        claimAId,
        claimBId,
        sharedStatementIds,
        overlapCount,
        aStatementCount: aSet.size,
        bStatementCount: bSet.size,
        unionStatementCount,
        jaccard: unionStatementCount > 0 ? overlapCount / unionStatementCount : null,
        aContainedInB: aSet.size > 0 ? overlapCount / aSet.size : null,
        bContainedInA: bSet.size > 0 ? overlapCount / bSet.size : null,
        aUniqueCount: Math.max(0, aSet.size - overlapCount),
        bUniqueCount: Math.max(0, bSet.size - overlapCount),
      });
    }
  }

  return {
    schemaVersion: 1,
    consumerStatus: 'diagnostic-foundational',
    pairs,
    meta: {
      currentConsumers: [],
      note:
        'claimConcordance has no current consumers by design; it is the first matrix primitive and remains diagnostic/foundational until concordance lands.',
    },
  };
}

/**
 * Per-paragraph statement partition from a focal claim's viewpoint.
 *
 * Emits one entry per (focalClaim, paragraph) for paragraphs where the focal
 * claim either owns ≥1 statement (relation = 'ownedFootprint') OR appears in
 * the paragraph's competitive pool with zero ownership (relation =
 * 'competitiveCandidate'). Unlike ClaimFootprintMeasurement.atoms, every
 * non-table statement in the paragraph is recorded — including rival-only
 * and unclaimed — so the partition is complete.
 */
export function computeClaimParagraphEnvironment({
  claimId,
  ownershipMap,
  competitivePoolParagraphIds,
  paragraphById,
  statementsById,
  stmtToParagraphId,
  paragraphMeta,
  paragraphOrder,
}: {
  claimId: string;
  ownershipMap: Map<string, Set<string>>;
  competitivePoolParagraphIds: Iterable<string>;
  paragraphById: Map<string, ShadowParagraph>;
  statementsById: Map<string, ShadowStatement>;
  stmtToParagraphId: Map<string, string>;
  paragraphMeta: Map<string, { modelIndex: number; paragraphIndex: number; totalStatements: number }>;
  paragraphOrder: Map<string, number>;
}): ClaimParagraphEnvironmentMeasurement {
  const ownedParagraphIds = new Set<string>();
  for (const [statementId, owners] of ownershipMap) {
    if (!owners.has(claimId)) continue;
    const statement = statementsById.get(statementId);
    if (statement?.isTableCell) continue;
    const paragraphId = stmtToParagraphId.get(statementId);
    if (paragraphId) ownedParagraphIds.add(paragraphId);
  }

  const candidateOnlyParagraphIds = new Set<string>();
  for (const paragraphId of competitivePoolParagraphIds) {
    if (!ownedParagraphIds.has(paragraphId)) candidateOnlyParagraphIds.add(paragraphId);
  }

  const buildEntry = (
    paragraphId: string,
    relation: ClaimParagraphEnvironmentRelation
  ): ClaimParagraphEnvironmentEntry | null => {
    const para = paragraphById.get(paragraphId);
    if (!para) return null;
    const meta = paragraphMeta.get(paragraphId);
    const modelIndex = meta?.modelIndex ?? para.modelIndex;
    const paragraphIndex = meta?.paragraphIndex ?? para.paragraphIndex;

    const statements: ClaimParagraphEnvironmentStatement[] = [];
    let selfMass = 0;
    let rivalMass = 0;
    let unclaimedMass = 0;
    let claimedCount = 0;
    let unclaimedCount = 0;

    for (const sid of para.statementIds) {
      const statement = statementsById.get(sid);
      if (statement?.isTableCell) continue;
      const ownerSet = ownershipMap.get(sid);
      const owners = ownerSet ? Array.from(ownerSet).map(String).sort() : [];
      const ownerCount = owners.length;

      let selfShare = 0;
      let rivalShare = 0;
      let unclaimedShare = 0;
      if (ownerCount === 0) {
        unclaimedShare = 1;
        unclaimedCount += 1;
      } else if (ownerSet!.has(claimId)) {
        selfShare = 1 / ownerCount;
        rivalShare = (ownerCount - 1) / ownerCount;
        claimedCount += 1;
      } else {
        rivalShare = 1;
        claimedCount += 1;
      }

      selfMass += selfShare;
      rivalMass += rivalShare;
      unclaimedMass += unclaimedShare;

      statements.push({
        statementId: sid,
        owners,
        ownerCount,
        selfShare,
        rivalShare,
        unclaimedShare,
      });
    }

    if (statements.length === 0) return null;
    if (relation === 'ownedFootprint' && selfMass <= 0) return null;
    if (relation === 'competitiveCandidate' && selfMass > 0) return null;

    return {
      claimId,
      paragraphId,
      modelIndex,
      paragraphIndex,
      relation,
      statements,
      totals: {
        selfTerritoryMass: selfMass,
        rivalTerritoryMass: rivalMass,
        unclaimedTerritoryMass: unclaimedMass,
        statementCount: statements.length,
        claimedStatementCount: claimedCount,
        unclaimedStatementCount: unclaimedCount,
      },
    };
  };

  const entries: ClaimParagraphEnvironmentEntry[] = [];
  for (const pid of ownedParagraphIds) {
    const entry = buildEntry(pid, 'ownedFootprint');
    if (entry) entries.push(entry);
  }
  for (const pid of candidateOnlyParagraphIds) {
    const entry = buildEntry(pid, 'competitiveCandidate');
    if (entry) entries.push(entry);
  }
  entries.sort((a, b) => {
    const ai = paragraphOrder.get(a.paragraphId) ?? Number.MAX_SAFE_INTEGER;
    const bi = paragraphOrder.get(b.paragraphId) ?? Number.MAX_SAFE_INTEGER;
    if (ai !== bi) return ai - bi;
    return a.claimId.localeCompare(b.claimId);
  });

  return { schemaVersion: 1, entries };
}

/**
 * Build the global scope denominator table — counts of total/claimed/unclaimed
 * non-table statements per scope (corpus, model, paragraph, region, passage).
 *
 * Per-claim scoped shares are NOT precomputed; consumers derive them on read
 * via shared/scoped-mass.ts:scopedShare(weight, scope, table, mode).
 *
 * Notes:
 *   - Region scopes are not a partition: a statement may belong to multiple
 *     regions, so Σ region.statementCount can exceed corpus.statementCount.
 *   - Passage scopes are claim-specific by construction. scopeId is prefixed
 *     with the owning claim ID so passage rows stay disjoint across claims.
 *     For passages, claimedStatementCount === statementCount by definition.
 */
export function buildScopeDenominatorTable({
  shadowStatements,
  shadowParagraphs,
  ownershipMap,
  paragraphToRegionIds,
  statementPassagesByClaim,
}: {
  shadowStatements: ShadowStatement[];
  shadowParagraphs: ShadowParagraph[];
  ownershipMap: Map<string, Set<string>>;
  paragraphToRegionIds: Map<string, string[]>;
  statementPassagesByClaim: Map<string, StatementPassageEntry[]>;
}): ScopeDenominatorTable {
  const statementsById = new Map<string, ShadowStatement>(
    shadowStatements.map((s) => [s.id, s])
  );

  type Counter = { all: number; claimed: number; unclaimed: number };
  const newCounter = (): Counter => ({ all: 0, claimed: 0, unclaimed: 0 });
  const isClaimed = (sid: string): boolean => {
    const owners = ownershipMap.get(sid);
    return !!owners && owners.size > 0;
  };
  const tally = (counter: Counter, sid: string): void => {
    counter.all += 1;
    if (isClaimed(sid)) counter.claimed += 1;
    else counter.unclaimed += 1;
  };

  const corpus: Counter = newCounter();
  const byModel = new Map<number, Counter>();
  const byParagraph = new Map<string, Counter>();
  const byRegion = new Map<string, Counter>();

  for (const para of shadowParagraphs) {
    let paraCounter = byParagraph.get(para.id);
    if (!paraCounter) {
      paraCounter = newCounter();
      byParagraph.set(para.id, paraCounter);
    }
    const regionIds = paragraphToRegionIds.get(para.id) ?? [];
    const regionCounters: Counter[] = [];
    for (const rid of regionIds) {
      let r = byRegion.get(rid);
      if (!r) {
        r = newCounter();
        byRegion.set(rid, r);
      }
      regionCounters.push(r);
    }

    for (const sid of para.statementIds) {
      const stmt = statementsById.get(sid);
      if (stmt?.isTableCell) continue;

      tally(corpus, sid);
      tally(paraCounter, sid);
      for (const r of regionCounters) tally(r, sid);

      const modelIndex = stmt?.modelIndex ?? para.modelIndex ?? 0;
      let modelCounter = byModel.get(modelIndex);
      if (!modelCounter) {
        modelCounter = newCounter();
        byModel.set(modelIndex, modelCounter);
      }
      tally(modelCounter, sid);
    }
  }

  const passageRows: ScopeDenominator[] = [];
  for (const [cid, passages] of statementPassagesByClaim) {
    for (const passage of passages) {
      const len = passage.statementLength;
      const id = `${cid}#${passage.modelIndex}#${passage.startParagraphIndex}-${passage.endParagraphIndex}`;
      passageRows.push({
        scopeKind: 'passage',
        scopeId: id,
        statementCount: len,
        claimedStatementCount: len,
        unclaimedStatementCount: 0,
      });
    }
  }

  const rows: ScopeDenominator[] = [
    {
      scopeKind: 'corpus',
      scopeId: 'corpus',
      statementCount: corpus.all,
      claimedStatementCount: corpus.claimed,
      unclaimedStatementCount: corpus.unclaimed,
    },
    ...Array.from(byModel.entries()).map(([modelIndex, c]) => ({
      scopeKind: 'model' as const,
      scopeId: String(modelIndex),
      statementCount: c.all,
      claimedStatementCount: c.claimed,
      unclaimedStatementCount: c.unclaimed,
    })),
    ...Array.from(byParagraph.entries()).map(([pid, c]) => ({
      scopeKind: 'paragraph' as const,
      scopeId: pid,
      statementCount: c.all,
      claimedStatementCount: c.claimed,
      unclaimedStatementCount: c.unclaimed,
    })),
    ...Array.from(byRegion.entries()).map(([rid, c]) => ({
      scopeKind: 'region' as const,
      scopeId: rid,
      statementCount: c.all,
      claimedStatementCount: c.claimed,
      unclaimedStatementCount: c.unclaimed,
    })),
    ...passageRows,
  ];

  rows.sort((a, b) => {
    if (a.scopeKind !== b.scopeKind) return a.scopeKind.localeCompare(b.scopeKind);
    return a.scopeId.localeCompare(b.scopeId);
  });

  return { schemaVersion: 1, byScope: rows };
}

export async function measureProvenance(input: MeasurePhaseInput): Promise<MeasurePhaseOutput> {
  const {
    mapperClaims: claims,
    shadowStatements,
    shadowParagraphs,
    paragraphEmbeddings,
    statementEmbeddings,
    regions,
    totalModelCount,
    periphery,
    precomputedClaimEmbeddings,
  } = input;

  const t0 = performance.now();

  // Shared lookups — built once, used by all downstream logic
  const statementsById = new Map<string, ShadowStatement>(shadowStatements.map((s) => [s.id, s]));
  const paragraphById = new Map<string, ShadowParagraph>(shadowParagraphs.map((p) => [p.id, p]));

  const stmtToParagraphId = new Map<string, string>();
  for (const para of shadowParagraphs) {
    for (const sid of para.statementIds) stmtToParagraphId.set(sid, para.id);
  }

  const paragraphToRegionIds = new Map<string, string[]>();
  for (const region of regions) {
    if (!Array.isArray(region.nodeIds)) continue;
    for (const nodeId of region.nodeIds) {
      const existing = paragraphToRegionIds.get(nodeId);
      if (existing) existing.push(region.id);
      else paragraphToRegionIds.set(nodeId, [region.id]);
    }
  }

  // Claim embeddings
  let claimEmbeddings: Map<string, Float32Array>;
  if (precomputedClaimEmbeddings && precomputedClaimEmbeddings.size > 0) {
    claimEmbeddings = precomputedClaimEmbeddings;
  } else {
    const config = getConfigForModel(input.embeddingModelId || 'bge-base-en-v1.5');
    const raw = await generateTextEmbeddings(
      claims.map((c) =>
        prepareForEmbedding('claim', `${c.label}. ${c.text || ''}`, config.modelId)
      ),
      config
    );
    claimEmbeddings = new Map<string, Float32Array>();
    for (let i = 0; i < claims.length; i++) {
      const emb = raw.embeddings.get(String(i));
      if (emb) claimEmbeddings.set(claims[i].id, emb);
    }
  }

  // C×N similarity matrix (claim centroids × paragraphs)
  const simMatrix = new Map<string, Map<string, number>>();
  for (const para of shadowParagraphs) {
    const paraEmb = paragraphEmbeddings.get(para.id);
    if (!paraEmb) continue;
    const sims = new Map<string, number>();
    for (const claim of claims) {
      const centroid = claimEmbeddings.get(claim.id);
      if (centroid) sims.set(claim.id, cosineSimilarity(centroid, paraEmb));
    }
    simMatrix.set(para.id, sims);
  }

  // Competitive assignment — μ+σ threshold (mean only for 2-claim case)
  const claimPools = new Map<string, string[]>(claims.map((c) => [c.id, []]));
  const rawExcess = new Map<string, Map<string, number>>();
  const normalizedWeights = new Map<string, Map<string, number>>();
  const thresholdByParagraph = new Map<string, number>();

  for (const [paraId, sims] of simMatrix) {
    const values = Array.from(sims.values());
    if (values.length === 0) continue;

    const mu = values.reduce((a, b) => a + b, 0) / values.length;
    const threshold =
      claims.length === 2
        ? mu
        : mu + Math.sqrt(values.reduce((s, g) => s + (g - mu) ** 2, 0) / values.length);
    thresholdByParagraph.set(paraId, threshold);

    const paraExcess = new Map<string, number>();
    let totalExcess = 0;
    for (const [claimId, sim] of sims) {
      if (sim > threshold) {
        claimPools.get(claimId)!.push(paraId);
        const excess = sim - threshold;
        paraExcess.set(claimId, excess);
        totalExcess += excess;
      }
    }
    rawExcess.set(paraId, paraExcess);

    const paraWeights = new Map<string, number>();
    if (totalExcess > 0) {
      for (const [claimId, excess] of paraExcess) paraWeights.set(claimId, excess / totalExcess);
    } else if (paraExcess.size > 0) {
      const uniform = 1 / paraExcess.size;
      for (const claimId of paraExcess.keys()) paraWeights.set(claimId, uniform);
    }
    normalizedWeights.set(paraId, paraWeights);
  }

  // Guard: single claim with empty pool
  if (claims.length === 1 && claimPools.get(claims[0].id)!.length === 0) {
    const allParaIds = Array.from(simMatrix.keys());
    claimPools.set(claims[0].id, allParaIds);
    for (const paraId of allParaIds) normalizedWeights.set(paraId, new Map([[claims[0].id, 1]]));
    console.log(
      '[Provenance] Single-claim guard fired: assigned all',
      simMatrix.size,
      'paragraphs'
    );
  }

  // Guard: all pools empty (degenerate — all centroids identical)
  if (claims.length > 1 && Array.from(claimPools.values()).every((p) => p.length === 0)) {
    const allParaIds = Array.from(simMatrix.keys());
    const uniform = 1 / claims.length;
    for (const claim of claims) claimPools.set(claim.id, allParaIds);
    for (const paraId of allParaIds) {
      const w = new Map<string, number>();
      for (const claim of claims) w.set(claim.id, uniform);
      normalizedWeights.set(paraId, w);
    }
    console.log(
      '[Provenance] Degenerate guard fired: assigned all',
      simMatrix.size,
      'paragraphs to all',
      claims.length,
      'claims'
    );
  }

  console.log(
    `[Provenance] Competitive assignment: ${claims.length} claims, ${simMatrix.size} paragraphs, ${claimEmbeddings.size} centroids`
  );
  console.log(
    `[Provenance] Pool sizes: ${claims.map((c) => `${c.id}:${claimPools.get(c.id)?.length ?? 0}`).join(', ')}`
  );

  const peripheralNodeIds =
    periphery.corpusMode === 'dominant-core' ? periphery.peripheralNodeIds : new Set<string>();

  // Per-claim: mixed-method merge + ownership accumulation + density profiling
  const ownershipMap = new Map<string, Set<string>>();
  const densityProfiles: Record<string, ClaimDensityProfile> = {};
  const perClaimMixed: Record<string, MixedProvenanceClaimResult> = {};
  const enrichedClaims: EnrichedClaim[] = [];

  let totalKept = 0,
    totalInCompetitive = 0,
    totalExpanded = 0,
    totalRemoved = 0,
    totalMergedStmts = 0;

  for (const claim of claims) {
    const claimEmb = claimEmbeddings.get(claim.id);

    // Claim-centric pool (μ+σ per claim over all paragraphs)
    let ccMu = 0,
      ccSigma = 0,
      ccThreshold = 0;
    const ccSimByPara = new Map<string, number>();
    if (claimEmb) {
      const sims: number[] = [];
      for (const para of shadowParagraphs) {
        const paraEmb = paragraphEmbeddings.get(para.id);
        if (!paraEmb) continue;
        const sim = cosineSimilarity(claimEmb, paraEmb);
        ccSimByPara.set(para.id, sim);
        sims.push(sim);
      }
      if (sims.length > 0) {
        ccMu = sims.reduce((a, b) => a + b, 0) / sims.length;
        ccSigma = Math.sqrt(sims.reduce((s, v) => s + (v - ccMu) ** 2, 0) / sims.length);
      }
      ccThreshold = ccMu + ccSigma;
    }

    const ccPool = new Set<string>();
    if (ccSigma > 0) {
      for (const [paraId, sim] of ccSimByPara) {
        if (sim > ccThreshold) ccPool.add(paraId);
      }
    }

    const competitiveParas = new Set(claimPools.get(claim.id) ?? []);
    const allParaIds = new Set<string>([...competitiveParas, ...ccPool]);

    // Merged paragraph entries
    const mergedParagraphs: MixedParagraphEntry[] = [];
    let bothCount = 0,
      compOnlyCount = 0,
      ccOnlyCount = 0;
    for (const paraId of allParaIds) {
      const inComp = competitiveParas.has(paraId);
      const inCC = ccPool.has(paraId);
      let origin: ParagraphOrigin;
      if (inComp && inCC) {
        origin = 'both';
        bothCount++;
      } else if (inComp) {
        origin = 'competitive-only';
        compOnlyCount++;
      } else {
        origin = 'claim-centric-only';
        ccOnlyCount++;
      }
      mergedParagraphs.push({
        paragraphId: paraId,
        origin,
        claimCentricSim: ccSimByPara.get(paraId) ?? null,
        claimCentricAboveThreshold: ccPool.has(paraId),
        compWeight: normalizedWeights.get(paraId)?.get(claim.id) ?? null,
        compExcess: rawExcess.get(paraId)?.get(claim.id) ?? null,
        compThreshold: thresholdByParagraph.get(paraId) ?? null,
      });
    }

    // μ_global filter on statement-level cosine similarity
    let globalMu = 0;
    if (claimEmb && statementEmbeddings) {
      const allSims: number[] = [];
      for (const stmt of shadowStatements) {
        const stmtEmb = statementEmbeddings.get(stmt.id);
        if (stmtEmb) allSims.push(cosineSimilarity(claimEmb, stmtEmb));
      }
      if (allSims.length > 0) globalMu = allSims.reduce((a, b) => a + b, 0) / allSims.length;
    }

    const candidateStatements: MixedStatementEntry[] = [];
    const stmtIdsSeen = new Set<string>();
    for (const pEntry of mergedParagraphs) {
      const para = paragraphById.get(pEntry.paragraphId);
      if (!para) continue;
      for (const sid of para.statementIds) {
        if (stmtIdsSeen.has(sid)) continue;
        stmtIdsSeen.add(sid);
        const stmtObj = statementsById.get(sid);
        if (!stmtObj) continue;

        let globalSim = 0;
        if (claimEmb && statementEmbeddings) {
          const stmtEmb = statementEmbeddings.get(sid);
          if (stmtEmb) globalSim = cosineSimilarity(claimEmb, stmtEmb);
        }

        const kept = globalSim >= globalMu;
        candidateStatements.push({
          statementId: sid,
          globalSim,
          kept,
          fromSupporterModel: Array.isArray(claim.supporters)
            ? claim.supporters.includes(stmtObj.modelIndex ?? -1)
            : true,
          paragraphOrigin: pEntry.origin,
          paragraphId: pEntry.paragraphId,
          zone: kept ? 'core' : 'removed',
        });
      }
    }

    const canonicalStatements = candidateStatements.filter((s) => s.zone === 'core');
    const canonicalStatementIds = canonicalStatements.map((s) => s.statementId);
    const removedCount = candidateStatements.length - canonicalStatements.length;

    totalMergedStmts += candidateStatements.length;
    totalKept += canonicalStatements.length;
    totalRemoved += removedCount;

    const compStmtIds = new Set<string>();
    for (const paraId of competitiveParas) {
      const para = paragraphById.get(paraId);
      if (para) for (const sid of para.statementIds) compStmtIds.add(sid);
    }
    for (const s of canonicalStatements) {
      if (compStmtIds.has(s.statementId)) totalInCompetitive++;
      else totalExpanded++;
    }

    // Accumulate ownership inline
    for (const sid of canonicalStatementIds) {
      let owners = ownershipMap.get(sid);
      if (!owners) {
        owners = new Set();
        ownershipMap.set(sid, owners);
      }
      owners.add(claim.id);
    }

    // Density profiling using shared stmtToParagraphId + paragraphById
    const paraStmtCounts = new Map<string, number>();
    for (const sid of canonicalStatementIds) {
      const stmtObj = statementsById.get(sid);
      if (stmtObj?.isTableCell) continue;

      const pid = stmtToParagraphId.get(sid);
      if (pid) paraStmtCounts.set(pid, (paraStmtCounts.get(pid) ?? 0) + 1);
    }

    const paragraphCoverage: ParagraphCoverageEntry[] = [];
    for (const [pid, claimCount] of paraStmtCounts) {
      const para = paragraphById.get(pid);
      if (!para) continue;
      const total = para.statementIds.length;
      paragraphCoverage.push({
        paragraphId: pid,
        modelIndex: para.modelIndex,
        paragraphIndex: para.paragraphIndex,
        totalStatements: total,
        claimStatements: claimCount,
        coverage: total > 0 ? claimCount / total : 0,
      });
    }

    const byModel = new Map<number, ParagraphCoverageEntry[]>();
    for (const pc of paragraphCoverage) {
      let arr = byModel.get(pc.modelIndex);
      if (!arr) {
        arr = [];
        byModel.set(pc.modelIndex, arr);
      }
      arr.push(pc);
    }
    for (const arr of byModel.values()) arr.sort((a, b) => a.paragraphIndex - b.paragraphIndex);

    // Build a paragraph-index → coverage lookup for avgCoverage on statement passages
    const coverageByParagraphId = new Map<string, number>();
    for (const pc of paragraphCoverage) coverageByParagraphId.set(pc.paragraphId, pc.coverage);

    // ── Statement-level passage builder ──────────────────────────────────────────
    // For each model, concatenate canonical statement IDs in (paragraphIndex, sentenceIndex)
    // order. Detect contiguous runs of ≥2 canonical claim statements. Run length is the
    // continuous measurement — no dominance threshold applied here.
    //
    // Paragraph-boundary annotations (boundaryCrossing, paragraphsCrossed, inParagraphPassage)
    // are deliberately omitted in this commit. The substrate (stmtToParagraphId) is already
    // available to add them as a pure annotation pass when they become load-bearing.
    const statementPassages: StatementPassageEntry[] = [];

    // Group all paragraphs by model, sorted by paragraphIndex
    const parasByModel = new Map<number, typeof shadowParagraphs[number][]>();
    for (const para of shadowParagraphs) {
      if (peripheralNodeIds.has(para.id)) continue;
      let arr = parasByModel.get(para.modelIndex);
      if (!arr) { arr = []; parasByModel.set(para.modelIndex, arr); }
      arr.push(para);
    }
    for (const arr of parasByModel.values()) arr.sort((a, b) => a.paragraphIndex - b.paragraphIndex);

    // Build the canonical statement set for quick membership test
    const canonicalStmtSet = new Set(canonicalStatementIds);

    for (const [modelIndex, sortedParas] of parasByModel) {
      // Full-sequence scan: walk ALL statements in model order, mark canonical membership
      const allModelStmts: Array<{ sid: string; isCanonical: boolean; paragraphId: string }> = [];
      for (const para of sortedParas) {
        for (const sid of para.statementIds) {
          allModelStmts.push({
            sid,
            isCanonical: canonicalStmtSet.has(sid),
            paragraphId: para.id,
          });
        }
      }

      // Detect contiguous canonical runs (no non-canonical gap allowed)
      let i = 0;
      while (i < allModelStmts.length) {
        if (!allModelStmts[i].isCanonical) { i++; continue; }
        // Start of a canonical run
        const runSids: string[] = [];
        const runParaIds: string[] = [];
        while (i < allModelStmts.length && allModelStmts[i].isCanonical) {
          runSids.push(allModelStmts[i].sid);
          runParaIds.push(allModelStmts[i].paragraphId);
          i++;
        }
        if (runSids.length < 2) continue; // isolated mention — not a passage

        // Compute avgCoverage from spanned paragraphs
        const spannedParaIds = [...new Set(runParaIds)];
        const avgCov = spannedParaIds.length > 0
          ? spannedParaIds.reduce((s, pid) => s + (coverageByParagraphId.get(pid) ?? 0), 0) / spannedParaIds.length
          : 0;

        // paragraph index range (legacy compat fields)
        const paraIndexMap = new Map<string, number>();
        for (const para of sortedParas) paraIndexMap.set(para.id, para.paragraphIndex);
        const spannedParaIndices = spannedParaIds.map(pid => paraIndexMap.get(pid) ?? 0);
        const startParagraphIndex = Math.min(...spannedParaIndices);
        const endParagraphIndex = Math.max(...spannedParaIndices);

        statementPassages.push({
          modelIndex,
          statementIds: runSids,
          statementLength: runSids.length,
          startParagraphIndex,
          endParagraphIndex,
          avgCoverage: avgCov,
          spanParagraphCount: spannedParaIds.length,
        });
      }
    }



    // ── Derived measurements from statement passages ─────────────────────────────
    let maxPassageLength = 0;
    for (const p of statementPassages) {
      if (p.statementLength > maxPassageLength) {
        maxPassageLength = p.statementLength;
      }
    }

    const presenceMass = paragraphCoverage.reduce((s, pc) => s + pc.coverage, 0);
    densityProfiles[claim.id] = {
      claimId: claim.id,
      paragraphCount: paragraphCoverage.length,
      passageCount: statementPassages.length,
      maxPassageLength,
      modelSpread: byModel.size,
      modelsWithPassages: new Set(
        statementPassages.map((p) => p.modelIndex)
      ).size,
      totalClaimStatements: Array.from(paraStmtCounts.values()).reduce((a, b) => a + b, 0),
      presenceMass,
      presenceVector: paragraphCoverage.map((pc) => ({
        paragraphId: pc.paragraphId,
        value: pc.coverage,
      })),
      footprint: emptyClaimFootprintMeasurement(),
      paragraphCoverage,

      statementPassages,
    };

    perClaimMixed[claim.id] = {
      claimId: claim.id,
      ccMu,
      ccSigma,
      ccThreshold,
      mergedParagraphs,
      statements: candidateStatements,
      globalMu,
      removedCount,
      totalCount: candidateStatements.length,
      bothCount,
      competitiveOnlyCount: compOnlyCount,
      claimCentricOnlyCount: ccOnlyCount,
      canonicalStatementIds,
    };

    // Build EnrichedClaim directly — no LinkedClaim intermediate
    const matchedRegionIds = new Set<string>();
    for (const sid of canonicalStatementIds) {
      const pid = stmtToParagraphId.get(sid);
      if (pid) for (const rid of paragraphToRegionIds.get(pid) ?? []) matchedRegionIds.add(rid);
    }

    const supporters = Array.isArray(claim.supporters) ? claim.supporters : [];
    let provenanceBulk = 0;
    for (const paraId of allParaIds)
      provenanceBulk += normalizedWeights.get(paraId)?.get(claim.id) ?? 0;

    enrichedClaims.push({
      id: claim.id,
      label: claim.label,
      text: claim.text,
      supporters,
      ...(claim.type ? { type: claim.type } : {}),
      ...(claim.role ? { role: claim.role } : {}),
      sourceRegionIds: Array.from(matchedRegionIds).sort(),
      supportRatio: totalModelCount > 0 ? supporters.length / totalModelCount : 0,
      provenanceBulk,
    } as unknown as EnrichedClaim);
  }

  const recoveryRate = totalKept > 0 ? totalInCompetitive / totalKept : 0;
  const expansionRate = totalKept > 0 ? totalExpanded / totalKept : 0;
  const removalRate = totalMergedStmts > 0 ? totalRemoved / totalMergedStmts : 0;

  console.log(
    `[Provenance] MixedProvenance: recovery=${(recoveryRate * 100).toFixed(1)}% expansion=${(expansionRate * 100).toFixed(1)}% removal=${(removalRate * 100).toFixed(1)}%`
  );

  // Exclusivity — single pass now that ownershipMap is complete
  const canonicalSets = new Map<string, Set<string>>();
  const exclusiveIdsMap = new Map<string, string[]>();

  // Build canonical statement IDs per claim for index builder
  const canonicalStatementIds = new Map<string, string[]>();

  for (const [claimId, result] of Object.entries(perClaimMixed)) {
    if (result.canonicalStatementIds) {
      canonicalStatementIds.set(claimId, result.canonicalStatementIds);
    }
  }

  // Log canonical counts
  console.log(
    `[Provenance] Canonical statement counts: ${Array.from(canonicalStatementIds).map(([id, stmts]) => `${id}:stmts=${stmts.length}`).join(', ')}`
  );

  for (const claim of enrichedClaims) {
    const id = String(claim.id);
    const sourceIds = canonicalStatementIds.get(id) ?? [];
    const exclusiveIds: string[] = [];
    for (const sid of sourceIds) {
      const owners = ownershipMap.get(sid);
      if (!owners || owners.size <= 1) exclusiveIds.push(sid);
    }
    canonicalSets.set(id, new Set(sourceIds));
    exclusiveIdsMap.set(id, exclusiveIds);
  }

  const paragraphOrder = new Map<string, number>();
  const paragraphMeta = new Map<string, { modelIndex: number; paragraphIndex: number; totalStatements: number }>();
  for (let i = 0; i < shadowParagraphs.length; i++) {
    paragraphOrder.set(shadowParagraphs[i].id, i);
    paragraphMeta.set(shadowParagraphs[i].id, {
      modelIndex: shadowParagraphs[i].modelIndex,
      paragraphIndex: shadowParagraphs[i].paragraphIndex,
      totalStatements: shadowParagraphs[i].statementIds.filter(
        (sid) => !statementsById.get(sid)?.isTableCell
      ).length,
    });
  }
  for (const claim of claims) {
    const id = String(claim.id);
    const profile = densityProfiles[id];
    if (!profile) continue;
    profile.footprint = computeClaimFootprintMeasurement({
      claimId: id,
      canonicalStatementIds: canonicalStatementIds.get(id) ?? [],
      ownershipMap,
      stmtToParagraphId,
      statementsById,
      paragraphOrder,
      paragraphMeta,
    });
  }

  const claimConcordance = buildClaimConcordance(canonicalSets);

  const allEnvironmentEntries: ClaimParagraphEnvironmentEntry[] = [];
  const statementPassagesByClaim = new Map<string, StatementPassageEntry[]>();
  for (const claim of claims) {
    const id = String(claim.id);
    const profile = densityProfiles[id];
    if (!profile) continue;
    statementPassagesByClaim.set(id, profile.statementPassages);

    const env = computeClaimParagraphEnvironment({
      claimId: id,
      ownershipMap,
      competitivePoolParagraphIds: claimPools.get(id) ?? [],
      paragraphById,
      statementsById,
      stmtToParagraphId,
      paragraphMeta,
      paragraphOrder,
    });
    for (const entry of env.entries) allEnvironmentEntries.push(entry);
  }
  allEnvironmentEntries.sort((a, b) => {
    const ai = paragraphOrder.get(a.paragraphId) ?? Number.MAX_SAFE_INTEGER;
    const bi = paragraphOrder.get(b.paragraphId) ?? Number.MAX_SAFE_INTEGER;
    if (ai !== bi) return ai - bi;
    return a.claimId.localeCompare(b.claimId);
  });
  const claimParagraphEnvironment: ClaimParagraphEnvironmentMeasurement = {
    schemaVersion: 1,
    entries: allEnvironmentEntries,
  };

  const scopeDenominators = buildScopeDenominatorTable({
    shadowStatements,
    shadowParagraphs,
    ownershipMap,
    paragraphToRegionIds,
    statementPassagesByClaim,
  });

  return {
    enrichedClaims,
    mixedProvenance: { perClaim: perClaimMixed, recoveryRate, expansionRate, removalRate },
    ownershipMap,
    claimDensity: {
      profiles: densityProfiles,
      meta: {
        totalParagraphs: shadowParagraphs.length,
        totalModels: totalModelCount,
        processingTimeMs: performance.now() - t0,
      },
    },
    canonicalSets,
    canonicalStatementIds,
    exclusiveIds: exclusiveIdsMap,
    claimEmbeddings,
    competitiveWeights: normalizedWeights,
    competitiveExcess: rawExcess,
    competitiveThresholds: thresholdByParagraph,
    claimConcordance,
    claimParagraphEnvironment,
    scopeDenominators,
  };
}
