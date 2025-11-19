import { Module } from '@nestjs/common';
import { ProfileDataController } from './profile-data.controller';
import { ProfileVersionController } from './profile-version.controller';
import { ProfileExperienceController } from './profile-experience.controller';
import { ProfileEducationController } from './profile-education.controller';
import { ProfileProjectController } from './profile-project.controller';
import { ProfileSkillController } from './profile-skill.controller';
import { ProfileCertificationController } from './profile-certification.controller';
import { ProfileAwardController } from './profile-award.controller';
import { ProfilePublicationController } from './profile-publication.controller';
import { ProfileVolunteerExperienceController } from './profile-volunteer-experience.controller';
import { ProfileDataService } from './profile-data.service';
import { ProfileExperienceService } from './profile-experience.service';
import { ProfileEducationService } from './profile-education.service';
import { ProfileProjectService } from './profile-project.service';
import { ProfileSkillService } from './profile-skill.service';
import { ProfileCertificationService } from './profile-certification.service';
import { ProfileAwardService } from './profile-award.service';
import { ProfilePublicationService } from './profile-publication.service';
import { ProfileVolunteerExperienceService } from './profile-volunteer-experience.service';
import { ProfileVersionService } from './profile-version.service';
import { AuthModule } from '../auth/auth.module'; // For AuthGuard
import { DatabaseModule } from '../database/database.module'; // For PrismaService
import { ConfigModule as NestConfigModule } from '@nestjs/config'; // For ConfigService, aliased to avoid name clash if we have a local ConfigModule
import { LoggerModule } from 'src/logger/logger.module';

@Module({
  imports: [
    AuthModule, // Make sure AuthModule exports JwtStrategy and necessary Passport setup
    DatabaseModule, // Make sure DatabaseModule exports PrismaService
    NestConfigModule, // For ConfigService
    LoggerModule,
  ],
  controllers: [
    ProfileDataController,
    ProfileVersionController,
    ProfileExperienceController,
    ProfileEducationController,
    ProfileProjectController,
    ProfileSkillController,
    ProfileCertificationController,
    ProfileAwardController,
    ProfilePublicationController,
    ProfileVolunteerExperienceController,
  ],
  providers: [
    ProfileDataService,
    ProfileVersionService,
    ProfileExperienceService,
    ProfileEducationService,
    ProfileProjectService,
    ProfileSkillService,
    ProfileCertificationService,
    ProfileAwardService,
    ProfilePublicationService,
    ProfileVolunteerExperienceService,
  ],
  exports: [ProfileDataService, ProfileVersionService], // Export if other modules need to inject these services
})
export class ProfileDataModule {}
