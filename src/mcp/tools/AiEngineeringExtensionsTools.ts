import * as path from 'path';
import { z } from 'zod';
import { DocSynthesisService } from '../../application/services/DocSynthesisService';
import { MemorySynthesisService } from '../../application/services/MemorySynthesisService';
import { MemorySearchService } from '../../application/services/MemorySearchService';
import { ProjectRepository } from '../../infrastructure/database/repositories/ProjectRepository';
import { AiEngineeringExtensionsService } from '../../application/services/AiEngineeringExtensionsService';
import { WorkspaceManager } from "../WorkspaceManager";
import { WorkspacePathResolver } from '../WorkspacePathResolver';

export const prepareContextInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  featurePath: z.string().min(1).optional(),
  query: z.string().min(1).optional(),
  tokenBudget: z.number().int().positive().optional(),
  writeArtifacts: z.boolean().optional(),
  storeArtifacts: z.boolean().optional()
});

export const memorySynthesisInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  projectRoot: z.string().min(1).optional(),
  cwd: z.string().min(1).optional(),
  path: z.string().min(1).optional(),
  targetDirectory: z.string().min(1).optional(),
  featurePath: z.string().min(1).optional(),
  feature: z.string().min(1).optional(),
  query: z.string().min(1).optional(),
  tokenBudget: z.number().int().positive().optional()
});

export const docSynthesisInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  featurePath: z.string().min(1).optional(),
  limit: z.number().int().positive().optional(),
  writeArtifact: z.boolean().optional()
});

export const tokenReportInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  projectRoot: z.string().min(1).optional(),
  cwd: z.string().min(1).optional(),
  path: z.string().min(1).optional(),
  targetDirectory: z.string().min(1).optional(),
  featurePath: z.string().min(1).optional(),
  feature: z.string().min(1).optional(),
  query: z.string().min(1).optional()
});

export const promoteSharedLessonInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  topic: z.string().min(1),
  lesson: z.string().min(1),
  framework: z.string().min(1).optional(),
  language: z.string().min(1).optional()
});

export const syncSharedLessonsInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  framework: z.string().min(1).optional(),
  language: z.string().min(1).optional(),
  limit: z.number().int().positive().optional()
});

export const aiEngineeringExtensionsMemorySearchInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  projectRoot: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  query: z.string().optional(),
  category: z.string().optional(),
  tags: z.array(z.string().min(1)).optional(),
  tagOperator: z.enum(['AND', 'OR']).optional(),
  minConfidence: z.number().int().min(0).max(100).nullable().optional(),
  source: z.string().optional(),
  includeContent: z.boolean().optional(),
  limit: z.number().int().positive().max(100).optional()
});

export const aiEngineeringExtensionsMemorySynthesizeInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  projectRoot: z.string().min(1).optional(),
  cwd: z.string().min(1).optional(),
  featurePath: z.string().min(1).optional(),
  feature: z.string().min(1).optional(),
  query: z.string().min(1).optional(),
  tokenBudget: z.number().int().positive().optional(),
  resultLimit: z.number().int().positive().optional()
});

export const aiEngineeringExtensionsMemoryTokenReportInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  projectRoot: z.string().min(1).optional(),
  cwd: z.string().min(1).optional(),
  featurePath: z.string().min(1).optional(),
  feature: z.string().min(1).optional(),
  query: z.string().min(1).optional(),
  tokenBudget: z.number().int().positive().optional()
});

export const aiEngineeringExtensionsMemoryShareLessonInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  projectRoot: z.string().min(1).optional(),
  id: z.string().min(1),
  title: z.string().min(1),
  content: z.string().min(1),
  language: z.string().min(1),
  framework: z.string().min(1).optional(),
  tags: z.array(z.string().min(1)).optional()
});

export const aiEngineeringExtensionsMemorySyncSharedInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  projectRoot: z.string().min(1).optional(),
  framework: z.string().min(1).optional(),
  language: z.string().min(1).optional(),
  limit: z.number().int().positive().optional()
});

export const aiEngineeringExtensionsMemoryInitProjectInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).optional(),
  projectRoot: z.string().min(1).optional(),
  path: z.string().min(1).optional(),
  targetDirectory: z.string().min(1).optional(),
  language: z.string().min(1),
  framework: z.string().min(1).optional()
});

function resolveWorkspaceRoot(projectPath: string, inputWorkspaceRoot?: string): string {
  return WorkspacePathResolver.resolveRootAlias(projectPath, inputWorkspaceRoot);
}

function resolveCompatibilityWorkspaceRoot(
  projectPath: string,
  input: { workspaceRoot?: string; projectRoot?: string; path?: string; targetDirectory?: string; cwd?: string }
): string {
  return WorkspacePathResolver.resolveRootAliases(projectPath, [
    ['workspaceRoot', input.workspaceRoot],
    ['projectRoot', input.projectRoot],
    ['cwd', input.cwd],
    ['path', input.path],
    ['targetDirectory', input.targetDirectory]
  ]);
}

function resolveFeatureScope(input: { featurePath?: string; feature?: string }): string | undefined {
  return input.featurePath ?? input.feature;
}

function prepareTokenReportContext(
  service: AiEngineeringExtensionsService,
  workspaceRoot: string,
  featurePath: string | undefined,
  query: string | undefined,
  tokenBudget: number | undefined
) {
  return service.prepareContext({
    workspaceRoot,
    featurePath,
    query,
    tokenBudget
  });
}

function resolveProjectId(input: { projectId?: string; workspaceRoot?: string; projectRoot?: string }, projectRepository: ProjectRepository, projectPath: string): string {
  if (input.projectId) {
    return input.projectId;
  }

  const workspaceRoot = resolveCompatibilityWorkspaceRoot(projectPath, input);
  const existing = projectRepository.findByRootPath(workspaceRoot);
  return (existing ?? projectRepository.upsertByRootPath(workspaceRoot, path.basename(workspaceRoot) || 'workspace')).id;
}

