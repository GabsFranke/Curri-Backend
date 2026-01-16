import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config'; // Import ConfigService
import { LocalStorageService } from './local-storage.service';
import { GcsStorageService } from './gcs-storage.service'; // Import GcsStorageService
import { AzureStorageService } from './azure-storage.service'; // Import AzureStorageService
import { STORAGE_SERVICE } from './storage.service.interface';
import { LoggerModule } from 'src/logger/logger.module';
import { LoggerService } from 'src/logger/logger.service';

@Module({
  imports: [ConfigModule, LoggerModule],
  providers: [
    LocalStorageService,
    GcsStorageService,
    AzureStorageService,
    {
      provide: STORAGE_SERVICE,
      useFactory: (configService: ConfigService, logger: LoggerService) => {
        const provider = configService.get<string>('STORAGE_PROVIDER');
        if (provider === 'gcs') {
          return new GcsStorageService(configService, logger);
        }
        if (provider === 'azure') {
          return new AzureStorageService(configService, logger);
        }
        return new LocalStorageService(configService, logger);
      },
      inject: [ConfigService, LoggerService],
    },
  ],
  exports: [STORAGE_SERVICE],
})
export class StorageModule {}
