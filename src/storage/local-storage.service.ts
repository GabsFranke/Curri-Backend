import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as path from 'path';
import type {
  StorageService,
  UploadedFileResponse,
} from './storage.service.interface';
import {} from './storage.service.interface';
import { LoggerService } from 'src/logger/logger.service';
import { sanitizeStoragePath } from 'src/common/utils/path-sanitization.utils';

@Injectable()
export class LocalStorageService implements StorageService {
  private readonly baseStoragePath: string;
  private readonly publicBaseUrl: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.baseStoragePath = this.configService.get<string>(
      'LOCAL_STORAGE_PATH',
      'uploads',
    );

    // Construct full backend URL for static assets
    const backendUrl = this.configService.get<string>(
      'BACKEND_URL',
      'http://localhost:3001',
    );
    this.publicBaseUrl = `${backendUrl}/static`;

    void this.ensureBaseDirectoryExists();
  }

  private async ensureBaseDirectoryExists(): Promise<void> {
    try {
      await fs.mkdir(this.baseStoragePath, { recursive: true });
      this.logger.log(
        `Base storage directory ensured: ${this.baseStoragePath}`,
      );
    } catch (error) {
      const errorMessage = `Failed to create base storage directory: ${this.baseStoragePath}`;
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        // errorMessage could be error.message if more specific details are needed
        errorStack = error.stack;
      }
      this.logger.error(errorMessage, errorStack);
      throw new InternalServerErrorException(
        'Could not initialize local storage directory.',
      );
    }
  }

  async upload(
    fileBuffer: Buffer,
    filePath: string,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    contentType: string,
  ): Promise<UploadedFileResponse> {
    // Use the provided fileName as the relative path
    // This allows callers to specify the full path structure (e.g., 'users/123/thumbnails/file.jpg')
    // Sanitize the path using shared utility to prevent path traversal and invalid characters
    const sanitizedFilePath = sanitizeStoragePath(filePath);
    // Normalize path separators for the current OS
    const relativeFilePath = sanitizedFilePath.replace(/\//g, path.sep);
    const absoluteFilePath = path.join(this.baseStoragePath, relativeFilePath);

    try {
      // Ensure subdirectory exists
      const directory = path.dirname(absoluteFilePath);
      this.logger.log(`Creating directory if needed: ${directory}`);
      await fs.mkdir(directory, { recursive: true });

      this.logger.log(`Writing file to: ${absoluteFilePath}`);
      await fs.writeFile(absoluteFilePath, fileBuffer);
      this.logger.log(`File uploaded locally: ${absoluteFilePath}`);

      const fileUrl = `${this.publicBaseUrl}/${relativeFilePath.replace(/\\/g, '/')}`; // Ensure forward slashes for URL

      return {
        path: relativeFilePath, // Store relative path
        url: fileUrl,
      };
    } catch (error) {
      const errorMessage = `Failed to upload file to ${absoluteFilePath}`;
      let errorStack: string | undefined = undefined;
      let errorDetails = '';
      if (error instanceof Error) {
        errorDetails = error.message;
        errorStack = error.stack;
      }
      this.logger.error(`${errorMessage}: ${errorDetails}`, errorStack);
      throw new InternalServerErrorException(
        `File upload failed: ${errorDetails}`,
      );
    }
  }

  async getDownloadUrl(filePath: string): Promise<string> {
    // For local storage, the URL is typically constructed directly.
    // We need to ensure the file exists before returning a URL.
    const absoluteFilePath = path.join(this.baseStoragePath, filePath);
    try {
      await fs.access(absoluteFilePath); // Check if file exists
      const fileUrl = `${this.publicBaseUrl}/${filePath.replace(/\\/g, '/')}`;
      return fileUrl;
    } catch (e) {
      this.logger.warn(
        `File not found at ${absoluteFilePath} for getDownloadUrl ${e}`,
      );
      throw new NotFoundException('File not found.');
    }
  }

  async read(filePath: string): Promise<Buffer> {
    const relativeFilePath = sanitizeStoragePath(filePath).replace(
      /\//g,
      path.sep,
    );
    const absoluteFilePath = path.join(this.baseStoragePath, relativeFilePath);
    try {
      return await fs.readFile(absoluteFilePath);
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to read file at ${absoluteFilePath}: ${details}`,
      );
      throw new InternalServerErrorException('File read failed.');
    }
  }

  async delete(filePath: string): Promise<void> {
    const absoluteFilePath = path.join(this.baseStoragePath, filePath);
    try {
      await fs.unlink(absoluteFilePath);
      this.logger.log(`File deleted locally: ${absoluteFilePath}`);
    } catch (error) {
      const errorMessage = `Failed to delete file at ${absoluteFilePath}`;
      let errorStack: string | undefined = undefined;
      let errorCode: string | undefined = undefined;

      if (typeof error === 'object' && error !== null && 'code' in error) {
        errorCode = (error as { code: string }).code;
      }
      if (error instanceof Error) {
        // errorMessage could be error.message for more details
        errorStack = error.stack;
      }

      // If file doesn't exist, it's a "successful" deletion in terms of state.
      if (errorCode === 'ENOENT') {
        this.logger.warn(
          `File not found for deletion (ENOENT): ${absoluteFilePath}`,
        );
        return;
      }

      this.logger.error(errorMessage, errorStack);
      throw new InternalServerErrorException('File deletion failed.');
    }
  }

  async listFiles(prefix: string): Promise<string[]> {
    const absolutePrefix = path.join(this.baseStoragePath, prefix);
    const fileUrls: string[] = [];

    try {
      // Check if directory exists
      try {
        await fs.access(absolutePrefix);
      } catch {
        // Directory doesn't exist, return empty array
        this.logger.warn(`Directory not found: ${absolutePrefix}`);
        return [];
      }

      // Recursively walk directory
      const walkDirectory = async (dir: string): Promise<void> => {
        const entries = await fs.readdir(dir, { withFileTypes: true });

        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);

          if (entry.isDirectory()) {
            await walkDirectory(fullPath);
          } else if (entry.isFile()) {
            // Convert absolute path to relative path from baseStoragePath
            const relativePath = path.relative(this.baseStoragePath, fullPath);
            const fileUrl = `${this.publicBaseUrl}/${relativePath.replace(/\\/g, '/')}`;
            fileUrls.push(fileUrl);
          }
        }
      };

      await walkDirectory(absolutePrefix);
      this.logger.log(`Listed ${fileUrls.length} files under ${prefix}`);
      return fileUrls;
    } catch (error) {
      const errorMessage = `Failed to list files under ${prefix}`;
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorStack = error.stack;
      }
      this.logger.error(errorMessage, errorStack);
      throw new InternalServerErrorException('Failed to list files');
    }
  }
  async copy(
    sourcePath: string,
    destinationPath: string,
  ): Promise<UploadedFileResponse> {
    const absoluteSourcePath = path.join(this.baseStoragePath, sourcePath);
    const absoluteDestinationPath = path.join(
      this.baseStoragePath,
      destinationPath,
    );

    try {
      // Ensure destination directory exists
      const directory = path.dirname(absoluteDestinationPath);
      await fs.mkdir(directory, { recursive: true });

      // Copy the file
      await fs.copyFile(absoluteSourcePath, absoluteDestinationPath);
      this.logger.log(
        `Copied file locally from ${absoluteSourcePath} to ${absoluteDestinationPath}`,
      );

      const fileUrl = `${this.publicBaseUrl}/${destinationPath.replace(/\\/g, '/')}`;

      return {
        path: destinationPath,
        url: fileUrl,
      };
    } catch (error) {
      const errorMessage = `Failed to copy file from ${absoluteSourcePath} to ${absoluteDestinationPath}`;
      let errorStack: string | undefined = undefined;
      let errorDetails = '';
      if (error instanceof Error) {
        errorDetails = error.message;
        errorStack = error.stack;
      }
      this.logger.error(`${errorMessage}: ${errorDetails}`, errorStack);
      throw new InternalServerErrorException(
        `File copy failed: ${errorDetails}`,
      );
    }
  }
  getPathFromUrl(url: string): string {
    if (!url.startsWith(this.publicBaseUrl)) {
      this.logger.warn(
        `URL "${url}" does not match the expected public base URL "${this.publicBaseUrl}".`,
      );
      throw new BadRequestException('Invalid URL for local storage provider.');
    }
    // Remove the base URL and the leading slash to get the relative path
    return url.substring(this.publicBaseUrl.length + 1);
  }

  async getPublicUrl(storageKey: string): Promise<string> {
    // Check if it's a local URL (starts with /)
    if (storageKey.startsWith('/')) {
      // Local storage - return the URL as-is
      return storageKey;
    }

    // Check if it's already a full public URL (starts with http:// or https://)
    if (storageKey.startsWith('http://') || storageKey.startsWith('https://')) {
      // Already a public URL, return as-is
      return storageKey;
    }

    // For local storage, if it's a relative path, construct the full URL
    const storagePath = this.getPathFromUrl(storageKey);
    return await this.getDownloadUrl(storagePath);
  }

  async getCacheableUrl(storageKey: string): Promise<string> {
    // Local URLs carry no signature: they are the same on every request.
    return this.getPublicUrl(storageKey);
  }
}
