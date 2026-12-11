import * as path from 'path';
import { PathSanitizer } from '../infrastructure/safety/PathSanitizer';

export class WorkspacePathResolver {
  public static resolveProjectRoot(projectPath: string): string {
    return PathSanitizer.resolveRoot(projectPath);
  }

  public static resolveRootAlias(projectPath: string, candidate?: string): string {
    const projectRoot = this.resolveProjectRoot(projectPath);
    if (candidate === undefined) {
      return projectRoot;
    }

    const resolvedCandidate = this.resolveCandidate(projectRoot, candidate);
    if (resolvedCandidate !== projectRoot) {
      throw new Error(`Workspace path "${candidate}" does not match project_path "${projectRoot}"`);
    }

    return projectRoot;
  }

  public static resolveRootAliases(
    projectPath: string,
    aliases: Array<[string, string | undefined]>
  ): string {
    const projectRoot = this.resolveProjectRoot(projectPath);
    for (const [name, candidate] of aliases) {
      if (candidate === undefined) {
        continue;
      }

      const resolvedCandidate = this.resolveCandidate(projectRoot, candidate);
      if (resolvedCandidate !== projectRoot) {
        throw new Error(`Workspace path alias "${name}" does not match project_path "${projectRoot}"`);
      }
    }

    return projectRoot;
  }

  public static resolveContainedPath(projectPath: string, candidate?: string): string {
    const projectRoot = this.resolveProjectRoot(projectPath);
    if (candidate === undefined) {
      return projectRoot;
    }

    const resolvedCandidate = this.resolveCandidate(projectRoot, candidate);
    if (!PathSanitizer.isWithinRoot(projectRoot, resolvedCandidate)) {
      throw new Error(`Path "${candidate}" escapes workspace "${projectRoot}"`);
    }

    return resolvedCandidate;
  }

  private static resolveCandidate(projectRoot: string, candidate: string): string {
    return PathSanitizer.resolveRoot(
      path.isAbsolute(candidate) ? candidate : path.resolve(projectRoot, candidate)
    );
  }
}
