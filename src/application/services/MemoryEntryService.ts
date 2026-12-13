import { createHash } from 'node:crypto';
import * as path from 'path';
import { MemoryEntryInput } from '../../domain/entities/MemoryEntry';
import { Project } from '../../domain/entities/Project';
import { RelationshipInput } from '../../domain/entities/Relationship';
import {
  IMemoryEntryRepository,
  IProjectRepository,
  IRelationshipRepository,
  ISourceDocumentRepository,
  ITagRepository,
  ITransactionRunner
} from '../../domain/repositories/interfaces';
import { now } from '../../infrastructure/database/helpers';
import { IndexingInputGuard } from '../../infrastructure/safety/IndexingInputGuard';
import { PathSanitizer } from '../../infrastructure/safety/PathSanitizer';
import { SecretScanner } from '../../infrastructure/safety/SecretScanner';
import { BackgroundMarkdownExportScheduler } from './BackgroundMarkdownExportScheduler';

export class MemoryEntryService {
  private readonly indexingInputGuard: IndexingInputGuard;

  constructor(
    private readonly projectRepository: IProjectRepository,
    private readonly memoryEntryRepository: IMemoryEntryRepository,
    private readonly tagRepository: ITagRepository,
    private readonly relationshipRepository: IRelationshipRepository,
    private readonly sourceDocumentRepository: ISourceDocumentRepository,
    private readonly transactionRunner: ITransactionRunner,
    private readonly exportScheduler?: BackgroundMarkdownExportScheduler
  ) {
    this.indexingInputGuard = new IndexingInputGuard();
  }

  public createMemoryEntry(
    input: MemoryEntryInput & { projectId?: string; rootPath?: string; projectName?: string },
    options: { transactional?: boolean } = {}
  ) {
    const project = this.resolveProject(input);

    if (input.relatedFiles) {
      const resolvedRoot = PathSanitizer.resolveRoot(project.rootPath);
      for (const file of input.relatedFiles) {
        const absoluteFilePath = path.resolve(resolvedRoot, file);
        if (!PathSanitizer.isWithinRoot(resolvedRoot, absoluteFilePath)) {
          throw new Error(`Directory traversal detected in related file path: "${file}"`);
        }
      }
    }

    const normalizedSourceDocumentPath = input.sourceDocumentPath
      ? this.indexingInputGuard.normalizeSourcePath(project.rootPath, input.sourceDocumentPath)
      : undefined;
    const redactedInput = this.redactInput({
      ...input,
      sourceDocumentPath: normalizedSourceDocumentPath
    });
    const redactedTitle = redactedInput.title!;
    const redactedContent = redactedInput.content!;
    const summaryVal = redactedInput.summary !== undefined && redactedInput.summary !== null
      ? redactedInput.summary
      : MemoryEntryService.extractSummary(redactedContent);

    const work = () => {
      const sourceDocumentId = this.resolveSourceDocumentId(project, redactedInput as MemoryEntryInput);
      const entry = this.memoryEntryRepository.create({
        projectId: project.id,
        title: redactedTitle,
        content: redactedContent,
        category: redactedInput.category!,
        source: redactedInput.source!,
        confidence: redactedInput.confidence,
        summary: summaryVal,
        relatedFiles: redactedInput.relatedFiles,
        tags: redactedInput.tags ?? [],
        sourceDocumentPath: redactedInput.sourceDocumentPath,
        sourceChecksum: redactedInput.sourceChecksum,
        relationships: redactedInput.relationships ?? []
      }, sourceDocumentId);

      this.tagRepository.replaceEntryTags(entry.id, redactedInput.tags ?? []);
      for (const relationship of redactedInput.relationships ?? []) {
        this.relationshipRepository.upsert(project.id, entry.id, relationship);
      }

      this.memoryEntryRepository.refreshSearchIndex(entry.id);

      return this.memoryEntryRepository.findById(entry.id);
    };

    const result = options.transactional === false
      ? work()
      : this.transactionRunner.run(work);

    this.exportScheduler?.schedule(project.rootPath);

    return result;
  }