export function createPrepareContextTool(manager: WorkspaceManager) {
  return {
    name: 'prepare_context',
    description: 'Prepare a AI engineering compatible context bundle for the active workspace. Returns TOON text.',
    schema: prepareContextInputSchema,
    responseFormat: 'toon' as const,
    execute: (input: z.infer<typeof prepareContextInputSchema>) => {
      const workspaceRoot = resolveWorkspaceRoot(input.project_path, input.workspaceRoot);
      const featurePath = WorkspacePathResolver.resolveContainedPath(input.project_path, input.featurePath);
      const service = manager.getBundle(workspaceRoot).compatibilityService;
      return service.prepareContext({
            workspaceRoot,
            featurePath,
            query: input.query,
            tokenBudget: input.tokenBudget,
            writeArtifacts: input.writeArtifacts,
            storeArtifacts: input.storeArtifacts
          });
    }
  };
}

export function createMemorySynthesisTool(manager: WorkspaceManager) {
  return {
    name: 'memory_synthesis',
    description: 'Build a memory synthesis for a workspace or feature. Returns markdown text.',
    schema: memorySynthesisInputSchema,
    responseFormat: 'markdown' as const,
    execute: (input: z.infer<typeof memorySynthesisInputSchema>) => {
      const workspaceRoot = resolveCompatibilityWorkspaceRoot(input.project_path, input);
      const featureScope = resolveFeatureScope(input);
      const featurePath = WorkspacePathResolver.resolveContainedPath(input.project_path, featureScope);
      const service = manager.getBundle(workspaceRoot).memorySynthesisService;
      return service.buildFeatureSynthesis({
            workspaceRoot,
            query: input.query ?? (featureScope ? path.relative(workspaceRoot, featurePath) : undefined),
            tokenBudget: input.tokenBudget,
            resultLimit: 4
          });
    }
  };
}
export function createInitProjectTool(manager: WorkspaceManager) {
  return {
    name: 'init_project',
    description: 'Initialize an SDD memory project profile.',
    schema: aiEngineeringExtensionsMemoryInitProjectInputSchema,
    execute: (input: z.infer<typeof aiEngineeringExtensionsMemoryInitProjectInputSchema>) => {
      const workspaceRoot = resolveCompatibilityWorkspaceRoot(input.project_path, input);
      const service = manager.getBundle(workspaceRoot).compatibilityService;
      return service.initProject({
        workspaceRoot,
        language: input.language,
        framework: input.framework
      });
    }
  };
}
export function createDocSynthesisTool(manager: WorkspaceManager) {
  return {
    name: 'doc_synthesis',
    description: 'Build a doc synthesis for a workspace or feature. Returns markdown text.',
    schema: docSynthesisInputSchema,
    responseFormat: 'markdown' as const,
    execute: (input: z.infer<typeof docSynthesisInputSchema>) => {
      const workspaceRoot = resolveWorkspaceRoot(input.project_path, input.workspaceRoot);
      const featurePath = WorkspacePathResolver.resolveContainedPath(input.project_path, input.featurePath);
      const service = manager.getBundle(workspaceRoot).docSynthesisService;
      return service.buildDocSynthesis({
            workspaceRoot,
            featurePath,
            limit: input.limit
          });
    }
  };
}

export function createTokenReportTool(manager: WorkspaceManager) {
  return {
    name: 'token_report',
    description: 'Report token usage for a workspace or feature context. Returns TOON text.',
    schema: tokenReportInputSchema,
    responseFormat: 'toon' as const,
    execute: (input: z.infer<typeof tokenReportInputSchema>) => {
      const workspaceRoot = resolveCompatibilityWorkspaceRoot(input.project_path, input);
      const featurePath = WorkspacePathResolver.resolveContainedPath(
        input.project_path,
        resolveFeatureScope(input)
      );
      const service = manager.getBundle(workspaceRoot).compatibilityService;
      const prepared = prepareTokenReportContext(
            service,
            workspaceRoot,
            featurePath,
            input.query,
            undefined
          );
          return {
            workspaceRoot: prepared.workspaceRoot,
            featurePath: prepared.featurePath,
            query: prepared.query,
            tokenReport: prepared.tokenReport
          };
        }
  };
}

export function createPromoteSharedLessonTool(manager: WorkspaceManager) {
  return {
    name: 'promote_shared_lesson',
    description: 'Promote a lesson into shared memory.',
    schema: promoteSharedLessonInputSchema,
    execute: (input: z.infer<typeof promoteSharedLessonInputSchema>) => {
      const workspaceRoot = resolveWorkspaceRoot(input.project_path, input.workspaceRoot);
      const service = manager.getBundle(workspaceRoot).compatibilityService;
      return service.promoteLesson({
            workspaceRoot,
            topic: input.topic,
            lesson: input.lesson,
            framework: input.framework,
            language: input.language
          });
    }
  };
}

export function createSyncSharedLessonsTool(manager: WorkspaceManager) {
  return {
    name: 'sync_shared_lessons',
    description: 'Sync shared lessons into the local review file.',
    schema: syncSharedLessonsInputSchema,
    execute: (input: z.infer<typeof syncSharedLessonsInputSchema>) => {
      const workspaceRoot = resolveWorkspaceRoot(input.project_path, input.workspaceRoot);
      const service = manager.getBundle(workspaceRoot).compatibilityService;
      return service.syncSharedLessons({
            workspaceRoot,
            framework: input.framework,
            language: input.language,
            limit: input.limit
          });
    }
  };
}
