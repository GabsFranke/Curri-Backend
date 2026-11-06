export interface UploadedFileResponse {
  path: string; // The path where the file is stored (e.g., relative path on server, GCS object key)
  url: string; // A publicly accessible URL or a URL that can be used to retrieve the file
}

/** Optional settings of an uploaded file. */
export interface UploadOptions {
  /** The Cache-Control the storage serves the file with (e.g. 'private, max-age=3600'). */
  cacheControl?: string;
}

export interface StorageService {
  upload(
    fileBuffer: Buffer,
    fileName: string,
    contentType: string,
    options?: UploadOptions,
  ): Promise<UploadedFileResponse>;

  getDownloadUrl(filePath: string): Promise<string>;

  delete(filePath: string): Promise<void>;

  /**
   * Read a stored file into memory.
   * @param filePath - The relative storage path of the file.
   * @throws when the file is missing or cannot be read.
   */
  read(filePath: string): Promise<Buffer>;

  /**
   * Copy a file from a source path to a destination path within the storage.
   * @param sourcePath - The path of the file to copy.
   * @param destinationPath - The path where the file should be copied to.
   * @returns A promise that resolves with the path and URL of the new file.
   */
  copy(
    sourcePath: string,
    destinationPath: string,
  ): Promise<UploadedFileResponse>;

  /**
   * List all files under a given prefix/directory
   * @param prefix - The directory prefix to list files from (e.g., 'thumbnails/')
   * @returns Array of file URLs
   */
  listFiles(prefix: string): Promise<string[]>;
  /**
   * Converts a public URL back to a relative storage path.
   * @param url - The public URL of the file.
   * @returns The relative storage path (e.g., 'thumbnails/user/file.jpg').
   */
  getPathFromUrl(url: string): string;

  /**
   * Resolves a storage key (which can be either a local path or a full storage URL)
   * into a publicly accessible URL. This method handles both local storage paths
   * (which start with '/') and cloud storage URLs transparently.
   * @param storageKey - The storage location key (local path or full URL).
   * @returns A promise that resolves to a publicly accessible URL (signed URL for cloud storage, direct URL for local).
   */
  getPublicUrl(storageKey: string): Promise<string>;

  /**
   * Like getPublicUrl, but the URL stays the same for the whole current hour
   * (signed from the start of the hour, valid for two hours), so a browser can
   * cache the file under it. Served inline, for images such as thumbnails.
   * @param storageKey - The storage location key (local path or full URL).
   */
  getCacheableUrl(storageKey: string): Promise<string>;
}

// It can be useful to define a token for dependency injection
export const STORAGE_SERVICE = 'StorageService';
