import { Module } from '@nestjs/common';
import { TemplateCompositionSpecialistService } from './template-composition-specialist.service';
import { LlmProxyModule } from 'src/llm-proxy/llm-proxy.module';
import { CvModule } from 'src/cv/cv.module';

@Module({
  imports: [LlmProxyModule, CvModule],
  providers: [TemplateCompositionSpecialistService],
  exports: [TemplateCompositionSpecialistService],
})
export class TemplateCompositionSpecialistModule {}
