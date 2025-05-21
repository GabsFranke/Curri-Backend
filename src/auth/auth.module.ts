import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt'; // Required for PassportModule.register
import { JwtStrategy } from './jwt.strategy';
import { ConfigModule } from '@nestjs/config'; // Import ConfigModule
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    ConfigModule, // Import ConfigModule to use ConfigService
    PassportModule,
    JwtModule.register({
      // Options can be configured here if needed, but JwtStrategy handles validation
    }),
    UsersModule,
  ],
  providers: [JwtStrategy],
  exports: [PassportModule, JwtStrategy], // Export PassportModule and JwtStrategy
})
export class AuthModule {}
