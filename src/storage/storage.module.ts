import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config'; // Import ConfigService
import { LocalStorageService } from './local-storage.service';
import { GcsStorageService } from './gcs-storage.service'; // Import GcsStorageService
import { STORAGE_SERVICE } from './storage.service.interface';

@Module({
  imports: [ConfigModule],
  providers: [
    LocalStorageService, // Provide both services so NestJS can instantiate them for the factory
    GcsStorageService, // if they have their own dependencies injected via constructor
    {
      provide: STORAGE_SERVICE,
      useFactory: (
        configService: ConfigService,
        localStorageService: LocalStorageService,
        gcsStorageService: GcsStorageService,
      ) => {
        const provider = configService.get<string>('STORAGE_PROVIDER');
        if (provider === 'gcs') {
          return gcsStorageService;
        }
        // Default to local storage if not specified or different value
        return localStorageService;
      },
      inject: [ConfigService, LocalStorageService, GcsStorageService],
    },
  ],
  exports: [STORAGE_SERVICE],
})
export class StorageModule {}
