import { Module, Global } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt'; // Required for PassportModule.register
import { ConfigModule } from '@nestjs/config'; // Import ConfigModule
import { UsersModule } from '../users/users.module';
import { JwtStrategy } from './jwt.strategy';
import { JwksService } from './jwks.service'; // Import JwksService
import { LoggerModule } from 'src/logger/logger.module';

@Global() // Make AuthModule globally available
@Module({
  imports: [
    ConfigModule, // Import ConfigModule to use ConfigService
    PassportModule,
    JwtModule.register({
      // Options can be configured here if needed, but JwtStrategy handles validation
    }),
    UsersModule,
    LoggerModule,
  ],
  providers: [JwtStrategy, JwksService], // Add JwksService to providers
  exports: [PassportModule, JwtStrategy, JwksService], // Export JwksService
})
export class AuthModule {}
