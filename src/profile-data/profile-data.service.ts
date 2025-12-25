import {
  Injectable,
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
  BulkUpdateExperienceDto,
  BulkUpdateEducationDto,
  BulkUpdateSkillsDto,
  BulkUpdateCertificationsDto,
  BulkUpdateProjectsDto,
  BulkUpdatePublicationsDto,
  BulkUpdateAwardsDto,
  BulkUpdateVolunteerExperienceDto,
} from './dto';
import { Prisma } from '@prisma/client';
import { mapPrismaJsonToDtoMetadata } from 'src/common/utils/prisma-mapper.utils';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class ProfileDataService {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data');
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
        profile_about_me: {
          include: {
            links: true,
          },
        },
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
            name: user.profile_about_me.name,
            lastName: user.profile_about_me.lastName,
            location: user.profile_about_me.location ?? undefined,
            email: user.profile_about_me.email ?? undefined,
            phone: user.profile_about_me.phone ?? undefined,
            description: user.profile_about_me.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              user.profile_about_me.metadata,
              user.auth0_user_id,
              'AboutMe_FullProfile',
            ),
            highlights: user.profile_about_me.highlights
              ? [...user.profile_about_me.highlights]
              : [],
            links: user.profile_about_me.links.map((link) => ({
              key: link.key,
              value: link.value,
            })),
          }
        : undefined,
      experience: user.profile_experience?.map(
        (exp) =>
          ({
            id: exp.id,
            job_title: exp.job_title,
            company_name: exp.company_name,
            location: exp.location ?? undefined,
            start_date: exp.start_date ?? undefined,
            end_date: exp.end_date ?? undefined,
            description: exp.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              exp.metadata,
              exp.id,
              'Experience_FullProfile',
            ),
            highlights: exp.highlights ?? [],
            display_order: exp.display_order,
            created_at: exp.created_at,
            updated_at: exp.updated_at,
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
              : [],
          }
        : undefined,
      education: user.profile_education?.map(
        (edu) =>
          ({
            id: edu.id,
            institution_name: edu.institution_name,
            degree_name: edu.degree_name ?? undefined,
            field_of_study: edu.field_of_study ?? undefined,
            start_date: edu.start_date ?? undefined,
            end_date: edu.end_date ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              edu.metadata,
              edu.id,
              'Education_FullProfile',
            ),
            highlights: edu.highlights ?? [],
            description: edu.description ?? undefined,
            display_order: edu.display_order,
            created_at: edu.created_at,
            updated_at: edu.updated_at,
          }) as EducationItemDto,
      ),
      projects: user.profile_projects?.map(
        (proj) =>
          ({
            id: proj.id,
            project_name: proj.project_name,
            role: proj.role ?? undefined,
            project_url: proj.project_url ?? undefined,
            description: proj.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              proj.metadata,
              proj.id,
              'Project_FullProfile',
            ),
            highlights: proj.highlights ?? [],
            display_order: proj.display_order,
            created_at: proj.created_at,
            updated_at: proj.updated_at,
          }) as ProjectItemDto,
      ),
      skills: user.profile_skills?.map(
        (skill) =>
          ({
            id: skill.id,
            skill_name: skill.skill_name,
            category: skill.category ?? undefined,
            proficiency: skill.proficiency ?? undefined,
            display_order: skill.display_order,
            created_at: skill.created_at,
            updated_at: skill.updated_at,
          }) as SkillItemDto,
      ),
      certifications: user.profile_certifications?.map(
        (cert) =>
          ({
            id: cert.id,
            name: cert.name,
            issuing_organization: cert.issuing_organization,
            issue_date: cert.issue_date ?? undefined,
            expiration_date: cert.expiration_date ?? undefined,
            credential_id: cert.credential_id ?? undefined,
            credential_url: cert.credential_url ?? undefined,
            display_order: cert.display_order,
            created_at: cert.created_at,
            updated_at: cert.updated_at,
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
            highlights: award.highlights ?? [],
            display_order: award.display_order,
            created_at: award.created_at,
            updated_at: award.updated_at,
          }) as AwardItemDto,
      ),
      publications: user.profile_publications?.map(
        (pub) =>
          ({
            id: pub.id,
            title: pub.title,
            publisher: pub.publisher ?? undefined,
            publication_date: pub.publication_date ?? undefined,
            url: pub.url ?? undefined,
            description: pub.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              pub.metadata,
              pub.id,
              'Publication_FullProfile',
            ),
            highlights: pub.highlights ?? [],
            display_order: pub.display_order,
            created_at: pub.created_at,
            updated_at: pub.updated_at,
          }) as PublicationItemDto,
      ),
      volunteerExperience: user.profile_volunteer_exp?.map(
        (vol) =>
          ({
            id: vol.id,
            organization: vol.organization,
            role: vol.role,
            cause: vol.cause ?? undefined,
            start_date: vol.start_date ?? undefined,
            end_date: vol.end_date ?? undefined,
            description: vol.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              vol.metadata,
              vol.id,
              'VolunteerExp_FullProfile',
            ),
            highlights: vol.highlights ?? [],
            display_order: vol.display_order,
            created_at: vol.created_at,
            updated_at: vol.updated_at,
          }) as VolunteerExperienceItemDto,
      ),
    };

    return profileResponse;
  }

  async getProfileSections(
    auth0UserId: string,
  ): Promise<Array<{ id: string; sectionType: string }>> {
    this.logger.log(
      `Fetching profile sections summary for auth0UserId: ${auth0UserId}`,
    );

    // Use the new ProfileItemVersion system to check for active profile items
    const activeVersions = await this.prisma.profileItemVersion.findMany({
      where: {
        auth0_user_id: auth0UserId,
        status: 'ACTIVE',
      },
      select: {
        id: true,
        section_type: true,
        canonical_id: true,
      },
    });

    const sections = activeVersions.map((version) => ({
      id: version.canonical_id,
      sectionType: version.section_type,
    }));

    this.logger.log(
      `Found ${sections.length} active profile sections for user ${auth0UserId}`,
    );

    return sections;
  }

  async updateProfileSection(
    auth0UserId: string,
    sectionName: string,

    data: UpdateAboutMeDto | UpdateSkillsSummaryDto,
  ): Promise<UpdateAboutMeDto | UpdateSkillsSummaryDto> {
    this.logger.log(
      `Updating profile section: ${sectionName} for user: ${auth0UserId} with data: ${JSON.stringify(
        data,
      )}`,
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
      const { links, ...aboutMeFields } = aboutMeData;

      const updatedAboutMe = await this.prisma.$transaction(async (tx) => {
        await tx.profileAboutMe.upsert({
          where: { auth0_user_id: auth0UserId },
          update: {
            ...aboutMeFields,
            metadata:
              aboutMeFields.metadata as unknown as Prisma.InputJsonValue,
          },
          create: {
            ...aboutMeFields,
            auth0_user_id: auth0UserId,
            metadata:
              aboutMeFields.metadata as unknown as Prisma.InputJsonValue,
          },
          include: {
            links: true,
          },
        });

        if (links) {
          await tx.profileLink.deleteMany({
            where: { profile_about_me_auth0_user_id: auth0UserId },
          });

          if (links.length > 0) {
            await tx.profileLink.createMany({
              data: links.map((link) => ({
                ...link,
                profile_about_me_auth0_user_id: auth0UserId,
              })),
            });
          }
        }

        return tx.profileAboutMe.findUnique({
          where: { auth0_user_id: auth0UserId },
          include: { links: true },
        });
      });

      if (!updatedAboutMe) {
        this.logger.error(
          `Failed to find the 'aboutMe' profile section for user ${auth0UserId} after an update operation.`,
        );
        throw new NotFoundException(
          `Could not find the 'aboutMe' profile section after update.`,
        );
      }

      return {
        name: updatedAboutMe.name,
        lastName: updatedAboutMe.lastName,
        location: updatedAboutMe.location ?? undefined,
        email: updatedAboutMe.email ?? undefined,
        phone: updatedAboutMe.phone ?? undefined,
        description: updatedAboutMe.description ?? undefined,
        metadata: mapPrismaJsonToDtoMetadata(
          updatedAboutMe.metadata,
          auth0UserId,
          'AboutMe_Update',
        ),
        highlights: updatedAboutMe.highlights
          ? [...updatedAboutMe.highlights]
          : [],
        links: updatedAboutMe.links.map((link) => ({
          key: link.key,
          value: link.value,
        })),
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
            highlights: skillsSummaryData.highlights ?? [],
          },
          create: {
            description: skillsSummaryData.description,
            metadata:
              skillsSummaryData.metadata as unknown as Prisma.InputJsonValue,
            highlights: skillsSummaryData.highlights ?? [],
            app_user: {
              connect: { auth0_user_id: auth0UserId },
            },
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
          : [],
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
          include: { links: true },
        });
        if (aboutMe) {
          sectionData = {
            name: aboutMe.name,
            lastName: aboutMe.lastName,
            location: aboutMe.location ?? undefined,
            email: aboutMe.email ?? undefined,
            phone: aboutMe.phone ?? undefined,
            description: aboutMe.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              aboutMe.metadata,
              auth0UserId,
              'AboutMe_GetSection',
            ),
            highlights: aboutMe.highlights ? [...aboutMe.highlights] : [],
            links: aboutMe.links.map((link) => ({
              key: link.key,
              value: link.value,
            })),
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
              start_date: exp.start_date ?? undefined,
              end_date: exp.end_date ?? undefined,
              description: exp.description ?? undefined,
              metadata: mapPrismaJsonToDtoMetadata(
                exp.metadata,
                exp.id,
                'Experience_GetSection',
              ),
              display_order: exp.display_order,
              created_at: exp.created_at,
              updated_at: exp.updated_at,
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
              : [],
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
              field_of_study: edu.field_of_study ?? undefined,
              start_date: edu.start_date ?? undefined,
              end_date: edu.end_date ?? undefined,
              description: edu.description ?? undefined,
              metadata: mapPrismaJsonToDtoMetadata(
                edu.metadata,
                edu.id,
                'Education_GetSection',
              ),
              display_order: edu.display_order,
              created_at: edu.created_at,
              updated_at: edu.updated_at,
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
              project_name: proj.project_name,
              role: proj.role ?? undefined,
              project_url: proj.project_url ?? undefined,
              description: proj.description ?? undefined,
              metadata: mapPrismaJsonToDtoMetadata(
                proj.metadata,
                proj.id,
                'Project_GetSection',
              ),
              display_order: proj.display_order,
              created_at: proj.created_at,
              updated_at: proj.updated_at,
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
              skill_name: skill.skill_name,
              category: skill.category ?? undefined,
              proficiency: skill.proficiency ?? undefined,

              display_order: skill.display_order,
              created_at: skill.created_at,
              updated_at: skill.updated_at,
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
              issuing_organization: cert.issuing_organization,
              issue_date: cert.issue_date ?? undefined,
              expiration_date: cert.expiration_date ?? undefined,
              credential_id: cert.credential_id ?? undefined,
              credential_url: cert.credential_url ?? undefined,

              display_order: cert.display_order,
              created_at: cert.created_at,
              updated_at: cert.updated_at,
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
              created_at: award.created_at,
              updated_at: award.updated_at,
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
              publication_date: pub.publication_date ?? undefined,
              url: pub.url ?? undefined,
              description: pub.description ?? undefined,
              metadata: mapPrismaJsonToDtoMetadata(
                pub.metadata,
                pub.id,
                'Publication_GetSection',
              ),
              display_order: pub.display_order,
              created_at: pub.created_at,
              updated_at: pub.updated_at,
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
              start_date: vol.start_date ?? undefined,
              end_date: vol.end_date ?? undefined,
              description: vol.description ?? undefined,
              metadata: mapPrismaJsonToDtoMetadata(
                vol.metadata,
                vol.id,
                'VolunteerExp_GetSection',
              ),
              display_order: vol.display_order,
              created_at: vol.created_at,
              updated_at: vol.updated_at,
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
      `Creating profile section: ${sectionName} for user: ${userId} with data: ${JSON.stringify(
        data,
      )}`,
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
      const { links, ...aboutMeFields } = aboutMeData;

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
          ...aboutMeFields,
          auth0_user_id: auth0UserId,
          metadata: aboutMeData.metadata as unknown as Prisma.InputJsonValue,
          links: links
            ? {
                create: links.map((link) => ({
                  key: link.key,
                  value: link.value,
                })),
              }
            : undefined,
        },
        include: {
          links: true,
        },
      });

      return {
        name: createdAboutMe.name,
        lastName: createdAboutMe.lastName,
        location: createdAboutMe.location ?? undefined,
        email: createdAboutMe.email ?? undefined,
        phone: createdAboutMe.phone ?? undefined,
        description: createdAboutMe.description ?? undefined,
        metadata: mapPrismaJsonToDtoMetadata(
          createdAboutMe.metadata,
          auth0UserId,
          'AboutMe_Create',
        ),
        highlights: createdAboutMe.highlights
          ? [...createdAboutMe.highlights]
          : [],
        links: createdAboutMe.links.map((link) => ({
          key: link.key,
          value: link.value,
        })),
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
            highlights: skillsSummaryData.highlights ?? [],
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
          : [],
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
      `Replacing profile section: ${sectionName} for user: ${userId} with data: ${JSON.stringify(
        data,
      )}`,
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
      const { links, ...aboutMeFields } = aboutMeData;

      const updatedAboutMe = await this.prisma.$transaction(async (tx) => {
        await tx.profileAboutMe.upsert({
          where: { auth0_user_id: auth0UserId },
          update: {
            ...aboutMeFields,
            metadata:
              aboutMeFields.metadata as unknown as Prisma.InputJsonValue,
          },
          create: {
            ...aboutMeFields,
            auth0_user_id: auth0UserId,
            metadata:
              aboutMeFields.metadata as unknown as Prisma.InputJsonValue,
          },
          include: {
            links: true,
          },
        });

        if (links) {
          await tx.profileLink.deleteMany({
            where: { profile_about_me_auth0_user_id: auth0UserId },
          });

          if (links.length > 0) {
            await tx.profileLink.createMany({
              data: links.map((link) => ({
                ...link,
                profile_about_me_auth0_user_id: auth0UserId,
              })),
            });
          }
        }

        return tx.profileAboutMe.findUnique({
          where: { auth0_user_id: auth0UserId },
          include: { links: true },
        });
      });

      if (!updatedAboutMe) {
        this.logger.error(
          `Failed to find the 'aboutMe' profile section for user ${auth0UserId} after a replace operation.`,
        );
        throw new NotFoundException(
          `Could not find the 'aboutMe' profile section after replace.`,
        );
      }

      return {
        name: updatedAboutMe.name,
        lastName: updatedAboutMe.lastName,
        location: updatedAboutMe.location ?? undefined,
        email: updatedAboutMe.email ?? undefined,
        phone: updatedAboutMe.phone ?? undefined,
        description: updatedAboutMe.description ?? undefined,
        metadata: mapPrismaJsonToDtoMetadata(
          updatedAboutMe.metadata,
          auth0UserId,
          'AboutMe_Replace',
        ),
        highlights: updatedAboutMe.highlights
          ? [...updatedAboutMe.highlights]
          : [],
        links: updatedAboutMe.links.map((link) => ({
          key: link.key,
          value: link.value,
        })),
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
            highlights: skillsSummaryData.highlights ?? [],
          },
          create: {
            auth0_user_id: auth0UserId,
            description: skillsSummaryData.description,
            metadata:
              skillsSummaryData.metadata as unknown as Prisma.InputJsonValue,
            highlights: skillsSummaryData.highlights ?? [],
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
          : [],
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
          role: 'AGENT',
          content: `Mock AI suggestions for section '${sectionName}' would appear here. Current data: ${JSON.stringify(
            fetchedSectionData,
          )}`,
          id: '',
          timestamp: new Date().toISOString(),
          agent_type: 'ProfileDataService',
          metadata: {},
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

  async bulkUpdateExperience(
    auth0UserId: string,
    dto: BulkUpdateExperienceDto,
  ): Promise<ExperienceItemDto[]> {
    const { itemsToCreate, itemsToUpdate, itemIdsToDelete } = dto;

    return this.prisma.$transaction(async (tx) => {
      // 1. Delete items marked for deletion
      if (itemIdsToDelete?.length) {
        await tx.profileExperience.deleteMany({
          where: { id: { in: itemIdsToDelete }, auth0_user_id: auth0UserId },
        });
      }

      // 2. Update existing items
      if (itemsToUpdate?.length) {
        for (const item of itemsToUpdate) {
          const { id, ...dataToUpdate } = item;
          await tx.profileExperience.update({
            where: { id: id, auth0_user_id: auth0UserId },
            data: {
              ...dataToUpdate,
              start_date: dataToUpdate.start_date,
              end_date: dataToUpdate.end_date,
              metadata:
                dataToUpdate.metadata === undefined ||
                dataToUpdate.metadata === null
                  ? Prisma.JsonNull
                  : (dataToUpdate.metadata as Prisma.InputJsonValue),
            },
          });
        }
      }

      // 3. Create new items
      if (itemsToCreate?.length) {
        await tx.profileExperience.createMany({
          data: itemsToCreate.map((item, index) => {
            const { start_date, end_date, ...rest } = item;
            return {
              ...rest,
              auth0_user_id: auth0UserId,
              start_date: start_date,
              end_date: end_date,
              display_order: item.display_order ?? index, // Ensure display_order is set
              metadata:
                item.metadata === undefined || item.metadata === null
                  ? Prisma.JsonNull
                  : (item.metadata as Prisma.InputJsonValue),
              highlights: item.highlights ?? [],
            };
          }),
        });
      }

      // 4. Return the new, authoritative state of the entire section
      const updatedExperience = await tx.profileExperience.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { display_order: 'asc' },
      });

      return updatedExperience.map(
        (exp) =>
          ({
            id: exp.id,
            job_title: exp.job_title,
            company_name: exp.company_name,
            location: exp.location ?? undefined,
            start_date: exp.start_date ?? undefined,
            end_date: exp.end_date ?? undefined,
            description: exp.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              exp.metadata,
              exp.id,
              'Experience_BulkUpdate',
            ),
            highlights: exp.highlights ?? [],
            display_order: exp.display_order,
            created_at: exp.created_at,
            updated_at: exp.updated_at,
          }) as ExperienceItemDto,
      );
    });
  }
  async bulkUpdateEducation(
    auth0UserId: string,
    dto: BulkUpdateEducationDto,
  ): Promise<EducationItemDto[]> {
    const { itemsToCreate, itemsToUpdate, itemIdsToDelete } = dto;

    return this.prisma.$transaction(async (tx) => {
      // 1. Delete items marked for deletion
      if (itemIdsToDelete?.length) {
        await tx.profileEducation.deleteMany({
          where: { id: { in: itemIdsToDelete }, auth0_user_id: auth0UserId },
        });
      }

      // 2. Update existing items
      if (itemsToUpdate?.length) {
        for (const item of itemsToUpdate) {
          const { id, ...dataToUpdate } = item;
          await tx.profileEducation.update({
            where: { id: id, auth0_user_id: auth0UserId },
            data: {
              ...dataToUpdate,
              start_date: dataToUpdate.start_date,
              end_date: dataToUpdate.end_date,
              field_of_study: dataToUpdate.field_of_study,
              metadata:
                dataToUpdate.metadata === undefined ||
                dataToUpdate.metadata === null
                  ? Prisma.JsonNull
                  : (dataToUpdate.metadata as Prisma.InputJsonValue),
            },
          });
        }
      }

      // 3. Create new items
      if (itemsToCreate?.length) {
        await tx.profileEducation.createMany({
          data: itemsToCreate.map((item, index) => {
            const { start_date, end_date, field_of_study, ...rest } = item;
            return {
              ...rest,
              auth0_user_id: auth0UserId,
              start_date: start_date,
              end_date: end_date,
              field_of_study: field_of_study,
              display_order: item.display_order ?? index, // Ensure display_order is set
              metadata:
                item.metadata === undefined || item.metadata === null
                  ? Prisma.JsonNull
                  : (item.metadata as Prisma.InputJsonValue),
              highlights: item.highlights ?? [],
            };
          }),
        });
      }

      // 4. Return the new, authoritative state of the entire section
      const updatedEducation = await tx.profileEducation.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { display_order: 'asc' },
      });

      return updatedEducation.map(
        (edu) =>
          ({
            id: edu.id,
            institution_name: edu.institution_name,
            degree_name: edu.degree_name ?? undefined,
            field_of_study: edu.field_of_study ?? undefined,
            start_date: edu.start_date ?? undefined,
            end_date: edu.end_date ?? undefined,
            description: edu.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              edu.metadata,
              edu.id,
              'Education_BulkUpdate',
            ),
            highlights: edu.highlights ?? [],
            display_order: edu.display_order,
            created_at: edu.created_at,
            updated_at: edu.updated_at,
          }) as EducationItemDto,
      );
    });
  }

  async bulkUpdateSkills(
    auth0UserId: string,
    dto: BulkUpdateSkillsDto,
  ): Promise<SkillItemDto[]> {
    const { itemsToCreate, itemsToUpdate, itemIdsToDelete } = dto;

    return this.prisma.$transaction(async (tx) => {
      // 1. Delete items marked for deletion
      if (itemIdsToDelete?.length) {
        await tx.profileSkill.deleteMany({
          where: { id: { in: itemIdsToDelete }, auth0_user_id: auth0UserId },
        });
      }

      // 2. Update existing items
      if (itemsToUpdate?.length) {
        for (const item of itemsToUpdate) {
          const { id, ...dataToUpdate } = item;
          await tx.profileSkill.update({
            where: { id: id, auth0_user_id: auth0UserId },
            data: {
              ...dataToUpdate,
              skill_name: dataToUpdate.skill_name,
            },
          });
        }
      }

      // 3. Create new items
      if (itemsToCreate?.length) {
        await tx.profileSkill.createMany({
          data: itemsToCreate.map((item, index) => {
            const { skill_name, ...rest } = item;
            return {
              ...rest,
              auth0_user_id: auth0UserId,
              skill_name: skill_name,
              display_order: item.display_order ?? index,
            };
          }),
        });
      }

      // 4. Return the new, authoritative state of the entire section
      const updatedSkills = await tx.profileSkill.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { display_order: 'asc' },
      });

      return updatedSkills.map(
        (skill) =>
          ({
            id: skill.id,
            skill_name: skill.skill_name,
            category: skill.category ?? undefined,
            proficiency: skill.proficiency ?? undefined,
            display_order: skill.display_order,
            created_at: skill.created_at,
            updated_at: skill.updated_at,
          }) as SkillItemDto,
      );
    });
  }

  async bulkUpdateCertifications(
    auth0UserId: string,
    dto: BulkUpdateCertificationsDto,
  ): Promise<CertificationItemDto[]> {
    const { itemsToCreate, itemsToUpdate, itemIdsToDelete } = dto;

    return this.prisma.$transaction(async (tx) => {
      // 1. Delete items marked for deletion
      if (itemIdsToDelete?.length) {
        await tx.profileCertification.deleteMany({
          where: { id: { in: itemIdsToDelete }, auth0_user_id: auth0UserId },
        });
      }

      // 2. Update existing items
      if (itemsToUpdate?.length) {
        for (const item of itemsToUpdate) {
          const { id, ...dataToUpdate } = item;
          await tx.profileCertification.update({
            where: { id: id, auth0_user_id: auth0UserId },
            data: {
              ...dataToUpdate,
              issue_date: dataToUpdate.issue_date,
              expiration_date: dataToUpdate.expiration_date,
              credential_id: dataToUpdate.credential_id,
              credential_url: dataToUpdate.credential_url,
              issuing_organization: dataToUpdate.issuing_organization,
            },
          });
        }
      }

      // 3. Create new items
      if (itemsToCreate?.length) {
        await tx.profileCertification.createMany({
          data: itemsToCreate.map((item, index) => {
            const {
              issue_date,
              expiration_date,
              credential_id,
              credential_url,
              issuing_organization,
              ...rest
            } = item;
            return {
              ...rest,
              auth0_user_id: auth0UserId,
              issue_date: issue_date,
              expiration_date: expiration_date,
              credential_id: credential_id,
              credential_url: credential_url,
              issuing_organization: issuing_organization,
              display_order: item.display_order ?? index,
            };
          }),
        });
      }

      // 4. Return the new, authoritative state of the entire section
      const updatedCertifications = await tx.profileCertification.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { display_order: 'asc' },
      });

      return updatedCertifications.map(
        (cert) =>
          ({
            id: cert.id,
            name: cert.name,
            issuing_organization: cert.issuing_organization,
            issue_date: cert.issue_date ?? undefined,
            expiration_date: cert.expiration_date ?? undefined,
            credential_id: cert.credential_id ?? undefined,
            credential_url: cert.credential_url ?? undefined,
            display_order: cert.display_order,
            created_at: cert.created_at,
            updated_at: cert.updated_at,
          }) as CertificationItemDto,
      );
    });
  }

  async bulkUpdateProjects(
    auth0UserId: string,
    dto: BulkUpdateProjectsDto,
  ): Promise<ProjectItemDto[]> {
    const { itemsToCreate, itemsToUpdate, itemIdsToDelete } = dto;

    return this.prisma.$transaction(async (tx) => {
      // 1. Delete items marked for deletion
      if (itemIdsToDelete?.length) {
        await tx.profileProject.deleteMany({
          where: { id: { in: itemIdsToDelete }, auth0_user_id: auth0UserId },
        });
      }

      // 2. Update existing items
      if (itemsToUpdate?.length) {
        for (const item of itemsToUpdate) {
          const { id, ...dataToUpdate } = item;
          await tx.profileProject.update({
            where: { id: id, auth0_user_id: auth0UserId },
            data: {
              ...dataToUpdate,
              project_name: dataToUpdate.project_name,
              project_url: dataToUpdate.project_url,
              metadata:
                dataToUpdate.metadata === undefined ||
                dataToUpdate.metadata === null
                  ? Prisma.JsonNull
                  : (dataToUpdate.metadata as Prisma.InputJsonValue),
            },
          });
        }
      }

      // 3. Create new items
      if (itemsToCreate?.length) {
        await tx.profileProject.createMany({
          data: itemsToCreate.map((item, index) => {
            const { project_name, project_url, ...rest } = item;
            return {
              ...rest,
              auth0_user_id: auth0UserId,
              project_name: project_name,
              project_url: project_url,
              display_order: item.display_order ?? index,
              metadata:
                item.metadata === undefined || item.metadata === null
                  ? Prisma.JsonNull
                  : (item.metadata as Prisma.InputJsonValue),
              highlights: item.highlights ?? [],
            };
          }),
        });
      }

      // 4. Return the new, authoritative state of the entire section
      const updatedProjects = await tx.profileProject.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { display_order: 'asc' },
      });

      return updatedProjects.map(
        (proj) =>
          ({
            id: proj.id,
            project_name: proj.project_name,
            role: proj.role ?? undefined,
            project_url: proj.project_url ?? undefined,
            description: proj.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              proj.metadata,
              proj.id,
              'Project_BulkUpdate',
            ),
            highlights: proj.highlights ?? [],
            display_order: proj.display_order,
            created_at: proj.created_at,
            updated_at: proj.updated_at,
          }) as ProjectItemDto,
      );
    });
  }

  async bulkUpdatePublications(
    auth0UserId: string,
    dto: BulkUpdatePublicationsDto,
  ): Promise<PublicationItemDto[]> {
    const { itemsToCreate, itemsToUpdate, itemIdsToDelete } = dto;

    return this.prisma.$transaction(async (tx) => {
      // 1. Delete items marked for deletion
      if (itemIdsToDelete?.length) {
        await tx.profilePublication.deleteMany({
          where: { id: { in: itemIdsToDelete }, auth0_user_id: auth0UserId },
        });
      }

      // 2. Update existing items
      if (itemsToUpdate?.length) {
        for (const item of itemsToUpdate) {
          const { id, ...dataToUpdate } = item;
          await tx.profilePublication.update({
            where: { id: id, auth0_user_id: auth0UserId },
            data: {
              ...dataToUpdate,
              publication_date: dataToUpdate.publication_date,
              metadata:
                dataToUpdate.metadata === undefined ||
                dataToUpdate.metadata === null
                  ? Prisma.JsonNull
                  : (dataToUpdate.metadata as Prisma.InputJsonValue),
            },
          });
        }
      }

      // 3. Create new items
      if (itemsToCreate?.length) {
        await tx.profilePublication.createMany({
          data: itemsToCreate.map((item, index) => {
            const { publication_date, ...rest } = item;
            return {
              ...rest,
              auth0_user_id: auth0UserId,
              publication_date: publication_date,
              display_order: index,
              metadata:
                item.metadata === undefined || item.metadata === null
                  ? Prisma.JsonNull
                  : (item.metadata as Prisma.InputJsonValue),
              highlights: item.highlights ?? [],
            };
          }),
        });
      }

      // 4. Return the new, authoritative state of the entire section
      const updatedPublications = await tx.profilePublication.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { display_order: 'asc' },
      });

      return updatedPublications.map(
        (pub) =>
          ({
            id: pub.id,
            title: pub.title,
            publisher: pub.publisher ?? undefined,
            publication_date: pub.publication_date ?? undefined,
            url: pub.url ?? undefined,
            description: pub.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              pub.metadata,
              pub.id,
              'Publication_BulkUpdate',
            ),
            highlights: pub.highlights ?? [],
            display_order: pub.display_order,
            created_at: pub.created_at,
            updated_at: pub.updated_at,
          }) as PublicationItemDto,
      );
    });
  }

  async bulkUpdateAwards(
    auth0UserId: string,
    dto: BulkUpdateAwardsDto,
  ): Promise<AwardItemDto[]> {
    const { itemsToCreate, itemsToUpdate, itemIdsToDelete } = dto;

    return this.prisma.$transaction(async (tx) => {
      // 1. Delete items marked for deletion
      if (itemIdsToDelete?.length) {
        await tx.profileAward.deleteMany({
          where: { id: { in: itemIdsToDelete }, auth0_user_id: auth0UserId },
        });
      }

      // 2. Update existing items
      if (itemsToUpdate?.length) {
        for (const item of itemsToUpdate) {
          const { id, ...dataToUpdate } = item;
          await tx.profileAward.update({
            where: { id: id, auth0_user_id: auth0UserId },
            data: {
              ...dataToUpdate,
              metadata:
                dataToUpdate.metadata === undefined ||
                dataToUpdate.metadata === null
                  ? Prisma.JsonNull
                  : (dataToUpdate.metadata as Prisma.InputJsonValue),
            },
          });
        }
      }

      // 3. Create new items
      if (itemsToCreate?.length) {
        await tx.profileAward.createMany({
          data: itemsToCreate.map((item, index) => {
            return {
              ...item,
              auth0_user_id: auth0UserId,
              display_order: index,
              metadata:
                item.metadata === undefined || item.metadata === null
                  ? Prisma.JsonNull
                  : (item.metadata as Prisma.InputJsonValue),
              highlights: item.highlights ?? [],
            };
          }),
        });
      }

      // 4. Return the new, authoritative state of the entire section
      const updatedAwards = await tx.profileAward.findMany({
        where: { auth0_user_id: auth0UserId },
        orderBy: { display_order: 'asc' },
      });

      return updatedAwards.map(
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
              'Award_BulkUpdate',
            ),
            highlights: award.highlights ?? [],
            display_order: award.display_order,
            created_at: award.created_at,
            updated_at: award.updated_at,
          }) as AwardItemDto,
      );
    });
  }

  async bulkUpdateVolunteerExperience(
    auth0UserId: string,
    dto: BulkUpdateVolunteerExperienceDto,
  ): Promise<VolunteerExperienceItemDto[]> {
    const { itemsToCreate, itemsToUpdate, itemIdsToDelete } = dto;

    return this.prisma.$transaction(async (tx) => {
      // 1. Delete items marked for deletion
      if (itemIdsToDelete?.length) {
        await tx.profileVolunteerExperience.deleteMany({
          where: { id: { in: itemIdsToDelete }, auth0_user_id: auth0UserId },
        });
      }

      // 2. Update existing items
      if (itemsToUpdate?.length) {
        for (const item of itemsToUpdate) {
          const { id, ...dataToUpdate } = item;
          await tx.profileVolunteerExperience.update({
            where: { id: id, auth0_user_id: auth0UserId },
            data: {
              ...dataToUpdate,
              start_date: dataToUpdate.start_date,
              end_date: dataToUpdate.end_date,
              metadata:
                dataToUpdate.metadata === undefined ||
                dataToUpdate.metadata === null
                  ? Prisma.JsonNull
                  : (dataToUpdate.metadata as Prisma.InputJsonValue),
            },
          });
        }
      }

      // 3. Create new items
      if (itemsToCreate?.length) {
        await tx.profileVolunteerExperience.createMany({
          data: itemsToCreate.map((item, index) => {
            const { start_date, end_date, ...rest } = item;
            return {
              ...rest,
              auth0_user_id: auth0UserId,
              start_date: start_date,
              end_date: end_date,
              display_order: item.display_order ?? index,
              metadata:
                item.metadata === undefined || item.metadata === null
                  ? Prisma.JsonNull
                  : (item.metadata as Prisma.InputJsonValue),
              highlights: item.highlights ?? [],
            };
          }),
        });
      }

      // 4. Return the new, authoritative state of the entire section
      const updatedVolunteerExperience =
        await tx.profileVolunteerExperience.findMany({
          where: { auth0_user_id: auth0UserId },
          orderBy: { display_order: 'asc' },
        });

      return updatedVolunteerExperience.map(
        (vol) =>
          ({
            id: vol.id,
            organization: vol.organization,
            role: vol.role,
            cause: vol.cause ?? undefined,
            start_date: vol.start_date ?? undefined,
            end_date: vol.end_date ?? undefined,
            description: vol.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              vol.metadata,
              vol.id,
              'VolunteerExp_BulkUpdate',
            ),
            highlights: vol.highlights ?? [],
            display_order: vol.display_order,
            created_at: vol.created_at,
            updated_at: vol.updated_at,
          }) as VolunteerExperienceItemDto,
      );
    });
  }

  async getSectionItem(
    userId: string,
    sectionType: string,
    itemId: string,
  ): Promise<Record<string, unknown> | null> {
    this.logger.log(
      `Fetching item ${itemId} from section ${sectionType} for user: ${userId}`,
    );
    const auth0UserId = userId;

    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });

    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when fetching item ${itemId} from section ${sectionType}`,
      );
      throw new NotFoundException(
        `User not found when trying to fetch item from section ${sectionType}.`,
      );
    }

    let itemData: Record<string, unknown> | null = null;

    switch (sectionType) {
      case 'experience': {
        const experience = await this.prisma.profileExperience.findUnique({
          where: { id: itemId, auth0_user_id: auth0UserId },
        });
        if (experience) {
          itemData = {
            id: experience.id,
            job_title: experience.job_title,
            company_name: experience.company_name,
            location: experience.location ?? undefined,
            start_date: experience.start_date ?? undefined,
            end_date: experience.end_date ?? undefined,
            description: experience.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              experience.metadata,
              experience.id,
              'Experience_GetItem',
            ),
            highlights: experience.highlights ?? [],
            display_order: experience.display_order,
            created_at: experience.created_at,
            updated_at: experience.updated_at,
          };
        }
        break;
      }
      case 'education': {
        const education = await this.prisma.profileEducation.findUnique({
          where: { id: itemId, auth0_user_id: auth0UserId },
        });
        if (education) {
          itemData = {
            id: education.id,
            institution_name: education.institution_name,
            degree_name: education.degree_name ?? undefined,
            field_of_study: education.field_of_study ?? undefined,
            start_date: education.start_date ?? undefined,
            end_date: education.end_date ?? undefined,
            description: education.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              education.metadata,
              education.id,
              'Education_GetItem',
            ),
            highlights: education.highlights ?? [],
            display_order: education.display_order,
            created_at: education.created_at,
            updated_at: education.updated_at,
          };
        }
        break;
      }
      case 'projects': {
        const project = await this.prisma.profileProject.findUnique({
          where: { id: itemId, auth0_user_id: auth0UserId },
        });
        if (project) {
          itemData = {
            id: project.id,
            project_name: project.project_name,
            role: project.role ?? undefined,
            project_url: project.project_url ?? undefined,
            description: project.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              project.metadata,
              project.id,
              'Project_GetItem',
            ),
            highlights: project.highlights ?? [],
            display_order: project.display_order,
            created_at: project.created_at,
            updated_at: project.updated_at,
          };
        }
        break;
      }
      case 'skills': {
        const skill = await this.prisma.profileSkill.findUnique({
          where: { id: itemId, auth0_user_id: auth0UserId },
        });
        if (skill) {
          itemData = {
            id: skill.id,
            skill_name: skill.skill_name,
            category: skill.category ?? undefined,
            proficiency: skill.proficiency ?? undefined,
            display_order: skill.display_order,
            created_at: skill.created_at,
            updated_at: skill.updated_at,
          };
        }
        break;
      }
      case 'certifications': {
        const certification = await this.prisma.profileCertification.findUnique(
          {
            where: { id: itemId, auth0_user_id: auth0UserId },
          },
        );
        if (certification) {
          itemData = {
            id: certification.id,
            name: certification.name,
            issuing_organization: certification.issuing_organization,
            issue_date: certification.issue_date ?? undefined,
            expiration_date: certification.expiration_date ?? undefined,
            credential_id: certification.credential_id ?? undefined,
            credential_url: certification.credential_url ?? undefined,
            display_order: certification.display_order,
            created_at: certification.created_at,
            updated_at: certification.updated_at,
          };
        }
        break;
      }
      case 'awards': {
        const award = await this.prisma.profileAward.findUnique({
          where: { id: itemId, auth0_user_id: auth0UserId },
        });
        if (award) {
          itemData = {
            id: award.id,
            title: award.title,
            awarder: award.awarder ?? undefined,
            date: award.date ?? undefined,
            description: award.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              award.metadata,
              award.id,
              'Award_GetItem',
            ),
            highlights: award.highlights ?? [],
            display_order: award.display_order,
            created_at: award.created_at,
            updated_at: award.updated_at,
          };
        }
        break;
      }
      case 'publications': {
        const publication = await this.prisma.profilePublication.findUnique({
          where: { id: itemId, auth0_user_id: auth0UserId },
        });
        if (publication) {
          itemData = {
            id: publication.id,
            title: publication.title,
            publisher: publication.publisher ?? undefined,
            publication_date: publication.publication_date ?? undefined,
            url: publication.url ?? undefined,
            description: publication.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              publication.metadata,
              publication.id,
              'Publication_GetItem',
            ),
            highlights: publication.highlights ?? [],
            display_order: publication.display_order,
            created_at: publication.created_at,
            updated_at: publication.updated_at,
          };
        }
        break;
      }
      case 'volunteerExperience': {
        const volunteerExp =
          await this.prisma.profileVolunteerExperience.findUnique({
            where: { id: itemId, auth0_user_id: auth0UserId },
          });
        if (volunteerExp) {
          itemData = {
            id: volunteerExp.id,
            organization: volunteerExp.organization,
            role: volunteerExp.role,
            cause: volunteerExp.cause ?? undefined,
            start_date: volunteerExp.start_date ?? undefined,
            end_date: volunteerExp.end_date ?? undefined,
            description: volunteerExp.description ?? undefined,
            metadata: mapPrismaJsonToDtoMetadata(
              volunteerExp.metadata,
              volunteerExp.id,
              'VolunteerExp_GetItem',
            ),
            highlights: volunteerExp.highlights ?? [],
            display_order: volunteerExp.display_order,
            created_at: volunteerExp.created_at,
            updated_at: volunteerExp.updated_at,
          };
        }
        break;
      }
      default:
        this.logger.warn(
          `Attempted to fetch item from unsupported section: ${sectionType} for user ${auth0UserId}`,
        );
        throw new NotFoundException(
          `Profile section '${sectionType}' not found or not supported.`,
        );
    }

    if (!itemData) {
      this.logger.log(
        `Item ${itemId} not found in section ${sectionType} for user ${auth0UserId}`,
      );
      return null;
    }

    return itemData;
  }
}
