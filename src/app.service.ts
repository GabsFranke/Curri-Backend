import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AllLlmCosts } from './config/llm.config'; // Adjust path as necessary
import { PrismaService } from './database/prisma.service';

@Injectable()
export class AppService {
  private readonly logger = new Logger(AppService.name);

  constructor(
    private configService: ConfigService,
    private prisma: PrismaService,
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

    const llmCosts = this.configService.get<AllLlmCosts>('llm');
    if (llmCosts?.openai?.gpt_4_turbo) {
      this.logger.log(
        `GPT-4 Turbo Prompt Tokens Per Dollar: ${llmCosts.openai.gpt_4_turbo.promptTokensPerDollar}`,
      );
    } else {
      this.logger.warn(
        'LLM costs for OpenAI GPT-4 Turbo not found in configuration.',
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
