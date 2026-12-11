import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspacePathResolver } from '../../src/mcp/WorkspacePathResolver';
import { createCaptureArtifactMemoryTool } from '../../src/mcp/tools/capture-artifact-memory';
import { createExportMarkdownTool } from '../../src/mcp/tools/export-markdown';
import { createIndexingTool } from '../../src/mcp/tools/indexing';
import { createMemorySynthesisTool, createTokenReportTool } from '../../src/mcp/tools/AiEngineeringExtensionsTools';

describe('WorkspacePathResolver', () => {
  let workspaceRoot: string;
  let otherWorkspace: string;

  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flash-mcp-root-'));
    otherWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'flash-mcp-other-'));
  });

  afterEach(() => {
    fs.removeSync(workspaceRoot);
    fs.removeSync(otherWorkspace);
  });

  it('canonicalizes the requested project and accepts matching or omitted root aliases', () => {
    const alias = path.join(workspaceRoot, 'alias');
    fs.symlinkSync(workspaceRoot, alias, 'junction');

    expect(WorkspacePathResolver.resolveRootAlias(alias)).toBe(workspaceRoot);
    expect(WorkspacePathResolver.resolveRootAlias(workspaceRoot, '.')).toBe(workspaceRoot);
    expect(WorkspacePathResolver.resolveRootAliases(workspaceRoot, [
      ['workspaceRoot', workspaceRoot],
      ['projectRoot', '.']
    ])).toBe(workspaceRoot);
  });

  it('rejects traversal, cross-workspace roots, and escaping symlink paths', () => {
    const outsideLink = path.join(workspaceRoot, 'outside');
    fs.symlinkSync(otherWorkspace, outsideLink, 'junction');

    expect(() => WorkspacePathResolver.resolveRootAlias(workspaceRoot, otherWorkspace))
      .toThrow(/does not match project_path/);
    expect(() => WorkspacePathResolver.resolveRootAlias(workspaceRoot, '../outside'))
      .toThrow(/does not match project_path/);
    expect(() => WorkspacePathResolver.resolveContainedPath(workspaceRoot, outsideLink))
      .toThrow(/escapes workspace/);
  });

  it('allows contained subpaths and rejects them before callers perform I/O', () => {
    const featurePath = WorkspacePathResolver.resolveContainedPath(workspaceRoot, 'specs/feature-a');

    expect(featurePath).toBe(path.join(workspaceRoot, 'specs', 'feature-a'));
    expect(() => WorkspacePathResolver.resolveContainedPath(workspaceRoot, otherWorkspace))
      .toThrow(/escapes workspace/);
  });

  it('rejects an export root before opening a workspace bundle', () => {
    const manager = {
      getBundle: vi.fn()
    };
    const tool = createExportMarkdownTool(manager as any);

    expect(() => tool.execute({
      project_path: workspaceRoot,
      workspaceRoot: otherWorkspace
    })).toThrow(/does not match project_path/);
    expect(manager.getBundle).not.toHaveBeenCalled();
  });

  it('rejects filesystem paths and compatibility aliases before opening a workspace bundle', () => {
    const manager = {
      getBundle: vi.fn()
    };

    expect(() => createCaptureArtifactMemoryTool(manager as any).execute({
      project_path: workspaceRoot,
      artifactPath: otherWorkspace,
      sourceType: 'spec'
    })).toThrow(/escapes workspace/);

    expect(() => createIndexingTool(manager as any).execute({
      project_path: workspaceRoot,
      projectId: 'project-1',
      sources: [{
        path: otherWorkspace,
        checksum: 'checksum',
        title: 'Title',
        content: 'Content',
        category: 'project'
      }]
    })).toThrow(/escapes workspace/);

    expect(() => createMemorySynthesisTool(manager as any).execute({
      project_path: workspaceRoot,
      projectRoot: otherWorkspace,
      query: 'query'
    })).toThrow(/does not match project_path/);

    expect(() => createTokenReportTool(manager as any).execute({
      project_path: workspaceRoot,
      cwd: otherWorkspace
    })).toThrow(/does not match project_path/);

    expect(manager.getBundle).not.toHaveBeenCalled();
  });
});