  public updateMemoryEntry(entryId: string, input: Partial<MemoryEntryInput> & { tags?: string[]; relationships?: RelationshipInput[] }) {
    const existing = this.memoryEntryRepository.findById(entryId);
    if (!existing) {
      return null;
    }

    if (input.relatedFiles) {
      const project = this.projectRepository.findById(existing.projectId);
      if (project) {
        const resolvedRoot = PathSanitizer.resolveRoot(project.rootPath);
        for (const file of input.relatedFiles) {
          const absoluteFilePath = path.resolve(resolvedRoot, file);
          if (!PathSanitizer.isWithinRoot(resolvedRoot, absoluteFilePath)) {
            throw new Error(`Directory traversal detected in related file path: "${file}"`);
          }
        }
      }
    }

    const redactedInput = this.redactInput(input);
    const redactedTitle = redactedInput.title;
    const redactedContent = redactedInput.content;

    let redactedSummary: string | undefined | null = undefined;
    if (redactedInput.summary !== undefined) {
      redactedSummary = redactedInput.summary !== null ? redactedInput.summary : null;
    } else if (redactedContent !== undefined) {
      redactedSummary = MemoryEntryService.extractSummary(redactedContent);
    }

    const result = this.transactionRunner.run(() => {
      const updated = this.memoryEntryRepository.update(entryId, {
        title: redactedTitle,
        content: redactedContent,
        category: redactedInput.category,
        source: redactedInput.source,
        confidence: redactedInput.confidence,
        relatedFiles: redactedInput.relatedFiles,
        summary: redactedSummary
      });

      if (!updated) {
        return null;
      }

      if (redactedInput.tags) {
        this.tagRepository.replaceEntryTags(entryId, redactedInput.tags);
      }

      this.memoryEntryRepository.refreshSearchIndex(entryId);

      if (redactedInput.relationships) {
        for (const relationship of redactedInput.relationships) {
          this.relationshipRepository.upsert(existing.projectId, entryId, relationship);
        }
      }

      return this.memoryEntryRepository.findById(entryId);
    });

    const project = this.projectRepository.findById(existing.projectId);
    if (project) {
      this.exportScheduler?.schedule(project.rootPath);
    }

    return result;
  }

  private redactInput<T extends Partial<MemoryEntryInput> & { relatedFiles?: string[] | null }>(input: T): T {
    return {
      ...input,
      title: input.title === undefined ? undefined : SecretScanner.redact(input.title),
      content: input.content === undefined ? undefined : SecretScanner.redact(input.content),
      source: input.source === undefined ? undefined : SecretScanner.redact(input.source),
      summary: input.summary === undefined || input.summary === null
        ? input.summary
        : SecretScanner.redact(input.summary),
      tags: input.tags?.map((tag) => SecretScanner.redact(tag)),
      relatedFiles: input.relatedFiles === null
        ? null
        : input.relatedFiles?.map((file) => SecretScanner.redact(file)),
      sourceDocumentPath: input.sourceDocumentPath === undefined
        ? undefined
        : SecretScanner.redact(input.sourceDocumentPath),
      sourceChecksum: input.sourceChecksum === undefined
        ? undefined
        : SecretScanner.redact(input.sourceChecksum),
      relationships: input.relationships?.map((relationship) => ({
        ...relationship,
        relationshipType: SecretScanner.redact(relationship.relationshipType)
      }))
    };
  }

  public deleteMemoryEntry(entryId: string): boolean {
    const existing = this.memoryEntryRepository.findById(entryId);
    if (!existing) {
      return false;
    }

    const deleted = this.transactionRunner.run(() => this.memoryEntryRepository.softDelete(entryId));
    if (deleted) {
      const project = this.projectRepository.findById(existing.projectId);
      if (project) {
        this.exportScheduler?.schedule(project.rootPath);
      }
    }

    return deleted;
  }

  public createProject(rootPath: string, projectName: string) {
    return this.projectRepository.upsertByRootPath(rootPath, projectName);
  }

  private resolveProject(input: { projectId?: string; rootPath?: string; projectName?: string; tags?: string[] }): Project {
    if (input.projectId) {
      const existing = this.projectRepository.findById(input.projectId);
      if (!existing) {
        throw new Error(`Unknown project "${input.projectId}"`);
      }
      return existing;
    }

    if (!input.rootPath) {
      throw new Error('projectId or rootPath is required to create memory entries');
    }

    return this.projectRepository.upsertByRootPath(
      input.rootPath,
      input.projectName ?? 'flash-mem-project'
    );
  }

  private resolveSourceDocumentId(project: Project, input: MemoryEntryInput): string | null {
    if (!input.sourceDocumentPath) {
      return null;
    }

    const normalizedSourcePath = this.indexingInputGuard.normalizeSourcePath(project.rootPath, input.sourceDocumentPath);
    const checksum = input.sourceChecksum ?? this.hashSource(normalizedSourcePath, input.content);
    return this.sourceDocumentRepository.upsert(project.id, normalizedSourcePath, checksum, now()).id;
  }

  private hashSource(path: string, content: string): string {
    return createHash('sha256').update(`${path}\n${content}`).digest('hex');
  }

  public static extractSummary(content: string): string {
    const trimmed = content.trim();
    if (!trimmed) {
      return '';
    }
    const paragraphs = trimmed.split(/\r?\n\r?\n/);
    let firstPara = paragraphs[0].trim();
    if (firstPara.startsWith('#')) {
      const cleanedHeader = firstPara.replace(/^#+\s*/, '').trim();
      if (paragraphs.length > 1) {
        const nextPara = paragraphs[1].trim().replace(/^#+\s*/, '').trim();
        firstPara = `${cleanedHeader} - ${nextPara}`;
      } else {
        firstPara = cleanedHeader;
      }
    }
    if (firstPara.length > 300) {
      return firstPara.substring(0, 297) + '...';
    }
    return firstPara;
  }
}
