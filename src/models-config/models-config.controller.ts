import { Controller, Get } from '@nestjs/common';
import { ModelsConfigService } from './models-config.service';
import { ModelConfigDto } from './dto/model-config.dto';

@Controller('models-config')
export class ModelsConfigController {
  constructor(private readonly modelsConfigService: ModelsConfigService) {}

  @Get()
  getAvailableModels(): ModelConfigDto[] {
    return this.modelsConfigService.getAvailableModels();
  }
}
