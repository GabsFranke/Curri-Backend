import { Injectable, Inject } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { LoggerService } from 'src/logger/logger.service';
import { sanitizeFilename } from 'src/common/utils/path-sanitization.utils';
import {
  StorageService,
  STORAGE_SERVICE,
  UploadedFileResponse,
} from 'src/storage/storage.service.interface';
import { CHAT_ATTACHMENTS_PREFIX } from '../agent-streaming.constants';

@Injectable()
export class FileAttachmentHandlerService {
  constructor(
    @Inject(STORAGE_SERVICE)
    private readonly storageService: StorageService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/file-attachment-handler');
  }

  /**
   * Upload a file to cloud storage for chat attachments
   */
  async uploadFileToStorage(
    fileBuffer: Buffer,
    storageKey: string,
    contentType: string,
  ): Promise<UploadedFileResponse> {
    this.logger.log(`Uploading file to storage: ${storageKey}`);
    return await this.storageService.upload(
      fileBuffer,
      storageKey,
      contentType,
    );
  }

  /**
   * Get a signed download URL for a chat attachment
   */
  async getAttachmentDownloadUrl(storageKey: string): Promise<string> {
    this.logger.log(`Getting download URL for: ${storageKey}`);
    return await this.storageService.getDownloadUrl(storageKey);
  }

  /**
   * Handle file upload for chat attachments
   * Creates a unique storage key, uploads the file, and returns attachment metadata
   */
  async handleChatAttachment(
    file: Express.Multer.File,
    sanitizedUserId: string,
    sessionId: string,
  ): Promise<{
    type: 'image' | 'pdf';
    filename: string;
    mimeType: string;
    storageKey: string;
    size: number;
  } | null> {
    const messageId = randomUUID();
    const sanitizedFilename = sanitizeFilename(file.originalname);
    const storageKey = `${CHAT_ATTACHMENTS_PREFIX}/${sanitizedUserId}/${sessionId}/${messageId}/${sanitizedFilename}`;

    try {
      const uploadResult = await this.uploadFileToStorage(
        file.buffer,
        storageKey,
        file.mimetype,
      );

      // Normalize path separators for consistency
      const normalizedPath = uploadResult.path.replace(/\\/g, '/');

      const attachmentMetadata = {
        type: file.mimetype.startsWith('image/')
          ? ('image' as const)
          : ('pdf' as const),
        filename: file.originalname,
        mimeType: file.mimetype,
        storageKey: normalizedPath,
        size: file.size,
      };

      this.logger.log(
        `Uploaded file ${file.originalname} to storage: ${normalizedPath}`,
      );

      return attachmentMetadata;
    } catch (error) {
      this.logger.error(
        `Failed to upload file to storage: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }
}
