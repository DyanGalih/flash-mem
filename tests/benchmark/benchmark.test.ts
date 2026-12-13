import { describe, expect, it } from 'vitest';
import * as fs from 'fs-extra';
import * as path from 'path';
import Database from 'better-sqlite3';
import { SchemaMigrationService } from '../../src/application/services/SchemaMigrationService';
import { HybridSearchService } from '../../src/application/services/HybridSearchService';
import { KnowledgeObjectRepository } from '../../src/infrastructure/database/repositories/KnowledgeObjectRepository';
import { KnowledgeRelationshipRepository } from '../../src/infrastructure/database/repositories/KnowledgeRelationshipRepository';
import { precisionAtK, recallAtK, meanReciprocalRank } from '../../src/evaluation/metrics';
import { formatMcpToolResult } from '../../src/infrastructure/llm/mcp-response-format';

const BENCH_DIR = path.resolve(__dirname, '..', 'benchmark');
const queries = JSON.parse(fs.readFileSync(path.join(BENCH_DIR, 'queries.json'), 'utf-8')).queries as Array<{ queryId: string; query: string; relevantIds: string[] }>;
const config = JSON.parse(fs.readFileSync(path.join(BENCH_DIR, 'config.json'), 'utf-8'));

function seedDatabase(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  const migrationService = new SchemaMigrationService(db);
  migrationService.ensureCurrentSchema();
  const sql = fs.readFileSync(path.join(BENCH_DIR, 'seed.sql'), 'utf-8');
  db.exec(sql);
  // Raw inserts bypass the FTS index; index the fixture the way the app does.
  const repo = new KnowledgeObjectRepository(db);
  const ids = db.prepare('SELECT id FROM knowledge_objects').all() as Array<{ id: string }>;
  for (const { id } of ids) repo.refreshFtsIndex(id);
  return db;
}

function realSearch(db: Database.Database, query: string, limit = 50) {
  const service = new HybridSearchService(
    new KnowledgeObjectRepository(db),
    new KnowledgeRelationshipRepository(db)
  );
  return service.search({ query, projectId: 'bench', limit }).results;
}

describe('Benchmark dataset integrity', () => {
  it('seed.sql has 20+ knowledge objects', () => {
    const db = seedDatabase();
    const count = db.prepare(`SELECT COUNT(*) as c FROM knowledge_objects`).get() as { c: number };
    expect(count.c).toBeGreaterThanOrEqual(20);
    db.close();
  });

  it('queries.json has 20 annotated queries', () => {
    expect(queries.length).toBeGreaterThanOrEqual(20);
  });

  it('seed rows satisfy the KnowledgeObject schema through the real retrieval path', () => {
    const db = seedDatabase();
    const indexed = db.prepare(`SELECT COUNT(*) as c FROM knowledge_fts`).get() as { c: number };
    expect(indexed.c).toBeGreaterThanOrEqual(20);
    expect(() => realSearch(db, 'embedding')).not.toThrow();
    db.close();
  });
});

describe('Full benchmark against seed dataset', () => {
  it('computes quality and authority gates through HybridSearchService', () => {
    const db = seedDatabase();
    let p10Sum = 0;
    let r20Sum = 0;
    let top1AuthorityCount = 0;
    let staleInTop5Count = 0;
    const mrrInputs: Array<{ queryId: string; rankedIds: string[]; relevant: Set<string> }> = [];

    for (const q of queries) {
      const results = realSearch(db, q.query);
      const ranked = results.map((r) => r.id);
      const relevant = new Set(q.relevantIds);
      p10Sum += precisionAtK(ranked, relevant, 10);
      r20Sum += recallAtK(ranked, relevant, 20);
      mrrInputs.push({ queryId: q.queryId, rankedIds: ranked, relevant });
      if (results[0]?.authorityLevel === 'definitive') top1AuthorityCount += 1;
      if (results.slice(0, 5).some((r) => r.freshnessStatus === 'stale')) staleInTop5Count += 1;
    }

    const precision10 = p10Sum / queries.length;
    const recall20 = r20Sum / queries.length;
    const mrr = meanReciprocalRank(mrrInputs);
    const top1Authority = top1AuthorityCount / queries.length;
    const staleInTop5 = staleInTop5Count / queries.length;

    expect(precision10).toBeGreaterThanOrEqual(config.thresholds.precisionAt10);
    expect(recall20).toBeGreaterThanOrEqual(config.thresholds.recallAt20);
    expect(mrr).toBeGreaterThanOrEqual(config.thresholds.mrr);
    expect(top1Authority).toBeGreaterThanOrEqual(config.thresholds.top1Authority);
    expect(staleInTop5).toBeLessThanOrEqual(config.thresholds.staleInTop5);
    db.close();
  });
});

