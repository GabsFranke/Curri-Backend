import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  StorageService,
  UploadedFileResponse,
} from './storage.service.interface';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class LocalStorageService implements StorageService {
  private readonly baseStoragePath: string;
  private readonly publicBaseUrl: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('storage');
    this.baseStoragePath = this.configService.get<string>(
      'LOCAL_STORAGE_PATH',
      'uploads',
    );
    
    // Construct full backend URL for static assets
    const backendUrl = this.configService.get<string>('BACKEND_URL', 'http://localhost:3001');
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
    originalFileName: string,
  ): Promise<UploadedFileResponse> {
    // Use the provided fileName as the relative path
    // This allows callers to specify the full path structure (e.g., 'users/123/thumbnails/file.jpg')
    // Sanitize the path by replacing invalid characters for Windows
    // Replace pipe (|), colon (:), asterisk (*), question mark (?), quote ("), less than (<), greater than (>), and vertical bar (|)
    const sanitizedFileName = originalFileName.replace(/[|:*?"<>]/g, '_');
    // Normalize path separators for the current OS
    const relativeFilePath = sanitizedFileName.replace(/\//g, path.sep);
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
}
