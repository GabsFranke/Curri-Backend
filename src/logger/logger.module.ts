import { Module, Global, Provider, Scope } from '@nestjs/common';
import { INQUIRER } from '@nestjs/core';
import { LoggerService } from './logger.service';
import { RequestContextService } from '../common/request-context/request-context.service';

const loggerProvider: Provider = {
  provide: LoggerService,
  scope: Scope.TRANSIENT,
  inject: [
    {
      token: INQUIRER,
      optional: true,
    },
    {
      token: RequestContextService,
      optional: true,
    },
  ],
  useFactory: (
    inquirer: object,
    requestContextService?: RequestContextService,
  ) => {
    const context = inquirer ? inquirer.constructor.name : undefined;
    const logger = new LoggerService(context);
    if (requestContextService) {
      logger.setRequestContextService(requestContextService);
    }
    return logger;
  },
};

@Global()
@Module({
  providers: [loggerProvider],
  exports: [loggerProvider],
})
export class LoggerModule {}