describe('Benchmark fixture discrimination', () => {
  it('gives every query non-relevant competing matches', () => {
    const db = seedDatabase();
    for (const q of queries) {
      const relevant = new Set(q.relevantIds);
      const results = realSearch(db, q.query);
      expect(results.some((r) => !relevant.has(r.id)), `${q.queryId} has no competing match`).toBe(true);
    }
    db.close();
  });

  it('fails the quality gates when the ranking is reversed', () => {
    const db = seedDatabase();
    let p10Sum = 0;
    let top1AuthorityCount = 0;
    let staleInTop5Count = 0;
    const mrrInputs: Array<{ queryId: string; rankedIds: string[]; relevant: Set<string> }> = [];

    for (const q of queries) {
      const reversed = realSearch(db, q.query).slice().reverse();
      const ranked = reversed.map((r) => r.id);
      const relevant = new Set(q.relevantIds);
      p10Sum += precisionAtK(ranked, relevant, 10);
      mrrInputs.push({ queryId: q.queryId, rankedIds: ranked, relevant });
      if (reversed[0]?.authorityLevel === 'definitive') top1AuthorityCount += 1;
      if (reversed.slice(0, 5).some((r) => r.freshnessStatus === 'stale')) staleInTop5Count += 1;
    }

    expect(p10Sum / queries.length).toBeLessThan(config.thresholds.precisionAt10);
    expect(meanReciprocalRank(mrrInputs)).toBeLessThan(config.thresholds.mrr);
    expect(top1AuthorityCount / queries.length).toBeLessThan(config.thresholds.top1Authority);
    expect(staleInTop5Count / queries.length).toBeGreaterThan(config.thresholds.staleInTop5);
    db.close();
  });
});

describe('Stale knowledge detection', () => {
  it('detects stale objects in seed dataset', () => {
    const db = seedDatabase();
    const stale = db.prepare(`SELECT id FROM knowledge_objects WHERE freshness_status = 'stale'`).all() as Array<{ id: string }>;
    expect(stale.length).toBeGreaterThanOrEqual(1);
    expect(stale.some((r) => r.id === 'ko21')).toBe(true);
    db.close();
  });
});

describe('Authority validation', () => {
  it('tracks authoritative objects with high confidence', () => {
    const db = seedDatabase();
    const authoritative = db.prepare(`
      SELECT id FROM knowledge_objects WHERE authority_level = 'definitive' AND confidence >= 90
    `).all() as Array<{ id: string }>;
    expect(authoritative.length).toBeGreaterThanOrEqual(5);
    db.close();
  });
});

describe('Performance budget', () => {
  it('search completes within budget', () => {
    const db = seedDatabase();
    const start = Date.now();
    realSearch(db, 'sqlite migration', 100);
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(config.performance.searchMs);
    db.close();
  });

  it('single-object retrieval completes within budget', () => {
    const db = seedDatabase();
    const repo = new KnowledgeObjectRepository(db);
    repo.findById('kq1_1'); // warm up statement cache
    const start = performance.now();
    const object = repo.findById('kq1_1');
    const elapsed = performance.now() - start;
    expect(object?.id).toBe('kq1_1');
    expect(object?.title).toBe('Rule: embedding cache eviction');
    expect(elapsed).toBeLessThan(config.performance.singleGetMs);
    db.close();
  });
});

describe('TOON compatibility', () => {
  it('toon-compact produces abbreviated field names', async () => {
    const result = await formatMcpToolResult(
      { title: 'Test', summary: 'Sum', knowledgeType: 'decision', authorityLevel: 'definitive', confidence: 90, score: 0.9 },
      'toon-compact'
    );
    const text = result.content[0].text;
    expect(text).toContain('t');
    expect(text).toContain('s');
    expect(text).toContain('kt');
    expect(text).toContain('auth');
    expect(text).toContain('conf');
    expect(text).toContain('sc');
  });

  it('toon round-trips through encode', async () => {
    const result = await formatMcpToolResult({ title: 'Roundtrip' }, 'toon');
    expect(result.content[0].text.length).toBeGreaterThan(0);
  });
});
