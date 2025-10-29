/**
 * Utility functions for sanitizing file paths and user identifiers
 * to prevent path traversal attacks and filesystem errors.
 */

/**
 * Sanitize a filename to prevent path traversal and invalid characters.
 * Removes or replaces characters that are invalid in filesystems or could be used for attacks.
 *
 * @param filename - The original filename from user input
 * @returns Sanitized filename safe for storage paths
 *
 * @example
 * sanitizeFilename('../../../etc/passwd') // returns '_.._.._.._etc_passwd'
 * sanitizeFilename('my file?.txt') // returns 'my file_.txt'
 */
export function sanitizeFilename(filename: string): string {
  // Remove path traversal sequences and invalid filesystem characters
  // Replace: \ / ? : * " < > | and any control characters (0x00-0x1f)
  // eslint-disable-next-line no-control-regex
  return filename.replace(/[\\/?:*"<>|\x00-\x1f]/g, '_');
}

/**
 * Sanitize a user ID for use in storage paths.
 * This handles Auth0 user IDs which may contain pipe characters (|) and other special characters.
 *
 * @param userId - The user ID (e.g., Auth0 user ID like "google-oauth2|117741528616919938315")
 * @returns Sanitized user ID safe for file paths (e.g., "google-oauth2_117741528616919938315")
 *
 * @example
 * sanitizeUserIdForStorage('google-oauth2|123456') // returns 'google-oauth2_123456'
 * sanitizeUserIdForStorage('auth0|user:123') // returns 'auth0_user_123'
 */
export function sanitizeUserIdForStorage(userId: string): string {
  // Replace characters that are problematic in Windows file paths
  // Replace: | : * ? " < > and any control characters
  // eslint-disable-next-line no-control-regex
  return userId.replace(/[|:*?"<>\x00-\x1f]/g, '_');
}

/**
 * Sanitize a full file path for storage.
 * This is used by storage services to ensure the entire path is safe.
 *
 * @param filePath - The file path to sanitize
 * @returns Sanitized file path
 *
 * @example
 * sanitizeStoragePath('users/123/file?.txt') // returns 'users/123/file_.txt'
 */
export function sanitizeStoragePath(filePath: string): string {
  // Same as sanitizeUserIdForStorage but kept separate for clarity
  // This matches the logic in local-storage.service.ts
  // eslint-disable-next-line no-control-regex
  return filePath.replace(/[|:*?"<>\x00-\x1f]/g, '_');
}
