import { Module } from '@nestjs/common';
import { ProfileVersionController } from './profile-version.controller';
import { ProfileVersionService } from './profile-version.service';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { ConfigModule as NestConfigModule } from '@nestjs/config';
import { LoggerModule } from 'src/logger/logger.module';

@Module({
  imports: [AuthModule, DatabaseModule, NestConfigModule, LoggerModule],
  controllers: [ProfileVersionController],
  providers: [ProfileVersionService],
  exports: [ProfileVersionService],
})
export class ProfileDataModule {}
