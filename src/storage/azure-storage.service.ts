import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BlobServiceClient,
  StorageSharedKeyCredential,
  generateBlobSASQueryParameters,
  BlobSASPermissions,
} from '@azure/storage-blob';
import type {
  StorageService,
  UploadedFileResponse,
  UploadOptions,
} from './storage.service.interface';
import { CacheableUrlMemo, cacheableUrlWindow } from './cacheable-url.util';
import {} from './storage.service.interface';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class AzureStorageService implements StorageService {
  private readonly blobServiceClient: BlobServiceClient;
  private readonly containerName: string;
  private readonly accountName: string;
  private readonly accountKey: string;
  private readonly cacheableUrls = new CacheableUrlMemo();

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    const storageProvider = this.configService.get<string>('STORAGE_PROVIDER');
    const containerNameFromConfig = this.configService.get<string>(
      'AZURE_STORAGE_CONTAINER_NAME',
    );
    const accountNameFromConfig = this.configService.get<string>(
      'AZURE_STORAGE_ACCOUNT_NAME',
    );
    const accountKeyFromConfig = this.configService.get<string>(
      'AZURE_STORAGE_ACCOUNT_KEY',
    );

    if (storageProvider === 'azure') {
      if (!containerNameFromConfig) {
        this.logger.error(
          'AZURE_STORAGE_CONTAINER_NAME is not configured but STORAGE_PROVIDER is "azure".',
        );
        throw new InternalServerErrorException(
          'Azure container name is not configured for Azure provider.',
        );
      }
      if (!accountNameFromConfig) {
        this.logger.error(
          'AZURE_STORAGE_ACCOUNT_NAME is not configured but STORAGE_PROVIDER is "azure".',
        );
        throw new InternalServerErrorException(
          'Azure account name is not configured for Azure provider.',
        );
      }
      if (!accountKeyFromConfig) {
        this.logger.error(
          'AZURE_STORAGE_ACCOUNT_KEY is not configured but STORAGE_PROVIDER is "azure".',
        );
        throw new InternalServerErrorException(
          'Azure account key is not configured for Azure provider.',
        );
      }

      this.containerName = containerNameFromConfig;
      this.accountName = accountNameFromConfig;
      this.accountKey = accountKeyFromConfig;

      const sharedKeyCredential = new StorageSharedKeyCredential(
        this.accountName,
        this.accountKey,
      );

      this.blobServiceClient = new BlobServiceClient(
        `https://${this.accountName}.blob.core.windows.net`,
        sharedKeyCredential,
      );

      this.logger.log(
        `AzureStorageService initialized for container: ${this.containerName}`,
      );
    } else {
      this.containerName = '';
      this.accountName = '';
      this.accountKey = '';
      this.logger.log(
        'AzureStorageService instantiated but not configured as active provider.',
      );
    }
  }

  async upload(
    fileBuffer: Buffer,
    fileName: string,
    contentType: string,
    options?: UploadOptions,
  ): Promise<UploadedFileResponse> {
    const containerClient = this.blobServiceClient.getContainerClient(
      this.containerName,
    );
    const blockBlobClient = containerClient.getBlockBlobClient(fileName);

    try {
      await blockBlobClient.upload(fileBuffer, fileBuffer.length, {
        blobHTTPHeaders: {
          blobContentType: contentType,
          ...(options?.cacheControl && {
            blobCacheControl: options.cacheControl,
          }),
        },
      });

      this.logger.log(
        `File ${fileName} uploaded to Azure container ${this.containerName}.`,
      );

      return {
        path: fileName,
        url: `https://${this.accountName}.blob.core.windows.net/${this.containerName}/${fileName}`,
      };
    } catch (e: unknown) {
      let logMessage = `Failed to upload ${fileName} to Azure container ${this.containerName}.`;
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
      throw new InternalServerErrorException('Azure file upload failed.');
    }
  }

  async getDownloadUrl(filePath: string): Promise<string> {
    // Extract filename from path for Content-Disposition header
    const fileName = filePath.split('/').pop() || 'download.pdf';

    try {
      const containerClient = this.blobServiceClient.getContainerClient(
        this.containerName,
      );
      const blobClient = containerClient.getBlobClient(filePath);

      // Check if blob exists
      const exists = await blobClient.exists();
      if (!exists) {
        throw new NotFoundException(`File not found in Azure: ${filePath}`);
      }

      // Generate SAS token
      const sharedKeyCredential = new StorageSharedKeyCredential(
        this.accountName,
        this.accountKey,
      );

      const sasOptions = {
        containerName: this.containerName,
        blobName: filePath,
        permissions: BlobSASPermissions.parse('r'), // read permission
        startsOn: new Date(),
        expiresOn: new Date(new Date().valueOf() + 15 * 60 * 1000), // 15 minutes
        contentDisposition: `attachment; filename="${fileName}"`,
      };

      const sasToken = generateBlobSASQueryParameters(
        sasOptions,
        sharedKeyCredential,
      ).toString();

      const url = `${blobClient.url}?${sasToken}`;

      this.logger.log(
        `Generated SAS URL for ${filePath} with download disposition`,
      );
      return url;
    } catch (e: unknown) {
      let logMessage: string;
      let errorStack: string | undefined = undefined;
      let specificErrorMessage: string | undefined;
      let errorCode: number | string | undefined;
      let isNotFound = false;

      if (e instanceof NotFoundException) {
        throw e;
      }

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
          (specificErrorMessage && specificErrorMessage.includes('NotFound')) ||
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
          (specificErrorMessage && specificErrorMessage.includes('NotFound')) ||
          errorCode === 404
        ) {
          isNotFound = true;
        }
      } else if (typeof e === 'string') {
        specificErrorMessage = e;
      }

      logMessage = `Azure SAS URL Error for ${filePath}.`;
      if (specificErrorMessage)
        logMessage += ` Message: ${specificErrorMessage}.`;
      if (errorCode) logMessage += ` Code: ${errorCode}.`;

      this.logger.error(logMessage, errorStack);

      if (isNotFound) {
        throw new NotFoundException(`File not found in Azure: ${filePath}`);
      }
      throw new InternalServerErrorException(
        'Could not generate download URL.',
      );
    }
  }

  async read(filePath: string): Promise<Buffer> {
    try {
      return await this.blobServiceClient
        .getContainerClient(this.containerName)
        .getBlobClient(filePath)
        .downloadToBuffer();
    } catch (e: unknown) {
      const details = e instanceof Error ? e.message : String(e);
      this.logger.error(`Failed to read ${filePath} from Azure: ${details}`);
      throw new InternalServerErrorException('Azure file read failed.');
    }
  }

  async delete(filePath: string): Promise<void> {
    try {
      const containerClient = this.blobServiceClient.getContainerClient(
        this.containerName,
      );
      const blobClient = containerClient.getBlobClient(filePath);

      await blobClient.delete();
      this.logger.log(
        `File ${filePath} deleted from Azure container ${this.containerName}.`,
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
            (specificErrorMessage.includes('NotFound') ||
              specificErrorMessage.includes('BlobNotFound'))) ||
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
            (specificErrorMessage.includes('NotFound') ||
              specificErrorMessage.includes('BlobNotFound'))) ||
          errorCode === 404
        ) {
          isNotFound = true;
        }
      } else if (typeof e === 'string') {
        specificErrorMessage = e;
      }

      if (isNotFound) {
        let notFoundLog = `File not found for deletion: ${filePath} in Azure. Considered deleted.`;
        if (specificErrorMessage)
          notFoundLog += ` Original Message: "${specificErrorMessage}".`;
        if (errorCode) notFoundLog += ` Code: ${errorCode}.`;
        this.logger.warn(notFoundLog);
        return;
      }

      logMessage = `Azure Deletion Error for ${filePath}.`;
      if (specificErrorMessage)
        logMessage += ` Message: ${specificErrorMessage}.`;
      if (errorCode) logMessage += ` Code: ${errorCode}.`;

      this.logger.error(logMessage, errorStack);
      throw new InternalServerErrorException('Azure file deletion failed.');
    }
  }

  async listFiles(prefix: string): Promise<string[]> {
    try {
      const containerClient = this.blobServiceClient.getContainerClient(
        this.containerName,
      );
      const fileUrls: string[] = [];

      for await (const blob of containerClient.listBlobsFlat({ prefix })) {
        fileUrls.push(
          `https://${this.accountName}.blob.core.windows.net/${this.containerName}/${blob.name}`,
        );
      }

      this.logger.log(
        `Listed ${fileUrls.length} files under prefix ${prefix} in Azure container ${this.containerName}`,
      );
      return fileUrls;
    } catch (e: unknown) {
      let logMessage = `Failed to list files under prefix ${prefix} in Azure container ${this.containerName}.`;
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
      throw new InternalServerErrorException('Azure file listing failed.');
    }
  }

  async copy(
    sourcePath: string,
    destinationPath: string,
  ): Promise<UploadedFileResponse> {
    try {
      const containerClient = this.blobServiceClient.getContainerClient(
        this.containerName,
      );
      const sourceBlob = containerClient.getBlobClient(sourcePath);
      const destinationBlob = containerClient.getBlobClient(destinationPath);

      const copyPoller = await destinationBlob.beginCopyFromURL(sourceBlob.url);
      await copyPoller.pollUntilDone();

      this.logger.log(
        `Copied file from ${sourcePath} to ${destinationPath} in Azure container ${this.containerName}.`,
      );

      return {
        path: destinationPath,
        url: `https://${this.accountName}.blob.core.windows.net/${this.containerName}/${destinationPath}`,
      };
    } catch (e: unknown) {
      let logMessage = `Failed to copy ${sourcePath} to ${destinationPath} in Azure container ${this.containerName}.`;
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
      throw new InternalServerErrorException('Azure file copy failed.');
    }
  }

  getPathFromUrl(url: string): string {
    const prefix = `https://${this.accountName}.blob.core.windows.net/${this.containerName}/`;
    if (!url.startsWith(prefix)) {
      this.logger.error(
        `URL "${url}" does not start with expected prefix "${prefix}".`,
      );
      throw new BadRequestException('Invalid Azure Blob Storage URL format.');
    }
    return url.substring(prefix.length);
  }

  async getPublicUrl(storageKey: string): Promise<string> {
    // Check if it's a local URL (starts with /)
    if (storageKey.startsWith('/')) {
      // Local storage - return the URL as-is
      this.logger.log(`Returning local storage URL: ${storageKey}`);
      return storageKey;
    }

    // Azure - extract path and generate SAS URL
    this.logger.log(`Generating SAS URL for Azure storage key: ${storageKey}`);
    const storagePath = this.getPathFromUrl(storageKey);
    return await this.getDownloadUrl(storagePath);
  }

  getCacheableUrl(storageKey: string): Promise<string> {
    // Local storage - return the URL as-is
    if (storageKey.startsWith('/')) {
      return Promise.resolve(storageKey);
    }

    const filePath = this.getPathFromUrl(storageKey);
    const { startsAt, expiresAt } = cacheableUrlWindow();
    const known = this.cacheableUrls.get(filePath, startsAt);
    if (known) {
      return Promise.resolve(known);
    }

    try {
      // Signing a SAS token is local work: no request to Azure.
      const blobClient = this.blobServiceClient
        .getContainerClient(this.containerName)
        .getBlobClient(filePath);
      // A fixed start and expiry give the same SAS token all hour.
      const sasToken = generateBlobSASQueryParameters(
        {
          containerName: this.containerName,
          blobName: filePath,
          permissions: BlobSASPermissions.parse('r'),
          startsOn: new Date(startsAt),
          expiresOn: new Date(expiresAt),
        },
        new StorageSharedKeyCredential(this.accountName, this.accountKey),
      ).toString();
      const url = `${blobClient.url}?${sasToken}`;
      this.cacheableUrls.set(filePath, startsAt, url);
      return Promise.resolve(url);
    } catch (e: unknown) {
      this.logger.error(
        `Failed to generate a cacheable SAS URL for ${filePath}: ${e instanceof Error ? e.message : String(e)}`,
        e instanceof Error ? e.stack : undefined,
      );
      return Promise.reject(
        new InternalServerErrorException('Could not sign the file URL.'),
      );
    }
  }
}
