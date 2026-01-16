import { Module, Global } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule } from '@nestjs/config';
import { UsersModule } from '../users/users.module';
import { JwtStrategy } from './jwt.strategy';
import { JwksService } from './jwks.service';
import { LoggerModule } from 'src/logger/logger.module';
import { DatabaseModule } from '../database/database.module';
import { Auth0ManagementService } from './auth0-management.service';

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
  providers: [JwtStrategy, JwksService, Auth0ManagementService],
  exports: [PassportModule, JwtStrategy, JwksService, Auth0ManagementService],
})
export class AuthModule {}
