import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  NotImplementedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  ExperienceItemDto,
  UserProfileResponseDto,
  UpdateAboutMeDto,
  AgentResponseDto,
  EducationItemDto,
  UpdateSkillsSummaryDto,
  ProjectItemDto,
  SkillItemDto,
  CertificationItemDto,
  AwardItemDto,
  PublicationItemDto,
  VolunteerExperienceItemDto,
} from './dto';
import { Prisma } from '@prisma/client';
import { mapPrismaJsonToDtoMetadata } from 'src/common/utils/prisma-mapper.utils';

@Injectable()
export class ProfileDataService {
  private readonly logger = new Logger(ProfileDataService.name);

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
  ) {
    this.logger.log('ProfileDataService initialized');
  }

  async getFullUserProfile(
    auth0UserId: string,
  ): Promise<UserProfileResponseDto> {
    this.logger.log(
      `Fetching full user profile for auth0UserId: ${auth0UserId}`,
    );

    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
      include: {
        profile_about_me: true,
        profile_experience: {
          orderBy: {
            start_date: 'desc',
          },
        },
        profile_education: {
          orderBy: [{ end_date: 'desc' }, { start_date: 'desc' }],
        },
        profile_skills_summary: true,
        profile_projects: {
          orderBy: {
            display_order: 'asc',
          },
        },
        profile_skills: {
          orderBy: {
            display_order: 'asc',
          },
        },
        profile_certifications: {
          orderBy: {
            display_order: 'asc',
          },
        },
        profile_awards: {
          orderBy: {
            display_order: 'asc',
          },
        },
        profile_publications: {
          orderBy: {
            display_order: 'asc',
          },
        },
        profile_volunteer_exp: {
          orderBy: {
            display_order: 'asc',
          },
        },
      },
    });

    if (!user) {
      this.logger.warn(`User not found for auth0UserId: ${auth0UserId}`);
      throw new NotFoundException(`User profile not found.`);
    }

    const profileResponse: UserProfileResponseDto = {
      userId: user.auth0_user_id,
      aboutMe: user.profile_about_me
        ? {
            description: user.profile_about_me.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              user.profile_about_me.metadata,
              user.auth0_user_id,
              'AboutMe_FullProfile',
            ),
            highlights: user.profile_about_me.highlights
              ? [...user.profile_about_me.highlights]
              : undefined,
          }
        : undefined,
      experience: user.profile_experience?.map(
        (exp) =>
          ({
            id: exp.id,
            job_title: exp.job_title,
            company_name: exp.company_name,
            location: exp.location ?? undefined,
            startDate: exp.start_date ?? undefined,
            endDate: exp.end_date ?? undefined,
            description: exp.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              exp.metadata,
              exp.id,
              'Experience_FullProfile',
            ),
            highlights: exp.highlights ?? undefined,
            display_order: exp.display_order,
            createdAt: exp.created_at,
            updatedAt: exp.updated_at,
          }) as ExperienceItemDto,
      ),
      skillsSummary: user.profile_skills_summary
        ? {
            description: user.profile_skills_summary.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              user.profile_skills_summary.metadata,
              user.auth0_user_id,
              'SkillsSummary_FullProfile',
            ),
            highlights: user.profile_skills_summary.highlights
              ? [...user.profile_skills_summary.highlights]
              : undefined,
          }
        : undefined,
      education: user.profile_education?.map(
        (edu) =>
          ({
            id: edu.id,
            institution_name: edu.institution_name,
            degree_name: edu.degree_name ?? undefined,
            fieldOfStudy: edu.field_of_study ?? undefined,
            startDate: edu.start_date ?? undefined,
            endDate: edu.end_date ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              edu.metadata,
              edu.id,
              'Education_FullProfile',
            ),
            highlights: edu.highlights ?? undefined,
            description: edu.description ?? undefined,
            display_order: edu.display_order,
            createdAt: edu.created_at,
            updatedAt: edu.updated_at,
          }) as EducationItemDto,
      ),
      projects: user.profile_projects?.map(
        (proj) =>
          ({
            id: proj.id,
            projectName: proj.project_name,
            role: proj.role ?? undefined,
            projectUrl: proj.project_url ?? undefined,
            description: proj.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              proj.metadata,
              proj.id,
              'Project_FullProfile',
            ),
            highlights: proj.highlights ?? undefined,
            display_order: proj.display_order,
            createdAt: proj.created_at,
            updatedAt: proj.updated_at,
          }) as ProjectItemDto,
      ),
      skills: user.profile_skills?.map(
        (skill) =>
          ({
            id: skill.id,
            skillName: skill.skill_name,
            category: skill.category ?? undefined,
            proficiency: skill.proficiency ?? undefined,
            display_order: skill.display_order,
            createdAt: skill.created_at,
            updatedAt: skill.updated_at,
          }) as SkillItemDto,
      ),
      certifications: user.profile_certifications?.map(
        (cert) =>
          ({
            id: cert.id,
            name: cert.name,
            issuingOrganization: cert.issuing_organization,
            issueDate: cert.issue_date ?? undefined,
            expirationDate: cert.expiration_date ?? undefined,
            credentialId: cert.credential_id ?? undefined,
            credentialUrl: cert.credential_url ?? undefined,
            display_order: cert.display_order,
            createdAt: cert.created_at,
            updatedAt: cert.updated_at,
          }) as CertificationItemDto,
      ),
      awards: user.profile_awards?.map(
        (award) =>
          ({
            id: award.id,
            title: award.title,
            awarder: award.awarder ?? undefined,
            date: award.date ?? undefined,
            description: award.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              award.metadata,
              award.id,
              'Award_FullProfile',
            ),
            highlights: award.highlights ?? undefined,
            display_order: award.display_order,
            createdAt: award.created_at,
            updatedAt: award.updated_at,
          }) as AwardItemDto,
      ),
      publications: user.profile_publications?.map(
        (pub) =>
          ({
            id: pub.id,
            title: pub.title,
            publisher: pub.publisher ?? undefined,
            publicationDate: pub.publication_date ?? undefined,
            url: pub.url ?? undefined,
            description: pub.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              pub.metadata,
              pub.id,
              'Publication_FullProfile',
            ),
            highlights: pub.highlights ?? undefined,
            display_order: pub.display_order,
            createdAt: pub.created_at,
            updatedAt: pub.updated_at,
          }) as PublicationItemDto,
      ),
      volunteerExperience: user.profile_volunteer_exp?.map(
        (vol) =>
          ({
            id: vol.id,
            organization: vol.organization,
            role: vol.role,
            cause: vol.cause ?? undefined,
            startDate: vol.start_date ?? undefined,
            endDate: vol.end_date ?? undefined,
            description: vol.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              vol.metadata,
              vol.id,
              'VolunteerExp_FullProfile',
            ),
            highlights: vol.highlights ?? undefined,
            display_order: vol.display_order,
            createdAt: vol.created_at,
            updatedAt: vol.updated_at,
          }) as VolunteerExperienceItemDto,
      ),
    };

    return profileResponse;
  }

  async updateProfileSection(
    auth0UserId: string,
    sectionName: string,

    data: UpdateAboutMeDto | UpdateSkillsSummaryDto,
  ): Promise<UpdateAboutMeDto | UpdateSkillsSummaryDto> {
    this.logger.log(
      `Updating profile section: ${sectionName} for user: ${auth0UserId} with data:`,
      data,
    );

    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when updating section ${sectionName}`,
      );
      throw new NotFoundException(`User not found.`);
    }

    if (sectionName === 'aboutMe') {
      const aboutMeData = data as UpdateAboutMeDto;
      const updatedAboutMe = await this.prisma.profileAboutMe.upsert({
        where: { auth0_user_id: auth0UserId },
        update: {
          description: aboutMeData.description,
          metadata: aboutMeData.metadata as unknown as Prisma.InputJsonValue,
          highlights: aboutMeData.highlights,
        },
        create: {
          auth0_user_id: auth0UserId,
          description: aboutMeData.description,
          metadata: aboutMeData.metadata as unknown as Prisma.InputJsonValue,
          highlights: aboutMeData.highlights,
        },
      });
      return {
        description: updatedAboutMe.description ?? undefined,
        metadata: mapPrismaJsonToDtoMetadata(
          updatedAboutMe.metadata,
          auth0UserId,
          'AboutMe_Update',
        ),
        highlights: updatedAboutMe.highlights
          ? [...updatedAboutMe.highlights]
          : undefined,
      };
    } else if (sectionName === 'skillsSummary') {
      const skillsSummaryData = data as UpdateSkillsSummaryDto;
      const updatedSkillsSummary =
        await this.prisma.profileSkillsSummary.upsert({
          where: { auth0_user_id: auth0UserId },
          update: {
            description: skillsSummaryData.description,
            metadata:
              skillsSummaryData.metadata as unknown as Prisma.InputJsonValue,
            highlights: skillsSummaryData.highlights,
          },
          create: {
            auth0_user_id: auth0UserId,
            description: skillsSummaryData.description,
            metadata:
              skillsSummaryData.metadata as unknown as Prisma.InputJsonValue,
            highlights: skillsSummaryData.highlights,
          },
        });
      return {
        description: updatedSkillsSummary.description ?? undefined,
        metadata: mapPrismaJsonToDtoMetadata(
          updatedSkillsSummary.metadata,
          auth0UserId,
          'SkillsSummary_Update',
        ),
        highlights: updatedSkillsSummary.highlights
          ? [...updatedSkillsSummary.highlights]
          : undefined,
      };
    }

    this.logger.warn(`Update for section '${sectionName}' not implemented.`);
    throw new NotFoundException(
      `Profile section '${sectionName}' cannot be updated or does not exist.`,
    );
  }

  async getProfileSection(
    userId: string,
    sectionName: string,
  ): Promise<UserProfileResponseDto[keyof UserProfileResponseDto] | null> {
    this.logger.log(
      `Fetching profile section: ${sectionName} for user: ${userId}`,
    );
    const auth0UserId = userId;

    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });

    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when fetching section ${sectionName}`,
      );
      throw new NotFoundException(
        `User not found when trying to fetch section ${sectionName}.`,
      );
    }

    let sectionData:
      | UserProfileResponseDto[keyof UserProfileResponseDto]
      | null = null;

    switch (sectionName) {
      case 'aboutMe': {
        const aboutMe = await this.prisma.profileAboutMe.findUnique({
          where: { auth0_user_id: auth0UserId },
        });
        if (aboutMe) {
          sectionData = {
            description: aboutMe.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              aboutMe.metadata,
              auth0UserId,
              'AboutMe_GetSection',
            ),
            highlights: aboutMe.highlights
              ? [...aboutMe.highlights]
              : undefined,
          };
        }
        break;
      }
      case 'experience': {
        const experience = await this.prisma.profileExperience.findMany({
          where: { auth0_user_id: auth0UserId },
          orderBy: { display_order: 'asc' },
        });
        sectionData = experience.map(
          (exp) =>
            ({
              id: exp.id,
              job_title: exp.job_title,
              company_name: exp.company_name,
              location: exp.location ?? undefined,
              startDate: exp.start_date ?? undefined,
              endDate: exp.end_date ?? undefined,
              description: exp.description ?? undefined,
              metadata: mapPrismaJsonToDtoMetadata(
                exp.metadata,
                exp.id,
                'Experience_GetSection',
              ),
              display_order: exp.display_order,
              createdAt: exp.created_at,
              updatedAt: exp.updated_at,
            }) as ExperienceItemDto,
        );
        break;
      }
      case 'skillsSummary': {
        const skillsSummary = await this.prisma.profileSkillsSummary.findUnique(
          {
            where: { auth0_user_id: auth0UserId },
          },
        );
        if (skillsSummary) {
          sectionData = {
            description: skillsSummary.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              skillsSummary.metadata,
              auth0UserId,
              'SkillsSummary_GetSection',
            ),
            highlights: skillsSummary.highlights
              ? [...skillsSummary.highlights]
              : undefined,
          };
        }
        break;
      }
      case 'education': {
        const education = await this.prisma.profileEducation.findMany({
          where: { auth0_user_id: auth0UserId },
          orderBy: { display_order: 'asc' },
        });
        sectionData = education.map(
          (edu) =>
            ({
              id: edu.id,
              institution_name: edu.institution_name,
              degree_name: edu.degree_name ?? undefined,
              fieldOfStudy: edu.field_of_study ?? undefined,
              startDate: edu.start_date ?? undefined,
              endDate: edu.end_date ?? undefined,
              description: edu.description ?? undefined,
              metadata: mapPrismaJsonToDtoMetadata(
                edu.metadata,
                edu.id,
                'Education_GetSection',
              ),
              display_order: edu.display_order,
              createdAt: edu.created_at,
              updatedAt: edu.updated_at,
            }) as EducationItemDto,
        );
        break;
      }
      case 'projects': {
        const projects = await this.prisma.profileProject.findMany({
          where: { auth0_user_id: auth0UserId },
          orderBy: { display_order: 'asc' },
        });
        sectionData = projects.map(
          (proj) =>
            ({
              id: proj.id,
              projectName: proj.project_name,
              role: proj.role ?? undefined,
              projectUrl: proj.project_url ?? undefined,
              description: proj.description ?? undefined,
              metadata: mapPrismaJsonToDtoMetadata(
                proj.metadata,
                proj.id,
                'Project_GetSection',
              ),
              display_order: proj.display_order,
              createdAt: proj.created_at,
              updatedAt: proj.updated_at,
            }) as ProjectItemDto,
        );
        break;
      }
      case 'skills': {
        const skills = await this.prisma.profileSkill.findMany({
          where: { auth0_user_id: auth0UserId },
          orderBy: { display_order: 'asc' },
        });
        sectionData = skills.map(
          (skill) =>
            ({
              id: skill.id,
              skillName: skill.skill_name,
              category: skill.category ?? undefined,
              proficiency: skill.proficiency ?? undefined,

              display_order: skill.display_order,
              createdAt: skill.created_at,
              updatedAt: skill.updated_at,
            }) as SkillItemDto,
        );
        break;
      }
      case 'certifications': {
        const certifications = await this.prisma.profileCertification.findMany({
          where: { auth0_user_id: auth0UserId },
          orderBy: { display_order: 'asc' },
        });
        sectionData = certifications.map(
          (cert) =>
            ({
              id: cert.id,
              name: cert.name,
              issuingOrganization: cert.issuing_organization,
              issueDate: cert.issue_date ?? undefined,
              expirationDate: cert.expiration_date ?? undefined,
              credentialId: cert.credential_id ?? undefined,
              credentialUrl: cert.credential_url ?? undefined,

              display_order: cert.display_order,
              createdAt: cert.created_at,
              updatedAt: cert.updated_at,
            }) as CertificationItemDto,
        );
        break;
      }
      case 'awards': {
        const awards = await this.prisma.profileAward.findMany({
          where: { auth0_user_id: auth0UserId },
          orderBy: { display_order: 'asc' },
        });
        sectionData = awards.map(
          (award) =>
            ({
              id: award.id,
              title: award.title,
              awarder: award.awarder ?? undefined,
              date: award.date ?? undefined,
              description: award.description ?? undefined,
              metadata: mapPrismaJsonToDtoMetadata(
                award.metadata,
                award.id,
                'Award_GetSection',
              ),
              display_order: award.display_order,
              createdAt: award.created_at,
              updatedAt: award.updated_at,
            }) as AwardItemDto,
        );
        break;
      }
      case 'publications': {
        const publications = await this.prisma.profilePublication.findMany({
          where: { auth0_user_id: auth0UserId },
          orderBy: { display_order: 'asc' },
        });
        sectionData = publications.map(
          (pub) =>
            ({
              id: pub.id,
              title: pub.title,
              publisher: pub.publisher ?? undefined,
              publicationDate: pub.publication_date ?? undefined,
              url: pub.url ?? undefined,
              description: pub.description ?? undefined,
              metadata: mapPrismaJsonToDtoMetadata(
                pub.metadata,
                pub.id,
                'Publication_GetSection',
              ),
              display_order: pub.display_order,
              createdAt: pub.created_at,
              updatedAt: pub.updated_at,
            }) as PublicationItemDto,
        );
        break;
      }
      case 'volunteerExperience': {
        const volunteerExperience =
          await this.prisma.profileVolunteerExperience.findMany({
            where: { auth0_user_id: auth0UserId },
            orderBy: { display_order: 'asc' },
          });
        sectionData = volunteerExperience.map(
          (vol) =>
            ({
              id: vol.id,
              organization: vol.organization,
              role: vol.role,
              cause: vol.cause ?? undefined,
              startDate: vol.start_date ?? undefined,
              endDate: vol.end_date ?? undefined,
              description: vol.description ?? undefined,
              metadata: mapPrismaJsonToDtoMetadata(
                vol.metadata,
                vol.id,
                'VolunteerExp_GetSection',
              ),
              display_order: vol.display_order,
              createdAt: vol.created_at,
              updatedAt: vol.updated_at,
            }) as VolunteerExperienceItemDto,
        );
        break;
      }
      default:
        this.logger.warn(
          `Attempted to fetch unsupported section: ${sectionName} for user ${auth0UserId}`,
        );
        throw new NotFoundException(
          `Profile section '${sectionName}' not found or not supported.`,
        );
    }

    if (
      !sectionData &&
      (sectionName === 'aboutMe' || sectionName === 'skillsSummary')
    ) {
      this.logger.log(
        `No data found for single-entry section ${sectionName} for user ${auth0UserId}, returning null.`,
      );
      return null;
    }
    return sectionData;
  }

  async createProfileSection(
    userId: string,
    sectionName: string,
    data: UpdateAboutMeDto | UpdateSkillsSummaryDto,
  ): Promise<UpdateAboutMeDto | UpdateSkillsSummaryDto> {
    this.logger.log(
      `Creating profile section: ${sectionName} for user: ${userId} with data:`,
      JSON.stringify(data),
    );
    const auth0UserId = userId;

    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when creating section ${sectionName}`,
      );
      throw new NotFoundException(`User not found.`);
    }

    if (sectionName === 'aboutMe') {
      const aboutMeData = data as UpdateAboutMeDto;

      const existingAboutMe = await this.prisma.profileAboutMe.findUnique({
        where: { auth0_user_id: auth0UserId },
      });
      if (existingAboutMe) {
        throw new BadRequestException(
          `Section '${sectionName}' already exists for this user. Use replace/update instead.`,
        );
      }
      const createdAboutMe = await this.prisma.profileAboutMe.create({
        data: {
          auth0_user_id: auth0UserId,
          description: aboutMeData.description,
          metadata: aboutMeData.metadata as unknown as Prisma.InputJsonValue,
          highlights: aboutMeData.highlights,
        },
      });
      return {
        description: createdAboutMe.description ?? undefined,
        metadata: mapPrismaJsonToDtoMetadata(
          createdAboutMe.metadata,
          auth0UserId,
          'AboutMe_Create',
        ),
        highlights: createdAboutMe.highlights
          ? [...createdAboutMe.highlights]
          : undefined,
      };
    } else if (sectionName === 'skillsSummary') {
      const skillsSummaryData = data as UpdateSkillsSummaryDto;
      const existingSkillsSummary =
        await this.prisma.profileSkillsSummary.findUnique({
          where: { auth0_user_id: auth0UserId },
        });
      if (existingSkillsSummary) {
        throw new BadRequestException(
          `Section '${sectionName}' already exists for this user. Use replace/update instead.`,
        );
      }
      const createdSkillsSummary =
        await this.prisma.profileSkillsSummary.create({
          data: {
            auth0_user_id: auth0UserId,
            description: skillsSummaryData.description,
            metadata:
              skillsSummaryData.metadata as unknown as Prisma.InputJsonValue,
            highlights: skillsSummaryData.highlights,
          },
        });
      return {
        description: createdSkillsSummary.description ?? undefined,
        metadata: mapPrismaJsonToDtoMetadata(
          createdSkillsSummary.metadata,
          auth0UserId,
          'SkillsSummary_Create',
        ),
        highlights: createdSkillsSummary.highlights
          ? [...createdSkillsSummary.highlights]
          : undefined,
      };
    } else {
      const listBasedSections = [
        'experience',
        'education',
        'projects',
        'skills',
        'certifications',
        'awards',
        'publications',
        'volunteerExperience',
      ];
      if (listBasedSections.includes(sectionName)) {
        this.logger.warn(
          `Creation for list-based section '${sectionName}' not allowed via this method.`,
        );
        throw new BadRequestException(
          `Item creation for section '${sectionName}' should use its specific service/endpoint. This method is for single-entry sections only.`,
        );
      }
      this.logger.warn(
        `Create for section '${sectionName}' not implemented or section is not a single-entry type.`,
      );
      throw new NotImplementedException(
        `Profile section '${sectionName}' cannot be created via this method or does not exist as a single-entry section.`,
      );
    }
  }

  async replaceProfileSection(
    userId: string,
    sectionName: string,
    data: UpdateAboutMeDto | UpdateSkillsSummaryDto,
  ): Promise<UpdateAboutMeDto | UpdateSkillsSummaryDto> {
    this.logger.log(
      `Replacing profile section: ${sectionName} for user: ${userId} with data:`,
      JSON.stringify(data),
    );
    const auth0UserId = userId;

    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when replacing section ${sectionName}`,
      );
      throw new NotFoundException(`User not found.`);
    }

    if (sectionName === 'aboutMe') {
      const aboutMeData = data as UpdateAboutMeDto;
      const updatedAboutMe = await this.prisma.profileAboutMe.upsert({
        where: { auth0_user_id: auth0UserId },
        update: {
          description: aboutMeData.description,
          metadata: aboutMeData.metadata as unknown as Prisma.InputJsonValue,
          highlights: aboutMeData.highlights,
        },
        create: {
          auth0_user_id: auth0UserId,
          description: aboutMeData.description,
          metadata: aboutMeData.metadata as unknown as Prisma.InputJsonValue,
          highlights: aboutMeData.highlights,
        },
      });
      return {
        description: updatedAboutMe.description ?? undefined,
        metadata: mapPrismaJsonToDtoMetadata(
          updatedAboutMe.metadata,
          auth0UserId,
          'AboutMe_Replace',
        ),
        highlights: updatedAboutMe.highlights
          ? [...updatedAboutMe.highlights]
          : undefined,
      };
    } else if (sectionName === 'skillsSummary') {
      const skillsSummaryData = data as UpdateSkillsSummaryDto;
      const updatedSkillsSummary =
        await this.prisma.profileSkillsSummary.upsert({
          where: { auth0_user_id: auth0UserId },
          update: {
            description: skillsSummaryData.description,
            metadata:
              skillsSummaryData.metadata as unknown as Prisma.InputJsonValue,
            highlights: skillsSummaryData.highlights,
          },
          create: {
            auth0_user_id: auth0UserId,
            description: skillsSummaryData.description,
            metadata:
              skillsSummaryData.metadata as unknown as Prisma.InputJsonValue,
            highlights: skillsSummaryData.highlights,
          },
        });
      return {
        description: updatedSkillsSummary.description ?? undefined,
        metadata: mapPrismaJsonToDtoMetadata(
          updatedSkillsSummary.metadata,
          auth0UserId,
          'SkillsSummary_Replace',
        ),
        highlights: updatedSkillsSummary.highlights
          ? [...updatedSkillsSummary.highlights]
          : undefined,
      };
    } else {
      const listBasedSections = [
        'experience',
        'education',
        'projects',
        'skills',
        'certifications',
        'awards',
        'publications',
        'volunteerExperience',
      ];
      if (listBasedSections.includes(sectionName)) {
        this.logger.warn(
          `Replacement for list-based section '${sectionName}' not allowed via this method.`,
        );
        throw new BadRequestException(
          `Item replacement for section '${sectionName}' is not applicable. This method is for single-entry sections only.`,
        );
      }
      this.logger.warn(
        `Replace for section '${sectionName}' not implemented or section is not a single-entry type.`,
      );
      throw new NotImplementedException(
        `Profile section '${sectionName}' cannot be replaced via this method or does not exist as a single-entry section.`,
      );
    }
  }

  async deleteProfileSection(
    userId: string,
    sectionName: string,
  ): Promise<{ message: string }> {
    this.logger.log(
      `Deleting profile section: ${sectionName} for user: ${userId}`,
    );
    const auth0UserId = userId;

    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when deleting section ${sectionName}`,
      );
      throw new NotFoundException(`User not found.`);
    }

    if (sectionName === 'aboutMe') {
      try {
        await this.prisma.profileAboutMe.delete({
          where: { auth0_user_id: auth0UserId },
        });
        return {
          message: `Profile section '${sectionName}' deleted successfully.`,
        };
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2025'
        ) {
          this.logger.warn(
            `AboutMe section for user ${auth0UserId} not found for deletion.`,
          );
          throw new NotFoundException(
            `Profile section '${sectionName}' not found for user ${auth0UserId}.`,
          );
        }
        this.logger.error(
          `Error deleting AboutMe for ${auth0UserId}: ${error}`,
        );
        throw error;
      }
    } else if (sectionName === 'skillsSummary') {
      try {
        await this.prisma.profileSkillsSummary.delete({
          where: { auth0_user_id: auth0UserId },
        });
        return {
          message: `Profile section '${sectionName}' deleted successfully.`,
        };
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2025'
        ) {
          this.logger.warn(
            `SkillsSummary section for user ${auth0UserId} not found for deletion.`,
          );
          throw new NotFoundException(
            `Profile section '${sectionName}' not found for user ${auth0UserId}.`,
          );
        }
        this.logger.error(
          `Error deleting SkillsSummary for ${auth0UserId}: ${error}`,
        );
        throw error;
      }
    } else {
      const listBasedSections = [
        'experience',
        'education',
        'projects',
        'skills',
        'certifications',
        'awards',
        'publications',
        'volunteerExperience',
      ];
      if (listBasedSections.includes(sectionName)) {
        this.logger.warn(
          `Deletion for list-based section '${sectionName}' not allowed via this method.`,
        );
        throw new BadRequestException(
          `Deletion of section '${sectionName}' is not allowed. This method is for single-entry sections only.`,
        );
      }
      this.logger.warn(
        `Delete for section '${sectionName}' not implemented or section is not a single-entry type.`,
      );
      throw new NotImplementedException(
        `Profile section '${sectionName}' cannot be deleted via this method or does not exist as a single-entry section.`,
      );
    }
  }

  async getAiSyncSuggestions(
    auth0UserId: string,
    sectionName: string,
  ): Promise<AgentResponseDto> {
    this.logger.log(
      `Getting AI sync suggestions for section: ${sectionName}, user: ${auth0UserId}`,
    );

    const fetchedSectionData = await this.getProfileSection(
      auth0UserId,
      sectionName,
    );

    const mockResponse: AgentResponseDto = {
      sessionId: `mockSession_${Date.now()}`,
      agentMessages: [
        {
          type: 'text',
          content: `Mock AI suggestions for section '${sectionName}' would appear here. Current data: ${JSON.stringify(fetchedSectionData)}`,
        },
      ],
      status: 'TASK_COMPLETED',
      suggestionData: fetchedSectionData as AgentResponseDto['suggestionData'],
    };

    this.logger.log(
      `Returning mock AI suggestions for ${sectionName}, user: ${auth0UserId}`,
    );
    return mockResponse;
  }
}
