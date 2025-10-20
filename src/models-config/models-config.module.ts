import { Module } from '@nestjs/common';
import { ModelsConfigController } from './models-config.controller';
import { ModelsConfigService } from './models-config.service';

@Module({
  controllers: [ModelsConfigController],
  providers: [ModelsConfigService],
})
export class ModelsConfigModule {}
