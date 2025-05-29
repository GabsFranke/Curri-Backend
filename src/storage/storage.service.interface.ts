export interface UploadedFileResponse {
  path: string; // The path where the file is stored (e.g., relative path on server, GCS object key)
  url: string; // A publicly accessible URL or a URL that can be used to retrieve the file
}

export interface StorageService {
  upload(
    fileBuffer: Buffer,
    fileName: string,
    contentType: string,
  ): Promise<UploadedFileResponse>;

  getDownloadUrl(filePath: string): Promise<string>;

  delete(filePath: string): Promise<void>;
}

// It can be useful to define a token for dependency injection
export const STORAGE_SERVICE = 'StorageService';
