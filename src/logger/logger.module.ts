import { Module, Global, Provider, Scope } from '@nestjs/common';
import { INQUIRER } from '@nestjs/core';
import { LoggerService } from './logger.service';

const loggerProvider: Provider = {
  provide: LoggerService,
  scope: Scope.TRANSIENT,
  inject: [
    {
      token: INQUIRER,
      optional: true,
    },
  ],
  useFactory: (inquirer: object) => {
    const context = inquirer ? inquirer.constructor.name : undefined;
    return new LoggerService(context);
  },
};

@Global()
@Module({
  providers: [loggerProvider],
  exports: [loggerProvider],
})
export class LoggerModule {}
