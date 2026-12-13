import * as fs from 'fs-extra';
import * as path from 'path';
import { ExtractionRuleRegistry } from '../../domain/entities/ExtractionRule';
import { KnowledgeObjectInput } from '../../domain/entities/KnowledgeObject';
import { KnowledgeService } from './KnowledgeService';
import { SecretScanner } from '../../infrastructure/safety/SecretScanner';
import { IndexingInputGuard } from '../../infrastructure/safety/IndexingInputGuard';

export interface CaptureResult {
  captured: number;
  skipped: number;
}

export class CaptureOrchestrator {
  constructor(
    private readonly registry: ExtractionRuleRegistry,
    private readonly knowledgeService: KnowledgeService,
    private readonly indexingInputGuard = new IndexingInputGuard()
  ) {}

  public captureFromWorkspace(workspaceRoot: string, projectId: string): CaptureResult {
    const result: CaptureResult = { captured: 0, skipped: 0 };

    // A long-lived bundle would otherwise keep the ignore snapshot from its first capture.
    this.indexingInputGuard.clearIgnoreCache();

    for (const rule of this.registry.getAll()) {
      const files = this.discoverFiles(workspaceRoot, rule.filePattern);
      
      for (const filePath of files) {
        const content = fs.readFileSync(filePath, 'utf-8');
        const redacted = SecretScanner.redact(content);
        const objects = rule.extract(redacted, filePath, projectId);
        
        for (const obj of objects) {
          const persisted = this.knowledgeService.create(this.redactInput(obj as KnowledgeObjectInput));
          if (persisted) result.captured++;
          else result.skipped++;
        }
      }
    }

    return result;
  }

  public captureSingle(input: KnowledgeObjectInput): boolean {
    const persisted = this.knowledgeService.create(this.redactInput(input));
    return persisted !== null;
  }

  private redactInput(input: KnowledgeObjectInput): KnowledgeObjectInput {
    return {
      ...input,
      title: SecretScanner.redact(input.title),
      content: SecretScanner.redact(input.content),
      summary: input.summary === undefined ? undefined : SecretScanner.redact(input.summary),
      authoritySource: input.authoritySource === undefined ? undefined : SecretScanner.redact(input.authoritySource),
      scopeProjects: input.scopeProjects === undefined ? undefined : SecretScanner.redact(input.scopeProjects),
      scopePaths: input.scopePaths === undefined ? undefined : SecretScanner.redact(input.scopePaths),
      captureMethod: input.captureMethod === undefined ? undefined : SecretScanner.redact(input.captureMethod),
      captureTool: input.captureTool === undefined ? undefined : SecretScanner.redact(input.captureTool),
      extractionRule: input.extractionRule === undefined ? undefined : SecretScanner.redact(input.extractionRule),
      tags: input.tags?.map((tag) => SecretScanner.redact(tag)),
      sourceDocumentPath: input.sourceDocumentPath === undefined
        ? undefined
        : SecretScanner.redact(input.sourceDocumentPath),
      sourceChecksum: input.sourceChecksum === undefined
        ? undefined
        : SecretScanner.redact(input.sourceChecksum)
    };
  }

  private discoverFiles(root: string, pattern: string, baseRoot: string = root): string[] {
    const files: string[] = [];
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(root, entry.name);
        if (entry.isDirectory() && (!entry.name.startsWith('.') || entry.name === '.architecture-guard')) {
          files.push(...this.discoverFiles(fullPath, pattern, baseRoot));
        } else if (entry.isFile()) {
          const relative = path.relative(baseRoot, fullPath).replace(/\\/g, '/');
          const patternRegex = pattern
            .replace(/\{([^}]+)\}/g, (_, choices) => `(?:${choices.split(',').join('|')})`)
            .replace(/\*\*\/?|\*|\./g, m => {
              if (m === '**/') return '(?:.*\\/)?';
              if (m === '**') return '.*';
              if (m === '*') return '[^/]*';
              if (m === '.') return '\\.';
              return m;
            });
          if (new RegExp(`^${patternRegex}$`, 'i').test(relative)) {
            try {
              this.indexingInputGuard.normalizeSourcePath(path.resolve(baseRoot), path.resolve(fullPath));
              files.push(fullPath);
            } catch {
              // Ignored by .gitignore/.flash-mem-ignore, or outside the workspace root.
            }
          }
        }
      }
    } catch {
      // Directory not found
    }
    return files;
  }
}
