import * as fs from 'fs-extra';
import * as path from 'path';
import { MemoryEntry, MemoryEntrySchema } from '../../domain/entities/MemoryEntry';
import {
  IMemoryEntryRepository,
  IProjectRepository,
  IRelationshipRepository,
  ISourceDocumentRepository,
  ITagRepository,
  ITransactionRunner
} from '../../domain/repositories/interfaces';
import { MarkdownBackupParser, ParsedMemoryEntry } from '../../infrastructure/markdown/MarkdownBackupParser';
import { PathSanitizer } from '../../infrastructure/safety/PathSanitizer';
import { SecretScanner } from '../../infrastructure/safety/SecretScanner';
import { BackgroundMarkdownExportScheduler } from './BackgroundMarkdownExportScheduler';
import { SchemaMigrationService } from './SchemaMigrationService';

export interface RestoreResult {
  restoredEntries: number;
  restoredRelationships: number;
  skippedFiles: string[];
  warnings: string[];
}

/**
 * Application-layer orchestrator for restoring SQLite memory from markdown backup files.
 *
 * Responsibilities (FR-001 through FR-008):
 * - Scan all .md files in a backup directory.
 * - Parse entries, tags, source documents, and relationships via MarkdownBackupParser.
 * - Deduplicate parsed entries by ID.
 * - Execute all database writes inside a single transaction (FR-005, D6).
 * - Restore entries with overwrite semantics for duplicate IDs (FR-004, D7).
 * - Restore relationships, skipping dangling links with stderr warnings (FR-008).
 *
 * Architecture:
 * - Sits in the Application layer (src/application/services/).
 * - Uses PathSanitizer (Safety layer) for directory traversal prevention (P0.004, D1).
 * - Uses SecretScanner (Safety layer) via MarkdownBackupParser.
 * - All SQL is in the Persistence layer via repositories (P0.001, D2).
 */
export class MarkdownRestoreService {
  private readonly parser = new MarkdownBackupParser();

  constructor(
    private readonly projectRepo: IProjectRepository,
    private readonly entryRepo: IMemoryEntryRepository,
    private readonly tagRepo: ITagRepository,
    private readonly relationshipRepo: IRelationshipRepository,
    private readonly sourceDocRepo: ISourceDocumentRepository,
    private readonly migrationService: SchemaMigrationService,
    private readonly transactionRunner: ITransactionRunner,
    private readonly exportScheduler?: BackgroundMarkdownExportScheduler
  ) { }

