import { describe, expect, it, vi } from 'vitest';
import { computeScore } from '../../src/domain/scoring/AuthorityAwareRanking';
import { ConfigSchema } from '../../src/domain/entities/Config';
import { computeMetadataScore, HybridSearchService } from '../../src/application/services/HybridSearchService';
import { graphWalk } from '../../src/domain/retrieval/RelationshipGraphWalk';
import { KnowledgeRelationship } from '../../src/domain/entities/KnowledgeRelationship';

describe('AuthorityAwareRanking', () => {
  it('authoritative bonus compensates for lower BM25 within close range', () => {
    // Score = ftsScore*1000 + metadataScore*10 + confidence + recency + authorityBonus
    // authoritative(0.5, today) = 500 + 0 + 0 + 100 + 200 = 800
    // inferred(0.5, today) = 500 + 0 + 0 + 100 + 100 = 700
    const authoritative = {
      ftsScore: 0.5,
      metadataScore: 0,
      confidence: null,
      updatedAt: Date.now(),
      authorityLevel: 'authoritative',
    };
    const inferred = {
      ftsScore: 0.5,
      metadataScore: 0,
      confidence: null,
      updatedAt: Date.now(),
      authorityLevel: 'inferred',
    };
    expect(computeScore(authoritative)).toBeGreaterThan(computeScore(inferred));
  });

  it('honours a configured authority bonus map', () => {
    const legacy = {
      ftsScore: 0,
      metadataScore: 0,
      confidence: 0,
      updatedAt: 1_000_000,
      authorityLevel: 'legacy'
    };
    vi.spyOn(Date, 'now').mockReturnValue(legacy.updatedAt);
    try {
      expect(computeScore(legacy, { legacy: 500 }) - computeScore(legacy)).toBe(490);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('applies a configured bonus to a persisted authority level', () => {
    const definitive = {
      ftsScore: 0,
      metadataScore: 0,
      confidence: 0,
      updatedAt: 1_000_000,
      authorityLevel: 'definitive'
    };
    vi.spyOn(Date, 'now').mockReturnValue(definitive.updatedAt);
    try {
      // Default definitive bonus is 200, so a configured 500 adds 300.
      expect(computeScore(definitive, { definitive: 500 }) - computeScore(definitive)).toBe(300);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('higher BM25 score increases composite score', () => {
    const high = computeScore({ ftsScore: 1, metadataScore: 0, confidence: null, updatedAt: Date.now(), authorityLevel: 'inferred' });
    const low = computeScore({ ftsScore: 0, metadataScore: 0, confidence: null, updatedAt: Date.now(), authorityLevel: 'inferred' });
    expect(high).toBeGreaterThan(low);
  });

  it('recency penalty reduces score for older results', () => {
    const recent = computeScore({ ftsScore: 0, metadataScore: 0, confidence: null, updatedAt: Date.now(), authorityLevel: 'inferred' });
    const old = computeScore({ ftsScore: 0, metadataScore: 0, confidence: null, updatedAt: Date.now() - 86400000 * 200, authorityLevel: 'inferred' });
    expect(recent).toBeGreaterThan(old);
  });
});

describe('retrieval authority config', () => {
  it('keys bonuses by the persisted authority levels', () => {
    const parsed = ConfigSchema.parse({ retrieval: { authorityBonus: { definitive: 500 } } });

    expect(parsed.retrieval.authorityBonus).toEqual({
      definitive: 500,
      validated: 150,
      provisional: 50,
      deprecated: 0
    });
  });

  it('ignores the old pre-persistence bonus keys', () => {
    const parsed = ConfigSchema.parse({ retrieval: { authorityBonus: { authoritative: 999 } } });

    expect(parsed.retrieval.authorityBonus.definitive).toBe(200);
  });
});

describe('computeMetadataScore', () => {
  it('returns 100 for exact match', () => {
    expect(computeMetadataScore('decision', 'decision')).toBe(100);
  });

  it('returns 80 for substring match', () => {
    expect(computeMetadataScore('architecture_decision', 'architecture')).toBe(80);
  });

  it('returns 0 for no match', () => {
    expect(computeMetadataScore('decision', 'testing')).toBe(0);
  });
});

describe('RelationshipGraphWalk', () => {
  const relationships: KnowledgeRelationship[] = [
    { id: 'r1', projectId: 'p1', sourceId: 'a', targetId: 'b', relType: 'depends_on', createdAt: 1 },
    { id: 'r2', projectId: 'p1', sourceId: 'b', targetId: 'c', relType: 'refines', createdAt: 2 },
    { id: 'r3', projectId: 'p1', sourceId: 'a', targetId: 'd', relType: 'related_to', createdAt: 3 },
  ];

  function getRels(id: string): KnowledgeRelationship[] {
    return relationships.filter(r => r.sourceId === id || r.targetId === id);
  }

  it('walks one level by default', () => {
    const seeds = [{ id: 'a', score: 100 }];
    const result = graphWalk(seeds, getRels);
    expect(result.has('a')).toBe(true);
    expect(result.has('b')).toBe(true);
    expect(result.has('d')).toBe(true);
    expect(result.size).toBe(3);
  });

  it('walks multiple levels with maxDepth', () => {
    const seeds = [{ id: 'a', score: 100 }];
    const result = graphWalk(seeds, getRels, { maxDepth: 2, decayFactor: 0.5 });
    expect(result.has('c')).toBe(true);
    expect(result.get('c')!.depth).toBe(2);
  });

  it('applies decay factor to expanded nodes', () => {
    const seeds = [{ id: 'a', score: 100 }];
    const result = graphWalk(seeds, getRels, { maxDepth: 1, decayFactor: 0.5 });
    // b and d should have score = 100 * 0.5 = 50
    expect(result.get('b')!.score).toBe(50);
    expect(result.get('d')!.score).toBe(50);
  });

  it('prevents infinite loops via visited-set', () => {
    const cyclicRels: KnowledgeRelationship[] = [
      { id: 'r1', projectId: 'p1', sourceId: 'a', targetId: 'b', relType: 'depends_on', createdAt: 1 },
      { id: 'r2', projectId: 'p1', sourceId: 'b', targetId: 'a', relType: 'related_to', createdAt: 2 },
    ];
    const seeds = [{ id: 'a', score: 100 }];
    const result = graphWalk(seeds, (id) => cyclicRels.filter(r => r.sourceId === id || r.targetId === id), { maxDepth: 3, decayFactor: 0.5 });
    expect(result.has('a')).toBe(true);
    expect(result.has('b')).toBe(true);
    expect(result.size).toBe(2);
  });

  it('handles empty seed list', () => {
    const result = graphWalk([], getRels);
    expect(result.size).toBe(0);
  });
});

describe('HybridSearchService token-conscious projection', () => {
  const object: any = {
    id: 'k1',
    projectId: 'p1',
    knowledgeType: 'decision',
    title: 'Storage decision',
    content: 'Substantial body. '.repeat(40),
    summary: null,
    authorityLevel: 'definitive',
    confidence: 90,
    freshnessStatus: 'current',
    scopeLevel: 'project',
    hash: 'hash-k1',
    createdAt: 1,
    updatedAt: Date.now(),
    tags: [],
    relationships: [],
    score: 1
  };
  const service = new HybridSearchService(
    { search: () => [object], findById: () => object } as any,
    { listForSource: () => [] } as any
  );

  it('omits content and hash by default', () => {
    const [result] = service.search({ query: 'storage', projectId: 'p1' }).results;
    expect(result.content).toBe('');
    expect(result.hash).toBe('OMITTED');
  });

  it('returns full objects when includeContent is set', () => {
    const [result] = service.search({ query: 'storage', projectId: 'p1', includeContent: true }).results;
    expect(result.content).toBe(object.content);
    expect(result.hash).toBe('hash-k1');
  });

  it('uses the workspace retrieval config instead of the hard-coded defaults', () => {
    const searches: any[] = [];
    const configured = new HybridSearchService(
      {
        search: (opts: any) => { searches.push(opts); return [object]; },
        findById: () => object
      } as any,
      { listForSource: () => { throw new Error('relationship expansion must stay off at level 0'); } } as any,
      () => ({
        ftsEnabled: false,
        maxResults: 1,
        defaultLimit: 1,
        relationshipExpansionLevels: 0,
        authorityBonus: { definitive: 200, validated: 150, provisional: 50, deprecated: 0 }
      })
    );

    const response = configured.search({ query: 'storage', projectId: 'p1' });

    expect(response.results).toHaveLength(1);
    expect(searches[0]).toMatchObject({ ftsEnabled: false, limit: 2 });
  });
});
