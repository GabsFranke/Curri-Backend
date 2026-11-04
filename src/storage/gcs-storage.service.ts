import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Storage as GcsStorageClient } from '@google-cloud/storage';
import type {
  StorageService,
  UploadedFileResponse,
  UploadOptions,
} from './storage.service.interface';
import { CacheableUrlMemo, cacheableUrlWindow } from './cacheable-url.util';
import {} from './storage.service.interface';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class GcsStorageService implements StorageService {
  private readonly storage: GcsStorageClient;
  private readonly bucketName: string;
  private readonly cacheableUrls = new CacheableUrlMemo();

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    const storageProvider = this.configService.get<string>('STORAGE_PROVIDER');
    const bucketNameFromConfig =
      this.configService.get<string>('GCS_BUCKET_NAME');

    if (storageProvider === 'gcs') {
      if (!bucketNameFromConfig) {
        this.logger.error(
          'GCS_BUCKET_NAME is not configured but STORAGE_PROVIDER is "gcs".',
        );
        throw new InternalServerErrorException(
          'GCS bucket name is not configured for GCS provider.',
        );
      }
      this.bucketName = bucketNameFromConfig;
      this.storage = new GcsStorageClient();
      this.logger.log(
        `GCSStorageService initialized for bucket: ${this.bucketName}`,
      );
    } else {
      this.bucketName = '';
      this.logger.log(
        'GCSStorageService instantiated but not configured as active provider.',
      );
    }
  }

  async upload(
    fileBuffer: Buffer,
    fileName: string,
    contentType: string,
    options?: UploadOptions,
  ): Promise<UploadedFileResponse> {
    const bucket = this.storage.bucket(this.bucketName);
    const file = bucket.file(fileName);

    try {
      // With Uniform Bucket-Level Access enabled, we can't use legacy ACLs
      // All files are uploaded as private, and access is controlled via:
      // 1. Bucket-level IAM policies (for truly public files)
      // 2. Signed URLs (for temporary access to private files)
      await file.save(fileBuffer, {
        metadata: {
          contentType,
          ...(options?.cacheControl && { cacheControl: options.cacheControl }),
        },
      });

      this.logger.log(
        `File ${fileName} uploaded to GCS bucket ${this.bucketName}.`,
      );

      return {
        path: fileName,
        url: `https://storage.googleapis.com/${this.bucketName}/${fileName}`,
      };
    } catch (e: unknown) {
      let logMessage = `Failed to upload ${fileName} to GCS bucket ${this.bucketName}.`;
      let errorStack: string | undefined = undefined;
      let specificErrorMessage: string | undefined;

      if (e instanceof Error) {
        specificErrorMessage = e.message;
        errorStack = e.stack;
      } else if (
        typeof e === 'object' &&
        e !== null &&
        'message' in e &&
        typeof e.message === 'string'
      ) {
        specificErrorMessage = (e as { message: string }).message;
      } else if (typeof e === 'string') {
        specificErrorMessage = e;
      }

      if (specificErrorMessage) {
        logMessage = `${logMessage} Error: ${specificErrorMessage}`;
      }
      this.logger.error(logMessage, errorStack);
      throw new InternalServerErrorException('GCS file upload failed.');
    }
  }

  async getDownloadUrl(filePath: string): Promise<string> {
    // Extract filename from path for Content-Disposition header
    const fileName = filePath.split('/').pop() || 'download.pdf';

    const options = {
      version: 'v4' as 'v2' | 'v4',
      action: 'read' as 'read' | 'write' | 'delete' | 'resumable',
      expires: Date.now() + 15 * 60 * 1000, // 15 minutes
      responseDisposition: `attachment; filename="${fileName}"`,
    };

    try {
      const [url] = await this.storage
        .bucket(this.bucketName)
        .file(filePath)
        .getSignedUrl(options);
      this.logger.log(
        `Generated signed URL for ${filePath} with download disposition`,
      );
      return url;
    } catch (e: unknown) {
      let logMessage: string;
      let errorStack: string | undefined = undefined;
      let specificErrorMessage: string | undefined;
      let errorCode: number | string | undefined;
      let isNotFound = false;

      if (e instanceof Error) {
        specificErrorMessage = e.message;
        errorStack = e.stack;
        if (typeof e === 'object' && e !== null && 'code' in e) {
          const potentialCode = (e as { code: unknown }).code;
          if (
            typeof potentialCode === 'number' ||
            typeof potentialCode === 'string'
          ) {
            errorCode = potentialCode;
          }
        }
        if (
          (specificErrorMessage &&
            specificErrorMessage.includes('No such object')) ||
          errorCode === 404
        ) {
          isNotFound = true;
        }
      } else if (typeof e === 'object' && e !== null) {
        const errObj = e as {
          message?: unknown;
          code?: unknown;
          stack?: unknown;
        };
        if (typeof errObj.message === 'string') {
          specificErrorMessage = errObj.message;
        }
        if (
          typeof errObj.code === 'number' ||
          typeof errObj.code === 'string'
        ) {
          errorCode = errObj.code;
        }
        if (typeof errObj.stack === 'string') {
          errorStack = errObj.stack;
        }
        if (
          (specificErrorMessage &&
            specificErrorMessage.includes('No such object')) ||
          errorCode === 404
        ) {
          isNotFound = true;
        }
      } else if (typeof e === 'string') {
        specificErrorMessage = e;
      }

      logMessage = `GCS Signed URL Error for ${filePath}.`;
      if (specificErrorMessage)
        logMessage += ` Message: ${specificErrorMessage}.`;
      if (errorCode) logMessage += ` Code: ${errorCode}.`;

      this.logger.error(logMessage, errorStack);

      if (isNotFound) {
        throw new NotFoundException(`File not found in GCS: ${filePath}`);
      }
      throw new InternalServerErrorException(
        'Could not generate download URL.',
      );
    }
  }

  async read(filePath: string): Promise<Buffer> {
    try {
      const [contents] = await this.storage
        .bucket(this.bucketName)
        .file(filePath)
        .download();
      return contents;
    } catch (e: unknown) {
      const details = e instanceof Error ? e.message : String(e);
      this.logger.error(`Failed to read ${filePath} from GCS: ${details}`);
      throw new InternalServerErrorException('GCS file read failed.');
    }
  }

  async delete(filePath: string): Promise<void> {
    try {
      await this.storage.bucket(this.bucketName).file(filePath).delete();
      this.logger.log(
        `File ${filePath} deleted from GCS bucket ${this.bucketName}.`,
      );
    } catch (e: unknown) {
      let logMessage: string;
      let errorStack: string | undefined = undefined;
      let specificErrorMessage: string | undefined;
      let errorCode: number | string | undefined;
      let isNotFound = false;

      if (e instanceof Error) {
        specificErrorMessage = e.message;
        errorStack = e.stack;
        if (typeof e === 'object' && e !== null && 'code' in e) {
          const potentialCode = (e as { code: unknown }).code;
          if (
            typeof potentialCode === 'number' ||
            typeof potentialCode === 'string'
          ) {
            errorCode = potentialCode;
          }
        }
        if (
          (specificErrorMessage &&
            specificErrorMessage.includes('No such object')) ||
          errorCode === 404
        ) {
          isNotFound = true;
        }
      } else if (typeof e === 'object' && e !== null) {
        const errObj = e as {
          message?: unknown;
          code?: unknown;
          stack?: unknown;
        };
        if (typeof errObj.message === 'string') {
          specificErrorMessage = errObj.message;
        }
        if (
          typeof errObj.code === 'number' ||
          typeof errObj.code === 'string'
        ) {
          errorCode = errObj.code;
        }
        if (typeof errObj.stack === 'string') {
          errorStack = errObj.stack;
        }
        if (
          (specificErrorMessage &&
            specificErrorMessage.includes('No such object')) ||
          errorCode === 404
        ) {
          isNotFound = true;
        }
      } else if (typeof e === 'string') {
        specificErrorMessage = e;
      }

      if (isNotFound) {
        let notFoundLog = `File not found for deletion: ${filePath} in GCS. Considered deleted.`;
        if (specificErrorMessage)
          notFoundLog += ` Original Message: "${specificErrorMessage}".`;
        if (errorCode) notFoundLog += ` Code: ${errorCode}.`;
        this.logger.warn(notFoundLog);
        return;
      }

      logMessage = `GCS Deletion Error for ${filePath}.`;
      if (specificErrorMessage)
        logMessage += ` Message: ${specificErrorMessage}.`;
      if (errorCode) logMessage += ` Code: ${errorCode}.`;

      this.logger.error(logMessage, errorStack);
      throw new InternalServerErrorException('GCS file deletion failed.');
    }
  }

  async listFiles(prefix: string): Promise<string[]> {
    try {
      const [files] = await this.storage
        .bucket(this.bucketName)
        .getFiles({ prefix });

      const fileUrls = files.map(
        (file) =>
          `https://storage.googleapis.com/${this.bucketName}/${file.name}`,
      );

      this.logger.log(
        `Listed ${fileUrls.length} files under prefix ${prefix} in GCS bucket ${this.bucketName}`,
      );
      return fileUrls;
    } catch (e: unknown) {
      let logMessage = `Failed to list files under prefix ${prefix} in GCS bucket ${this.bucketName}.`;
      let errorStack: string | undefined = undefined;
      let specificErrorMessage: string | undefined;

      if (e instanceof Error) {
        specificErrorMessage = e.message;
        errorStack = e.stack;
      } else if (
        typeof e === 'object' &&
        e !== null &&
        'message' in e &&
        typeof e.message === 'string'
      ) {
        specificErrorMessage = (e as { message: string }).message;
      } else if (typeof e === 'string') {
        specificErrorMessage = e;
      }

      if (specificErrorMessage) {
        logMessage = `${logMessage} Error: ${specificErrorMessage}`;
      }
      this.logger.error(logMessage, errorStack);
      throw new InternalServerErrorException('GCS file listing failed.');
    }
  }
  async copy(
    sourcePath: string,
    destinationPath: string,
  ): Promise<UploadedFileResponse> {
    try {
      const sourceFile = this.storage.bucket(this.bucketName).file(sourcePath);
      const destinationFile = this.storage
        .bucket(this.bucketName)
        .file(destinationPath);

      await sourceFile.copy(destinationFile);

      this.logger.log(
        `Copied file from ${sourcePath} to ${destinationPath} in GCS bucket ${this.bucketName}.`,
      );

      return {
        path: destinationPath,
        url: `https://storage.googleapis.com/${this.bucketName}/${destinationPath}`,
      };
    } catch (e: unknown) {
      let logMessage = `Failed to copy ${sourcePath} to ${destinationPath} in GCS bucket ${this.bucketName}.`;
      let errorStack: string | undefined = undefined;
      let specificErrorMessage: string | undefined;

      if (e instanceof Error) {
        specificErrorMessage = e.message;
        errorStack = e.stack;
      } else if (
        typeof e === 'object' &&
        e !== null &&
        'message' in e &&
        typeof e.message === 'string'
      ) {
        specificErrorMessage = (e as { message: string }).message;
      } else if (typeof e === 'string') {
        specificErrorMessage = e;
      }

      if (specificErrorMessage) {
        logMessage = `${logMessage} Error: ${specificErrorMessage}`;
      }
      this.logger.error(logMessage, errorStack);
      throw new InternalServerErrorException('GCS file copy failed.');
    }
  }

  getPathFromUrl(url: string): string {
    const prefix = `https://storage.googleapis.com/${this.bucketName}/`;
    if (!url.startsWith(prefix)) {
      this.logger.error(
        `URL "${url}" does not start with expected prefix "${prefix}".`,
      );
      throw new BadRequestException('Invalid GCS URL format.');
    }
    return url.substring(prefix.length);
  }

  /**
   * The object path to sign for a storage key, or null when the key is
   * already a URL to use as it is (a local path, or a URL on another host).
   */
  private signablePath(storageKey: string): string | null {
    // Check if it's a local URL (starts with /)
    if (storageKey.startsWith('/')) {
      return null;
    }

    const gcsPrefix = `https://storage.googleapis.com/${this.bucketName}/`;
    // Check if it's a GCS URL for our bucket — sign its path
    if (storageKey.startsWith(gcsPrefix)) {
      return storageKey.substring(gcsPrefix.length);
    }

    // Other full URLs (non-GCS) — use as-is
    if (storageKey.startsWith('http://') || storageKey.startsWith('https://')) {
      return null;
    }

    // Bare GCS path
    return storageKey;
  }

  async getPublicUrl(storageKey: string): Promise<string> {
    const storagePath = this.signablePath(storageKey);
    return storagePath === null
      ? storageKey
      : await this.getDownloadUrl(storagePath);
  }

  async getCacheableUrl(storageKey: string): Promise<string> {
    const storagePath = this.signablePath(storageKey);
    if (storagePath === null) {
      return storageKey;
    }

    const { startsAt, expiresAt } = cacheableUrlWindow();
    const known = this.cacheableUrls.get(storagePath, startsAt);
    if (known) {
      return known;
    }

    try {
      // V4 signs the time it is "accessible at" into the URL: pinned to the
      // start of the hour, the URL is the same for every request this hour.
      const [url] = await this.storage
        .bucket(this.bucketName)
        .file(storagePath)
        .getSignedUrl({
          version: 'v4',
          action: 'read',
          accessibleAt: startsAt,
          expires: expiresAt,
        });
      this.cacheableUrls.set(storagePath, startsAt, url);
      return url;
    } catch (e: unknown) {
      this.logger.error(
        `Failed to generate a cacheable signed URL for ${storagePath}: ${e instanceof Error ? e.message : String(e)}`,
        e instanceof Error ? e.stack : undefined,
      );
      throw new InternalServerErrorException('Could not sign the file URL.');
    }
  }
}
