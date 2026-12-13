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

  it('re-reads ignore rules on each capture', () => {
    fs.writeFileSync(path.join(workspaceRoot, 'public.spec.md'), '# public');
    fs.writeFileSync(path.join(workspaceRoot, 'later.spec.md'), '# later');
    const orchestrator = buildOrchestrator();

    expect(orchestrator.captureFromWorkspace(workspaceRoot, 'p1')).toEqual({ captured: 2, skipped: 0 });

    fs.writeFileSync(path.join(workspaceRoot, '.flash-mem-ignore'), 'later.spec.md\n');

    expect(orchestrator.captureFromWorkspace(workspaceRoot, 'p1')).toEqual({ captured: 1, skipped: 0 });
  });

  it('applies directory exclusions when the workspace path is relative', () => {
    fs.ensureDirSync(path.join(workspaceRoot, 'docs'));
    fs.writeFileSync(path.join(workspaceRoot, 'docs', 'auth.spec.md'), '# secret');
    fs.writeFileSync(path.join(workspaceRoot, 'public.spec.md'), '# public');
    fs.writeFileSync(path.join(workspaceRoot, '.flash-mem-ignore'), 'docs/\n');
    const relativeRoot = path.relative(process.cwd(), workspaceRoot);

    const result = buildOrchestrator().captureFromWorkspace(relativeRoot, 'p1');

    expect(result).toEqual({ captured: 1, skipped: 0 });
    expect(extracted[0]).toContain('public.spec.md');
  });

  it('normalizes Windows-style relative paths before matching policy globs', () => {
    const policyPath = path.join(workspaceRoot, '.architecture-guard\\policies\\security.yml');
    fs.ensureDirSync(path.dirname(policyPath));
    fs.writeFileSync(policyPath, 'domain: security\nrequires: safe paths\n');

    const registry = new ExtractionRuleRegistry();
    registry.register({
      name: 'policy',
      sourceType: 'policy',
      filePattern: '**/.architecture-guard/**/*.{yaml,yml}',
      extract: (_content, filePath, projectId) => {
        extracted.push(filePath);
        return [{ projectId, knowledgeType: 'constraint', title: path.basename(filePath), content: 'body' }];
      }
    });
    const orchestrator = new CaptureOrchestrator(registry, { create: () => ({}) } as any);

    expect(orchestrator.captureFromWorkspace(workspaceRoot, 'p1')).toEqual({ captured: 1, skipped: 0 });
    expect(extracted).toHaveLength(1);
  });

  it('ignores disabled and backup policy files that only share the glob suffix', () => {
    const policyDir = path.join(workspaceRoot, '.architecture-guard');
    fs.ensureDirSync(policyDir);
    fs.writeFileSync(path.join(policyDir, 'policy.yaml'), 'domain: security\n');
    fs.writeFileSync(path.join(policyDir, 'policy.yaml.disabled'), 'domain: disabled\n');
    fs.writeFileSync(path.join(policyDir, 'policy.yaml.bak'), 'domain: backup\n');

    const registry = new ExtractionRuleRegistry();
    registry.register({
      name: 'policy',
      sourceType: 'policy',
      filePattern: '**/.architecture-guard/**/*.{yaml,yml}',
      extract: (_content, filePath, projectId) => {
        extracted.push(filePath);
        return [{ projectId, knowledgeType: 'constraint', title: path.basename(filePath), content: 'body' }];
      }
    });
    const orchestrator = new CaptureOrchestrator(registry, { create: () => ({}) } as any);

    expect(orchestrator.captureFromWorkspace(workspaceRoot, 'p1')).toEqual({ captured: 1, skipped: 0 });
    expect(extracted).toHaveLength(1);
    expect(path.basename(extracted[0])).toBe('policy.yaml');
  });
});
