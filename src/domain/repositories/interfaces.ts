import { IndexingRun } from '../entities/IndexingRun';
import { MemoryEntry, MemoryEntryInput } from '../entities/MemoryEntry';
import { Project } from '../entities/Project';
import { ProjectSummary, ProjectSummaryInput } from '../entities/ProjectSummary';
import { Relationship, RelationshipInput } from '../entities/Relationship';
import { SourceDocument } from '../entities/SourceDocument';
import { Tag } from '../entities/Tag';
import { Config } from '../entities/Config';

export interface ITransactionRunner {
  run<T>(work: () => T): T;
}

export interface IProjectRepository {
  findByRootPath(rootPath: string): Project | null;
  upsertByRootPath(rootPath: string, name: string): Project;
  findById(projectId: string): Project | null;
  clearProjectData(projectId: string): void;
}

export interface IProjectSummaryRepository {
  findByProjectId(projectId: string): ProjectSummary | null;
  upsert(projectId: string, input: ProjectSummaryInput): ProjectSummary;
}

export interface MemorySearchOptions {
  query?: string;
  category?: string;
  tags?: string[];
  tagOperator?: 'AND' | 'OR';
  projectId?: string | null; // null/empty means cross-project
  minConfidence?: number | null;
  source?: string | null;
  includeContent?: boolean;
  limit?: number;
}

export interface IMemoryEntryRepository {
  findById(entryId: string): MemoryEntry | null;
  listByProject(projectId: string): MemoryEntry[];
  /** Overwrite an existing entry by ID or insert a new one. Used for backup restoration. */
  restore(entry: MemoryEntry): void;
  create(input: MemoryEntryInput, sourceDocumentId?: string | null): MemoryEntry;
  update(
    entryId: string,
    input: Partial<{
      title: string;
      content: string;
      category: string;
      source: string;
      confidence: number | null;
      relatedFiles: string[] | null;
      summary: string | null;
    }>
  ): MemoryEntry | null;
  softDelete(entryId: string): boolean;
  search(options: MemorySearchOptions): Array<MemoryEntry & { tags: string[]; relationships: Relationship[]; score: number }>;
  findByProjectAndHash(projectId: string, contentHash: string, category: string): MemoryEntry | null;
  listAllCategories(projectId?: string): string[];
  refreshSearchIndex(entryId: string): void;
}

export interface ITagRepository {
  listForEntry(entryId: string): Tag[];
  replaceEntryTags(entryId: string, tagNames: string[]): Tag[];
  listAllTags(projectId?: string): string[];
}

export interface IRelationshipRepository {
  listForSourceEntry(entryId: string): Relationship[];
  upsert(projectId: string, sourceEntryId: string, relationship: RelationshipInput): Relationship;
}

export interface ISourceDocumentRepository {
  findById(id: string): SourceDocument | null;
  upsert(projectId: string, path: string, checksum: string, lastIndexedAt?: number | null): SourceDocument;
  findByProjectAndPath(projectId: string, path: string): SourceDocument | null;
  listByProject(projectId: string): SourceDocument[];
}

export interface IIndexingRunRepository {
  createRun(projectId: string, schemaVersion: string, sourceCount?: number): IndexingRun;
  finishRun(runId: string, status: IndexingRun['status'], entryCount: number, errorMessage?: string | null): void;
}

export interface IArtifactReader {
  read(workspaceRoot: string, artifactPath: string): { relativePath: string; content: string };
}

export interface ISecretScanner {
  redact(value: string): string;
}

export interface IPathSanitizer {
  resolveRoot(workspaceRoot: string): string;
}

export interface ICaptureDeduplicationGuard {
  signature(input: { title: string; content: string; category: string }): string;
}

export interface IConfigService {
  getConfig(): Config;
  setConfig(config: Partial<Config>): Config;
  resetConfig(): Config;
}

// Knowledge Object Domain (Epic 2)

import { KnowledgeObject, KnowledgeObjectInput } from '../entities/KnowledgeObject';
import { KnowledgeRelationship, KnowledgeRelationshipInput } from '../entities/KnowledgeRelationship';
import { AuthorityChain, AuthorityChainInput } from '../entities/AuthorityChain';

export interface KnowledgeSearchOptions {
  query?: string;
  projectId?: string;
  knowledgeType?: string;
  authorityLevel?: string;
  minConfidence?: number | null;
  includeContent?: boolean;
  limit?: number;
  /** Set to false to skip the FTS index and use the LIKE fallback. */
  ftsEnabled?: boolean;
}

export interface IKnowledgeObjectRepository {
  findById(id: string): KnowledgeObject | null;
  listByProject(projectId: string): KnowledgeObject[];
  create(input: KnowledgeObjectInput, sourceDocumentId?: string | null): KnowledgeObject;
  update(id: string, input: Partial<{
    title: string;
    content: string;
    knowledgeType: string;
    summary: string | null;
    authorityLevel: string;
    authoritySource: string | null;
    confidence: number | null;
    freshnessStatus: string;
    scopeLevel: string;
    scopeProjects: string | null;
    scopePaths: string | null;
    captureMethod: string;
    captureTool: string;
    extractionRule: string | null;
  }>): KnowledgeObject | null;
  softDelete(id: string): boolean;
  findByHash(projectId: string, hash: string): KnowledgeObject | null;
  search(options: KnowledgeSearchOptions): Array<KnowledgeObject & { tags: string[]; relationships: KnowledgeRelationship[]; score: number }>;
  refreshFtsIndex(id: string): void;
}

export interface IKnowledgeRelationshipRepository {
  listForSource(sourceId: string): KnowledgeRelationship[];
  upsert(projectId: string, sourceId: string, input: KnowledgeRelationshipInput): KnowledgeRelationship;
}

export interface IAuthorityChainRepository {
  listForKnowledge(objectId: string): AuthorityChain[];
  append(projectId: string, input: AuthorityChainInput): AuthorityChain;
}
