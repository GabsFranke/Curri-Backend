import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { StorageModule } from '../storage/storage.module';

import { TemplatesService } from './templates.service';
import { TemplatesController } from './templates.controller';
import { PdfGenerationService } from './pdf-generation.service';
import { CvService } from './cv.service';
import { CvController } from './cv.controller';
import { PrismaService } from '../database/prisma.service'; // Import PrismaService if not provided by DatabaseModule

@Module({
  imports: [
    ConfigModule,
    StorageModule, // To access StorageService via its exported token
    // DatabaseModule, // Only if PrismaService is scoped and exported by DatabaseModule
  ],
  controllers: [TemplatesController, CvController],
  providers: [
    TemplatesService,
    PdfGenerationService,
    CvService,
    PrismaService, // Provide PrismaService directly if not using DatabaseModule for it here
  ],
  exports: [CvService, TemplatesService], // Export services if other modules need them
})
export class CvModule {}