  /**
   * Restore all memory entries from markdown backup files in the given directory.
   *
   * @param backupDirectory Absolute or relative path to the backup directory.
   * @param workspaceRoot   The workspace root used to validate path containment.
   */
  public restore(backupDirectory: string, workspaceRoot: string): RestoreResult {
    if (process.platform === 'win32') {
      throw new Error('Markdown restore is unavailable on Windows because Node.js does not provide a safe no-follow file-open primitive.');
    }

    // --- 1. Path safety (CWE-22, P0.004, D1) ---
    const resolvedRoot = PathSanitizer.resolveRoot(workspaceRoot);
    const resolvedBackupDir = PathSanitizer.resolveRoot(backupDirectory);

    if (!PathSanitizer.isWithinRoot(resolvedRoot, resolvedBackupDir)) {
      throw new Error(`Backup directory "${resolvedBackupDir}" escapes the workspace root "${resolvedRoot}".`);
    }

    if (!fs.existsSync(resolvedBackupDir) || !fs.statSync(resolvedBackupDir).isDirectory()) {
      throw new Error(`Backup directory "${resolvedBackupDir}" does not exist or is not a directory.`);
    }

    // Ensure schema is current
    this.migrationService.ensureCurrentSchema();

    // --- 2. Scan .md files ---
    const mdFiles = this.scanBackupDirectory(resolvedBackupDir);

    const result: RestoreResult = {
      restoredEntries: 0,
      restoredRelationships: 0,
      skippedFiles: [],
      warnings: []
    };

    if (mdFiles.length === 0) {
      result.warnings.push(`No markdown files found in "${resolvedBackupDir}".`);
      return result;
    }

    // --- 3. Parse all files; deduplicate entries by ID ---
    const entriesById = new Map<string, ParsedMemoryEntry>();
    const projectNameFromBackup = this.detectProjectName(resolvedBackupDir, resolvedRoot);

    this.parseAndDeduplicate(mdFiles, entriesById, result, resolvedBackupDir);

    if (entriesById.size === 0) {
      result.warnings.push(`No valid memory entries found in backup directory.`);
      return result;
    }

    // --- 4. Wrap all database writes in a single transaction (FR-005) ---
    this.transactionRunner.run(() => {
      // Upsert project record
      const project = this.projectRepo.upsertByRootPath(
        resolvedRoot,
        projectNameFromBackup ?? path.basename(resolvedRoot)
      );

      // Restore entries and their tags
      this.restoreEntries(entriesById, project, resolvedRoot, result);

      // Restore relationships — validate both endpoints exist (FR-008)
      this.restoreRelationships(entriesById, project.id, result);
    });

    this.exportScheduler?.schedule(resolvedRoot);

    return result;
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Scan backup directory for markdown files.
   */
  private scanBackupDirectory(resolvedBackupDir: string): string[] {
    const mdFiles: string[] = [];

    const walk = (dirPath: string): void => {
      for (const item of fs.readdirSync(dirPath)) {
        const fullPath = path.join(dirPath, item);
        const stat = fs.lstatSync(fullPath);
        if (stat.isSymbolicLink()) {
          throw new Error(`Symbolic links are not allowed in backup directory "${resolvedBackupDir}".`);
        }
        if (stat.isDirectory()) {
          walk(fullPath);
        } else if (stat.isFile() && item.endsWith('.md')) {
          mdFiles.push(fullPath);
        }
      }
    };

    walk(resolvedBackupDir);
    return mdFiles.sort((left, right) => left.localeCompare(right));
  }

  private readBackupFile(filePath: string, resolvedBackupDir: string): string {
    const noFollow = (fs.constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
    const fileDescriptor = fs.openSync(filePath, fs.constants.O_RDONLY | noFollow);
    try {
      const stat = fs.fstatSync(fileDescriptor);
      if (!stat.isFile()) {
        throw new Error('Backup entry is not a regular file.');
      }

      const descriptorPath = process.platform === 'win32'
        ? null
        : process.platform === 'linux'
          ? `/proc/self/fd/${fileDescriptor}`
          : `/dev/fd/${fileDescriptor}`;
      if (descriptorPath && fs.existsSync(descriptorPath)) {
        const realPath = fs.realpathSync.native(descriptorPath);
        if (!PathSanitizer.isWithinRoot(resolvedBackupDir, realPath)) {
          throw new Error('Backup entry resolves outside the backup directory.');
        }
      }

      return fs.readFileSync(fileDescriptor, 'utf8');
    } finally {
      fs.closeSync(fileDescriptor);
    }
  }

  /**
   * Parse backup markdown files and deduplicate them by entry ID.
   */
  private parseAndDeduplicate(
    mdFiles: string[],
    entriesById: Map<string, ParsedMemoryEntry>,
    result: RestoreResult,
    resolvedBackupDir: string
  ): void {
    for (const filePath of mdFiles) {
      const filename = this.safeBackupFilename(filePath);
      let content: string;
      try {
        content = this.readBackupFile(filePath, resolvedBackupDir);
      } catch (err: any) {
        const msg = `${filename}: Could not read backup file. Skipping.`;
        result.warnings.push(msg);
        process.stderr.write(`Warning: ${msg}\n`);
        result.skippedFiles.push(filename);
        continue;
      }

      const parseResult = this.parser.parse(content, filename);

      for (const warning of parseResult.warnings) {
        result.warnings.push(warning);
        process.stderr.write(`Warning: ${warning}\n`);
      }

      // If no entries and warnings mention "skipped", count as skipped file
      if (parseResult.entries.length === 0 && parseResult.warnings.some((w) => w.includes(filename))) {
        result.skippedFiles.push(filename);
        continue;
      }

      for (const entry of parseResult.entries) {
        if (entriesById.has(entry.id)) {
          const dedupMsg = `Duplicate entry ID found in "${filename}" — keeping first occurrence.`;
          result.warnings.push(dedupMsg);
          process.stderr.write(`Warning: ${dedupMsg}\n`);
        } else {
          entriesById.set(entry.id, entry);
        }
      }
    }
  }

  /**
   * Restore parsed memory entries and their tags to the repositories.
   */
  private restoreEntries(
    entriesById: Map<string, ParsedMemoryEntry>,
    project: { id: string },
    workspaceRoot: string,
    result: RestoreResult
  ): void {
    for (const [, parsed] of entriesById) {
      // Upsert source document if a path was recorded
      let sourceDocumentId: string | null = null;
      if (parsed.sourceDocumentPath) {
        try {
          const sourcePath = PathSanitizer.resolveRoot(path.resolve(workspaceRoot, parsed.sourceDocumentPath));
          if (!PathSanitizer.isWithinRoot(workspaceRoot, sourcePath)) {
            throw new Error(`Source document path escapes workspace: "${parsed.sourceDocumentPath}"`);
          }
          const sourceDocumentPath = SecretScanner.redact(
            path.relative(workspaceRoot, sourcePath).split(path.sep).join('/')
          );
          const sourceDocumentChecksum = parsed.sourceDocumentChecksum
            ? SecretScanner.redact(parsed.sourceDocumentChecksum)
            : '';
          const sourceDoc = this.sourceDocRepo.upsert(
            project.id,
            sourceDocumentPath,
            sourceDocumentChecksum,
            parsed.sourceDocumentLastIndexedAt ?? parsed.updatedAt
          );
          sourceDocumentId = sourceDoc.id;
        } catch {
          // Non-fatal — continue without source document link
        }
      }

      const relatedFiles = parsed.relatedFiles.map((file) => {
        const relatedFilePath = PathSanitizer.resolveRoot(path.resolve(workspaceRoot, file));
        if (!PathSanitizer.isWithinRoot(workspaceRoot, relatedFilePath)) {
          throw new Error('Directory traversal detected in restored related file path.');
        }
        const relativePath = path.relative(workspaceRoot, relatedFilePath).split(path.sep).join('/');
        return SecretScanner.redact(relativePath || '.');
      });

      const contentHash = Buffer.from(
        `${parsed.title}\n${parsed.content}\n${parsed.category}`
      ).toString('base64');

      const entry: MemoryEntry = MemoryEntrySchema.parse({
        id: parsed.id,
        projectId: project.id,
        title: parsed.title,
        content: parsed.content,
        contentHash,
        category: parsed.category,
        confidence: parsed.confidence ?? null,
        summary: parsed.summary ?? null,
        relatedFiles: relatedFiles.length > 0 ? relatedFiles : null,
        source: parsed.sourceDocumentPath ? 'file' : 'backup',
        sourceDocumentId,
        createdAt: parsed.createdAt,
        updatedAt: parsed.updatedAt,
        deletedAt: null
      });

      this.entryRepo.restore(entry);
      this.tagRepo.replaceEntryTags(entry.id, parsed.tags);
      this.entryRepo.refreshSearchIndex(entry.id);

      result.restoredEntries++;
    }
  }

  private safeBackupFilename(filePath: string): string {
    const filename = SecretScanner.redact(path.basename(filePath))
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 128);
    return filename || 'backup.md';
  }

  /**
   * Restore relationships, ensuring dangling relationships are skipped.
   */
  private restoreRelationships(
    entriesById: Map<string, ParsedMemoryEntry>,
    projectId: string,
    result: RestoreResult
  ): void {
    for (const [, parsed] of entriesById) {
      for (const rel of parsed.relationships) {
        const sourceExists = this.entryRepo.findById(parsed.id) !== null;
        const targetExists = this.entryRepo.findById(rel.targetEntryId) !== null;

        if (!sourceExists || !targetExists) {
          const msg = 'Skipping relationship because one or both entries were not found.';
          result.warnings.push(msg);
          process.stderr.write(`Warning: ${msg}\n`);
          continue;
        }

        const projectEntry = this.entryRepo.findById(parsed.id);
        if (projectEntry) {
          this.relationshipRepo.upsert(projectEntry.projectId, parsed.id, {
            targetEntryId: rel.targetEntryId,
            relationshipType: rel.relationshipType
          });
          result.restoredRelationships++;
        }
      }
    }
  }

  /**
   * Attempt to extract the project name from any backup file's frontmatter.
   * Falls back to null if not determinable.
   */
  private detectProjectName(backupDir: string, _resolvedRoot: string): string | null {
    const files = this.scanBackupDirectory(backupDir);
    for (const filePath of files) {
      const filename = this.safeBackupFilename(filePath);
      try {
        const content = this.readBackupFile(filePath, backupDir);
        const parsed = this.parser.parse(content, filename);
        if (parsed.projectName) {
          return parsed.projectName;
        }
      } catch {
        // Skip unreadable files
      }
    }
    return null;
  }
}
