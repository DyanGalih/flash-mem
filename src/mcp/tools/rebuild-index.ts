import { z } from 'zod';
import { WorkspaceIndexingService } from '../../application/services/WorkspaceIndexingService';
import { WorkspaceManager } from "../WorkspaceManager";
import { WorkspacePathResolver } from '../WorkspacePathResolver';

export const rebuildIndexInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).default('.')
});

export function createRebuildIndexTool(manager: WorkspaceManager) {
  return {
    name: 'rebuild_index',
    description: 'Rebuild the workspace memory index from source documents.',
    schema: rebuildIndexInputSchema,
    execute: (input: z.infer<typeof rebuildIndexInputSchema>) => {
      const workspaceRoot = WorkspacePathResolver.resolveRootAlias(input.project_path, input.workspaceRoot);
      const service = manager.getBundle(workspaceRoot).workspaceIndexingService;
      return service.rebuildIndex(workspaceRoot);
    }
  };
}
