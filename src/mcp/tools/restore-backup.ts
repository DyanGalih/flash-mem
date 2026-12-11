import { z } from 'zod';
import { MarkdownRestoreService } from '../../application/services/MarkdownRestoreService';
import { WorkspaceManager } from "../WorkspaceManager";
import { WorkspacePathResolver } from '../WorkspacePathResolver';

export const restoreBackupInputSchema = z.object({
    project_path: z.string().min(1).describe("Absolute path to the workspace root"),
    workspaceRoot: z.string().min(1).default('.'),
  backupDirectory: z.string().optional().describe('Absolute or relative path to the backup directory. Defaults to .flash-mem/exports inside workspaceRoot.')
});

export function createRestoreBackupTool(manager: WorkspaceManager) {
  return {
    name: 'restore_backup',
    description: 'Restore memory entries from markdown backup files (POSIX platforms only; Windows fails closed).',
    schema: restoreBackupInputSchema,
    execute: (input: z.infer<typeof restoreBackupInputSchema>) => {
      const workspaceRoot = WorkspacePathResolver.resolveRootAlias(input.project_path, input.workspaceRoot);
      const backupDir = WorkspacePathResolver.resolveContainedPath(
        workspaceRoot,
        input.backupDirectory ?? '.flash-mem/exports'
      );
      const service = manager.getBundle(workspaceRoot).markdownRestoreService;
      return service.restore(backupDir, workspaceRoot);
    }
  };
}
