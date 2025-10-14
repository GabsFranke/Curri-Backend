import {
  Injectable,
  InternalServerErrorException,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from '../../common/utils/error.utils';

@Injectable()
export class LangGraphCheckpointerService implements OnModuleDestroy {
  private checkpointer: PostgresSaver | null = null;
  private initializationPromise: Promise<void> | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/services/langgraph-checkpointer');
  }

  private async initializeCheckpointer(): Promise<void> {
    if (this.initializationPromise) {
      return this.initializationPromise;
    }

    this.initializationPromise = this.doInitialize();
    return this.initializationPromise;
  }

  private async doInitialize(): Promise<void> {
    try {
      // Get DATABASE_URL directly from environment or config
      const databaseUrl = this.configService.get<string>('DATABASE_URL');

      if (!databaseUrl) {
        this.logger.error('DATABASE_URL environment variable is not set');
        throw new InternalServerErrorException(
          'DATABASE_URL is not configured',
        );
      }

      this.logger.log(`Initializing LangGraph PostgreSQL checkpointer...`);
      this.checkpointer = PostgresSaver.fromConnString(databaseUrl);

      // Setup the checkpointer tables if they don't exist
      await this.checkpointer.setup();
      this.logger.log('LangGraph checkpointer initialized successfully');
    } catch (error) {
      this.logger.error(
        'Failed to initialize LangGraph checkpointer:',
        getErrorMessage(error),
      );
      this.initializationPromise = null; // Reset so we can retry
      throw error;
    }
  }

  async onModuleDestroy() {
    if (this.checkpointer) {
      try {
        // Close the checkpointer connection
        await this.checkpointer.end();
        this.logger.log('LangGraph checkpointer connection closed');
      } catch (error) {
        this.logger.error(
          'Error closing checkpointer connection:',
          getErrorMessage(error),
        );
      }
    }
  }

  async getCheckpointer(): Promise<PostgresSaver> {
    await this.initializeCheckpointer();

    if (!this.checkpointer) {
      throw new InternalServerErrorException(
        'Checkpointer failed to initialize',
      );
    }
    return this.checkpointer;
  }

  /**
   * Check if the checkpointer is ready for use
   */
  isReady(): boolean {
    return this.checkpointer !== null;
  }
}
