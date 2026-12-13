import { KnowledgeObject, KnowledgeObjectInput } from '../../domain/entities/KnowledgeObject';
import { IAuthorityChainRepository, IKnowledgeObjectRepository, IKnowledgeRelationshipRepository, ITransactionRunner } from '../../domain/repositories/interfaces';
import { SecretScanner } from '../../infrastructure/safety/SecretScanner';

export class KnowledgeService {
  constructor(
    private readonly knowledgeRepo: IKnowledgeObjectRepository,
    private readonly relationshipRepo: IKnowledgeRelationshipRepository,
    private readonly authorityRepo: IAuthorityChainRepository,
    private readonly transactionRunner: ITransactionRunner
  ) { }

  create(input: KnowledgeObjectInput, sourceDocumentId: string | null = null): KnowledgeObject | null {
    return this.transactionRunner.run(() => {
      const redacted: KnowledgeObjectInput = {
        ...KnowledgeService.redact(input),
        ...(input.tags ? { tags: input.tags.map((tag) => SecretScanner.redact(tag)) } : {})
      };
      // The schema trims what it stores, so the dedup hash must use the trimmed values too.
      const sanitized: KnowledgeObjectInput = {
        ...redacted,
        title: redacted.title.trim(),
        content: redacted.content.trim(),
        ...(typeof redacted.summary === 'string' ? { summary: redacted.summary.trim() } : {})
      };
      const hash = this.knowledgeHash(sanitized);
      const existing = this.knowledgeRepo.findByHash(sanitized.projectId, hash);
      if (existing) {
        return null;
      }

      return this.knowledgeRepo.create(sanitized, sourceDocumentId);
    });
  }

  get(id: string): KnowledgeObject | null {
    return this.knowledgeRepo.findById(id);
  }

  update(
    id: string,
    input: Partial<{
      title: string; content: string; knowledgeType: string;
      summary: string | null; authorityLevel: string;
      authoritySource: string | null; confidence: number | null;
      freshnessStatus: string; scopeLevel: string;
      scopeProjects: string | null; scopePaths: string | null;
      captureMethod: string; captureTool: string;
      extractionRule: string | null;
    }>,
    changeReason: string,
    changedBy?: string
  ): KnowledgeObject | null {
    return this.transactionRunner.run(() => {
      const existing = this.knowledgeRepo.findById(id);
      if (!existing || (existing.deletedAt !== null && existing.deletedAt !== undefined)) return null;

      this.authorityRepo.append(existing.projectId, {
        objectId: id,
        previousHash: existing.hash,
        changeReason: SecretScanner.redact(changeReason),
        ...(changedBy === undefined ? {} : { changedBy: SecretScanner.redact(changedBy) })
      });

      return this.knowledgeRepo.update(id, KnowledgeService.redact(input));
    });
  }

  softDelete(id: string): boolean {
    return this.knowledgeRepo.softDelete(id);
  }

  listByProject(projectId: string): KnowledgeObject[] {
    return this.knowledgeRepo.listByProject(projectId);
  }

  /**
   * Applies the existing secret-redaction policy at the knowledge write boundary. The scanner is
   * idempotent, so values already redacted by capture pass through unchanged.
   */
  private static redact<T extends {
    title?: string; content?: string; summary?: string | null;
    authoritySource?: string | null; scopeProjects?: string | null; scopePaths?: string | null;
    captureMethod?: string; captureTool?: string; extractionRule?: string | null;
  }>(input: T): T {
    return {
      ...input,
      ...(input.title !== undefined ? { title: SecretScanner.redact(input.title) } : {}),
      ...(input.content !== undefined ? { content: SecretScanner.redact(input.content) } : {}),
      ...(typeof input.summary === 'string' ? { summary: SecretScanner.redact(input.summary) } : {}),
      ...(typeof input.authoritySource === 'string' ? { authoritySource: SecretScanner.redact(input.authoritySource) } : {}),
      ...(typeof input.scopeProjects === 'string' ? { scopeProjects: SecretScanner.redact(input.scopeProjects) } : {}),
      ...(typeof input.scopePaths === 'string' ? { scopePaths: SecretScanner.redact(input.scopePaths) } : {}),
      ...(input.captureMethod !== undefined ? { captureMethod: SecretScanner.redact(input.captureMethod) } : {}),
      ...(input.captureTool !== undefined ? { captureTool: SecretScanner.redact(input.captureTool) } : {}),
      ...(typeof input.extractionRule === 'string' ? { extractionRule: SecretScanner.redact(input.extractionRule) } : {})
    };
  }

  private knowledgeHash(input: KnowledgeObjectInput): string {
    const { createHash } = require('node:crypto') as typeof import('node:crypto');
    return createHash('sha256')
      .update(JSON.stringify([input.knowledgeType, input.title, input.content, input.authorityLevel ?? 'provisional']))
      .digest('hex');
  }
}
