import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * The app's Prisma client, connected at init. It disconnects in
 * {@link onApplicationShutdown}, not `onModuleDestroy`: Nest 11's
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
  async onModuleInit() {
    await this.$connect();
  }

  /** After the HTTP server closed: no request is left to use the pool. */
  async onApplicationShutdown() {
    await this.$disconnect();
  }
}
