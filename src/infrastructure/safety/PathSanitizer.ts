import * as path from 'path';
import * as fs from 'fs-extra';

export class PathSanitizer {
  /**
   * Resolves a target path to an absolute path.
   * @param targetPath The input path (relative or absolute)
   */
  public static resolveRoot(targetPath: string): string {
    return this.resolveCanonicalPath(path.resolve(targetPath));
  }

  /**
   * Validates if a file path is strictly located within the resolved target root directory.
   * Prevents directory traversal attacks (CWE-22).
   * @param resolvedRoot The absolute target project root path
   * @param filePath The file or folder path to check
   */
  public static isWithinRoot(resolvedRoot: string, filePath: string): boolean {
    const canonicalRoot = this.resolveCanonicalPath(path.resolve(resolvedRoot));
    const canonicalFilePath = this.resolveCanonicalPath(path.resolve(filePath));
    const relative = path.relative(canonicalRoot, canonicalFilePath);

    // If the path goes outside the root, the relative path will start with '..'
    return !relative.startsWith('..') && !path.isAbsolute(relative);
  }

  /**
   * Sanitizes and verifies a sub-path within the resolved project root.
   * Throws an error if a directory traversal is detected.
   * @param resolvedRoot The absolute target project root path
   * @param subPath The sub-path to sanitize
   */
  public static sanitizeSubPath(resolvedRoot: string, subPath: string): string {
    const absolutePath = path.resolve(resolvedRoot, subPath);
    if (!this.isWithinRoot(resolvedRoot, absolutePath) && absolutePath !== resolvedRoot) {
      throw new Error(`Directory traversal detected: Path "${subPath}" escapes the workspace root "${resolvedRoot}"`);
    }
    return absolutePath;
  }

  private static resolveCanonicalPath(absolutePath: string): string {
    const missingSegments: string[] = [];
    let existingPath = absolutePath;

    while (true) {
      try {
        const canonicalExistingPath = fs.realpathSync.native(existingPath);
        return path.join(canonicalExistingPath, ...missingSegments);
      } catch (error: any) {
        if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') {
          throw error;
        }

        // lstat detects broken symlinks that existsSync treats as missing.
        if (error?.code === 'ENOENT') {
          try {
            if (fs.lstatSync(existingPath).isSymbolicLink()) {
              throw new Error(`Unable to resolve path safely: "${absolutePath}"`);
            }
          } catch (lstatError: any) {
            if (lstatError?.code !== 'ENOENT' && lstatError?.code !== 'ENOTDIR') {
              throw lstatError;
            }
          }
        }

        const parentPath = path.dirname(existingPath);
        if (parentPath === existingPath) {
          break;
        }
        missingSegments.unshift(path.basename(existingPath));
        existingPath = parentPath;
      }
    }

    return path.join(existingPath, ...missingSegments);
  }
}
