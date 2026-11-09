import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LlmConfiguration } from './models-config/llm.config'; // Adjust path as necessary
import { PrismaService } from './database/prisma.service';
import { LoggerService } from './logger/logger.service';

@Injectable()
export class AppService {
  constructor(
    private configService: ConfigService,
    private prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {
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
    if (llmConfig) {
      this.logger.log(
        `LLM Configuration loaded with ${llmConfig.availableProviders.length} provider(s): ${llmConfig.availableProviders.join(', ')}`,
      );

      // Log details for each available provider
      for (const providerName of llmConfig.availableProviders) {
        const providerConfig =
          llmConfig.providers[providerName as keyof typeof llmConfig.providers];
        if (providerConfig) {
          this.logger.log(
            `  ${providerName}: Fast model = ${providerConfig.models.fast}, Quality model = ${providerConfig.models.quality}${providerConfig.models.best ? `, Best model = ${providerConfig.models.best}` : ''}`,
          );

          // Log cost information for quality model
          const qualityModelName = providerConfig.models.quality;
          const providerCosts =
            llmConfig.costs[providerName as keyof typeof llmConfig.costs];
          if (providerCosts) {
            const qualityModelCost = providerCosts[qualityModelName];
            if (
              qualityModelCost &&
              'promptTokensPerDollar' in qualityModelCost
            ) {
              this.logger.log(
                `    ${qualityModelName}: ${qualityModelCost.promptTokensPerDollar} prompt tokens/$, ${qualityModelCost.completionTokensPerDollar} completion tokens/$`,
              );
            } else if (qualityModelCost) {
              this.logger.log(
                `    ${qualityModelName}: Tiered pricing configured`,
              );
            }
          }
        }
      }

      if (llmConfig.availableProviders.length === 0) {
        this.logger.warn(
          'No LLM providers configured. Please set API keys in environment variables.',
        );
      }
    } else {
      this.logger.error('LLM configuration not found.');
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
