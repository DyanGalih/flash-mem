import * as fs from 'fs-extra';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SchemaMigrationService } from '../../src/application/services/SchemaMigrationService';
import { createDatabaseConnection } from '../../src/infrastructure/database/connection';

describe('SchemaMigrationService', () => {
  let db: any;
  const testDbFile = path.resolve(__dirname, 'schema-migration-workspace', 'flashmem.sqlite');

  beforeEach(() => {
    fs.removeSync(path.dirname(testDbFile));
  });

  afterEach(() => {
    if (db) {
      db.close();
    }
    fs.removeSync(path.dirname(testDbFile));
  });

  it('ensures the current schema version is stored and readable', () => {
    db = createDatabaseConnection(testDbFile);
    const service = new SchemaMigrationService(db);

    expect(service.ensureCurrentSchema()).toBe('2.0.0');
    expect(service.currentVersion()).toBe('2.0.0');
  });

  it('preserves pre-existing legacy tables during schema initialization', () => {
    db = createDatabaseConnection(testDbFile);
    db.exec(`
      CREATE TABLE entries (id TEXT PRIMARY KEY, title TEXT);
      INSERT INTO entries (id, title) VALUES ('legacy-entry', 'Legacy entry');
      CREATE TABLE entries_tags (entry_id TEXT, tag_id TEXT);
      INSERT INTO entries_tags (entry_id, tag_id) VALUES ('legacy-entry', 'legacy-tag');
      CREATE TABLE memory_entries_view (id TEXT PRIMARY KEY);
      INSERT INTO memory_entries_view (id) VALUES ('legacy-view-row');
    `);

    const service = new SchemaMigrationService(db);
    expect(service.ensureCurrentSchema()).toBe('2.0.0');

    expect(db.prepare(`SELECT type FROM sqlite_master WHERE name = 'entries'`).get()).toEqual({ type: 'table' });
    expect(db.prepare(`SELECT title FROM entries WHERE id = 'legacy-entry'`).get()).toEqual({ title: 'Legacy entry' });
    expect(db.prepare(`SELECT type FROM sqlite_master WHERE name = 'entries_tags'`).get()).toEqual({ type: 'table' });
    expect(db.prepare(`SELECT tag_id FROM entries_tags WHERE entry_id = 'legacy-entry'`).get()).toEqual({ tag_id: 'legacy-tag' });
    expect(db.prepare(`SELECT type FROM sqlite_master WHERE name = 'memory_entries_view'`).get()).toEqual({ type: 'table' });
    expect(db.prepare(`SELECT id FROM memory_entries_view`).get()).toEqual({ id: 'legacy-view-row' });
  });
});
