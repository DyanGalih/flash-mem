import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CaptureOrchestrator } from '../../src/application/services/CaptureOrchestrator';
import { ExtractionRuleRegistry } from '../../src/domain/entities/ExtractionRule';

describe('CaptureOrchestrator workspace exclusions', () => {
  let workspaceRoot: string;
  let extracted: string[];

  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flash-capture-'));
    extracted = [];
  });

  afterEach(() => {
    fs.removeSync(workspaceRoot);
  });

  function buildOrchestrator(): CaptureOrchestrator {
    const registry = new ExtractionRuleRegistry();
    registry.register({
      name: 'spec',
      sourceType: 'spec',
      filePattern: '*.spec.md',
      extract: (_content, filePath, projectId) => {
        extracted.push(filePath);
        return [{ projectId, knowledgeType: 'insight', title: path.basename(filePath), content: 'body' }];
      }
    });
    return new CaptureOrchestrator(registry, { create: () => ({}) } as any);
  }

  it('skips files excluded by .flash-mem-ignore', () => {
    fs.writeFileSync(path.join(workspaceRoot, 'public.spec.md'), '# public');
    fs.writeFileSync(path.join(workspaceRoot, 'private.spec.md'), '# private');
    fs.writeFileSync(path.join(workspaceRoot, '.flash-mem-ignore'), 'private.spec.md\n');

    const result = buildOrchestrator().captureFromWorkspace(workspaceRoot, 'p1');

    expect(result).toEqual({ captured: 1, skipped: 0 });
    expect(extracted).toHaveLength(1);
    expect(extracted[0]).toContain('public.spec.md');
  });
});
