import { Module, Global } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule } from '@nestjs/config';
import { UsersModule } from '../users/users.module';
import { JwtStrategy } from './jwt.strategy';
import { JwksService } from './jwks.service';
import { LoggerModule } from 'src/logger/logger.module';
import { DatabaseModule } from '../database/database.module';

@Global()
@Module({
  imports: [
    ConfigModule,
    PassportModule,
    JwtModule.register({}),
    UsersModule,
    LoggerModule,
    DatabaseModule,
  ],
  providers: [JwtStrategy, JwksService],
  exports: [PassportModule, JwtStrategy, JwksService],
})
export class AuthModule {}
