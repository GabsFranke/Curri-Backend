import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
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
    this.publicBaseUrl = this.configService.get<string>(
      'LOCAL_STORAGE_PUBLIC_URL',
      '/static',
    );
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
    const fileExtension = path.extname(originalFileName);
    const uniqueFileName = `${uuidv4()}${fileExtension}`;
    // For CVs, we might want a subdirectory, e.g., 'cvs'
    const relativeFilePath = path.join('cvs', uniqueFileName); // Store CVs in a 'cvs' subdirectory
    const absoluteFilePath = path.join(this.baseStoragePath, relativeFilePath);

    try {
      // Ensure subdirectory exists
      await fs.mkdir(path.dirname(absoluteFilePath), { recursive: true });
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
      if (error instanceof Error) {
        // errorMessage could be error.message for more details
        errorStack = error.stack;
      }
      this.logger.error(errorMessage, errorStack);
      throw new InternalServerErrorException('File upload failed.');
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
