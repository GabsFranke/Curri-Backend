import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LlmConfiguration } from './config/llm.config'; // Adjust path as necessary
import { PrismaService } from './database/prisma.service';
import { LoggerService } from './logger/logger.service';

@Injectable()
export class AppService {
  constructor(
    private configService: ConfigService,
    private prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('app');
    this.logger.log('PrismaService injected into AppService.');
    if (this.prisma) {
      this.logger.log('PrismaClient instance is available in AppService.');
      // Example: Attempt a simple query (ensure User model exists in your schema)
      // this.prisma.user.count().then(count => {
      //   this.logger.log(`User count: ${count}`);
      // }).catch(err => {
      //   this.logger.error('Error counting users:', err.message);
      // });
    } else {
      this.logger.error(
        'PrismaClient instance is NOT available in AppService.',
      );
    }

    const llmConfig = this.configService.get<LlmConfiguration>('llm');
    if (llmConfig?.providers?.openai?.models?.quality) {
      const qualityModelName = llmConfig.providers.openai.models.quality;
      if (llmConfig.costs?.openai?.[qualityModelName]?.promptTokensPerDollar) {
        this.logger.log(
          `OpenAI Quality Model (${qualityModelName}) Prompt Tokens Per Dollar: ${llmConfig.costs.openai[qualityModelName].promptTokensPerDollar}`,
        );
      } else {
        this.logger.warn(
          `LLM costs for configured OpenAI quality model (${qualityModelName}) not found.`,
        );
      }
    } else {
      this.logger.warn(
        'OpenAI quality model name or its costs not found in configuration.',
      );
    }

    // Example of accessing an app config value
    const appPort = this.configService.get<number>('app.port');
    this.logger.log(`Application is configured to run on port: ${appPort}`);
  }

  getHello(): string {
    this.logger.log('getHello() called');
    return 'Hello World!';
  }
}
