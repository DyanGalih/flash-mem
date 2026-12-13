import * as fs from 'fs-extra';
import * as os from 'os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPrepareContextTool } from '../../src/mcp/tools/AiEngineeringExtensionsTools';
import { createExportMarkdownTool } from '../../src/mcp/tools/export-markdown';
import { WorkspaceManager } from '../../src/mcp/WorkspaceManager';
import { TagRepository } from '../../src/infrastructure/database/repositories/TagRepository';
import { SecretScanner } from '../../src/infrastructure/safety/SecretScanner';
import * as path from 'path';

describe('workspace-bound capture', () => {
  let tempRoot: string;
  let workspaceRoot: string;
  let otherWorkspaceRoot: string;
  let manager: WorkspaceManager;
  const originalFlashMemHome = process.env.FLASH_MEM_HOME;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flash-mem-bound-capture-'));
    workspaceRoot = path.join(tempRoot, 'workspace');
    otherWorkspaceRoot = path.join(tempRoot, 'other-workspace');
    fs.ensureDirSync(workspaceRoot);
    fs.ensureDirSync(otherWorkspaceRoot);
    process.env.FLASH_MEM_HOME = path.join(tempRoot, 'home');
    manager = new WorkspaceManager();
  });

  afterEach(() => {
    manager.closeAll();
    if (originalFlashMemHome === undefined) {
      delete process.env.FLASH_MEM_HOME;
    } else {
      process.env.FLASH_MEM_HOME = originalFlashMemHome;
    }
    fs.removeSync(tempRoot);
  });

  it('rejects a cross-workspace MCP path before opening workspace storage', () => {
    const tool = createExportMarkdownTool(manager);

    expect(() => tool.execute({
      project_path: workspaceRoot,
      workspaceRoot: otherWorkspaceRoot
    })).toThrow(/Directory traversal|does not match project_path/);
    expect(fs.existsSync(path.join(tempRoot, 'home', 'workspaces'))).toBe(false);
  });

  it('rejects cross-workspace compatibility paths before opening a bundle', () => {
    const tool = createPrepareContextTool(manager);

    expect(() => tool.execute({
      project_path: workspaceRoot,
      workspaceRoot: otherWorkspaceRoot
    })).toThrow();
    expect(() => tool.execute({
      project_path: workspaceRoot,
      featurePath: otherWorkspaceRoot
    })).toThrow();
    expect(fs.existsSync(path.join(tempRoot, 'home', 'workspaces'))).toBe(false);
  });

  it('uses project_path for omitted roots and contained backup paths', () => {
    expect(manager.resolveWorkspaceRoot(workspaceRoot, '.')).toBe(path.resolve(workspaceRoot));
    expect(manager.resolveWorkspacePath(workspaceRoot, '.flash-mem/exports'))
      .toBe(path.join(path.resolve(workspaceRoot), '.flash-mem', 'exports'));
    expect(() => manager.resolveWorkspacePath(workspaceRoot, otherWorkspaceRoot)).toThrow();
  });

  it('redacts knowledge and legacy memory metadata before persistence', () => {
    const bundle = manager.getBundle(workspaceRoot);
    const secret = 'AKIA1234567890123456';
    const redacted = SecretScanner.REDACTED_SECRET;

    expect(bundle.captureOrchestrator.captureSingle({
      projectId: bundle.project.id,
      knowledgeType: 'decision',
      title: `Decision ${secret}`,
      content: `Content ${secret}`,
      summary: `Summary ${secret}`,
      authoritySource: `Source ${secret}`,
      tags: [`tag-${secret}`]
    })).toBe(true);

    const knowledgeRow = bundle.db.prepare(`
      SELECT title, content, summary, authority_source AS authoritySource
      FROM knowledge_objects
      WHERE project_id = ?
    `).get(bundle.project.id) as Record<string, string>;
    expect(JSON.stringify(knowledgeRow)).not.toContain(secret);
    expect(knowledgeRow.title).toContain(redacted);
    expect(knowledgeRow.summary).toContain(redacted);

    const legacyEntry = bundle.memoryEntryService.createMemoryEntry({
      projectId: bundle.project.id,
      title: 'Legacy entry',
      content: 'Legacy content',
      category: 'project',
      source: `source-${secret}`,
      tags: [`tag-${secret}`]
    });
    expect(legacyEntry?.source).toContain(redacted);
    expect(new TagRepository(bundle.db).listAllTags(bundle.project.id).join(',')).not.toContain(secret);

    const updatedEntry = bundle.memoryEntryService.updateMemoryEntry(legacyEntry!.id, {
      source: `updated-source-${secret}`,
      tags: [`updated-tag-${secret}`]
    });
    expect(updatedEntry?.source).toContain(redacted);
    expect(new TagRepository(bundle.db).listAllTags(bundle.project.id).join(',')).not.toContain(secret);
  });

  it('deduplicates knowledge after redaction normalization', () => {
    const bundle = manager.getBundle(workspaceRoot);
    const secret = 'AKIA1234567890123456';

    expect(bundle.captureOrchestrator.captureSingle({
      projectId: bundle.project.id,
      knowledgeType: 'decision',
      title: `Decision ${secret}`,
      content: 'Same content'
    })).toBe(true);
    expect(bundle.captureOrchestrator.captureSingle({
      projectId: bundle.project.id,
      knowledgeType: 'decision',
      title: `Decision ${SecretScanner.REDACTED_SECRET}`,
      content: 'Same content'
    })).toBe(false);
  });
});
