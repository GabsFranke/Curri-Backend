import {
  sanitizeFilename,
  sanitizeUserIdForStorage,
  sanitizeStoragePath,
} from '../path-sanitization.utils';

describe('Path Sanitization Utils', () => {
  describe('sanitizeFilename', () => {
    it('should remove path traversal sequences', () => {
      expect(sanitizeFilename('../../../etc/passwd')).toBe(
        '.._.._.._etc_passwd',
      );
      expect(sanitizeFilename('..\\..\\windows\\system32')).toBe(
        '.._.._windows_system32',
      );
    });

    it('should replace invalid filesystem characters', () => {
      expect(sanitizeFilename('file?.txt')).toBe('file_.txt');
      expect(sanitizeFilename('file:name.txt')).toBe('file_name.txt');
      expect(sanitizeFilename('file*name.txt')).toBe('file_name.txt');
      expect(sanitizeFilename('file"name.txt')).toBe('file_name.txt');
      expect(sanitizeFilename('file<name>.txt')).toBe('file_name_.txt');
      expect(sanitizeFilename('file|name.txt')).toBe('file_name.txt');
    });

    it('should handle control characters', () => {
      expect(sanitizeFilename('file\x00name.txt')).toBe('file_name.txt');
      expect(sanitizeFilename('file\x1fname.txt')).toBe('file_name.txt');
    });

    it('should preserve valid filenames', () => {
      expect(sanitizeFilename('valid-file_name.txt')).toBe(
        'valid-file_name.txt',
      );
      expect(sanitizeFilename('my document (1).pdf')).toBe(
        'my document (1).pdf',
      );
    });
  });

  describe('sanitizeUserIdForStorage', () => {
    it('should sanitize Auth0 user IDs with pipe characters', () => {
      expect(sanitizeUserIdForStorage('google-oauth2|123456')).toBe(
        'google-oauth2_123456',
      );
      expect(sanitizeUserIdForStorage('auth0|user123')).toBe('auth0_user123');
    });

    it('should replace problematic Windows path characters', () => {
      expect(sanitizeUserIdForStorage('user:123')).toBe('user_123');
      expect(sanitizeUserIdForStorage('user*123')).toBe('user_123');
      expect(sanitizeUserIdForStorage('user?123')).toBe('user_123');
      expect(sanitizeUserIdForStorage('user"123')).toBe('user_123');
      expect(sanitizeUserIdForStorage('user<123>')).toBe('user_123_');
    });

    it('should preserve valid user IDs', () => {
      expect(sanitizeUserIdForStorage('user-123')).toBe('user-123');
      expect(sanitizeUserIdForStorage('user_123')).toBe('user_123');
    });
  });

  describe('sanitizeStoragePath', () => {
    it('should sanitize full storage paths', () => {
      expect(sanitizeStoragePath('users/123/file?.txt')).toBe(
        'users/123/file_.txt',
      );
      expect(sanitizeStoragePath('path|with:invalid*chars')).toBe(
        'path_with_invalid_chars',
      );
    });

    it('should preserve valid paths', () => {
      expect(sanitizeStoragePath('users/123/documents/file.pdf')).toBe(
        'users/123/documents/file.pdf',
      );
    });
  });
});
