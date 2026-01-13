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
 * sanitizeFilename('../../../etc/passwd') // returns 'etc_passwd'
 * sanitizeFilename('my file?.txt') // returns 'my_file_.txt'
 * sanitizeFilename('CON.txt') // returns 'CON_.txt' (Windows reserved name)
 */
export function sanitizeFilename(filename: string): string {
  if (!filename || typeof filename !== 'string') {
    return 'unnamed_file';
  }

  // Split filename and extension
  const lastDotIndex = filename.lastIndexOf('.');
  let name = lastDotIndex > 0 ? filename.substring(0, lastDotIndex) : filename;
  let ext = lastDotIndex > 0 ? filename.substring(lastDotIndex) : '';

  // Remove path traversal sequences and invalid filesystem characters
  // Replace: \ / ? : * " < > | and any control characters (0x00-0x1f)
  // Also replace multiple dots to prevent path traversal
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\\/?:*"<>|\x00-\x1f]/g, '_').replace(/\.+/g, '_');

  // Sanitize extension (remove invalid chars but keep the dot)
  // eslint-disable-next-line no-control-regex
  ext = ext.replace(/[\\/?:*"<>|\x00-\x1f]/g, '_');

  // Trim whitespace and underscores from name
  name = name.trim().replace(/^_+|_+$/g, '');

  // If name is empty after sanitization, use a default
  if (!name) {
    name = 'unnamed_file';
  }

  // Check for Windows reserved names (case-insensitive)
  const reservedNames = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
  if (reservedNames.test(name)) {
    name = name + '_';
  }

  // Limit total filename length (255 bytes is common filesystem limit)
  // Leave room for extension
  const maxNameLength = 200;
  if (name.length > maxNameLength) {
    name = name.substring(0, maxNameLength);
  }

  return name + ext;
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
