import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from './prisma-adapter';

/**
 * The app's Prisma client, connected at init. It disconnects in
 * {@link onApplicationShutdown}, not `onModuleDestroy`: Nest's
 * `app.close()` (and SIGTERM through `app.enableShutdownHooks()` in
 * `main.ts`) runs the destroy hooks, then the before-shutdown hooks, then
 * closes the HTTP server, which waits for the requests still being served
 * (an agent chat stream during a deploy), and only then the shutdown
 * hooks. Disconnecting at destroy would pull the pool from under those
 * requests.
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  /**
   * On `DATABASE_URL` as the config module loaded it: `ConfigModule.forRoot`
   * writes `.env` into `process.env` before any provider is built.
   */
  constructor() {
    super({ adapter: prismaAdapter() });
  }

  async onModuleInit() {
    await this.$connect();
  }

  /** After the HTTP server closed: no request is left to use the pool. */
  async onApplicationShutdown() {
    await this.$disconnect();
  }
}
