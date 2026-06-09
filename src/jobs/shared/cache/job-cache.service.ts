import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { PrismaService } from '../../../database/prisma.service';
import {
  CachedJobRequirements,
  ExtractedRequirements,
  SeniorityLevel,
} from '../types/job-requirements.types';

function mapToDomain(row: {
  id: string;
  job_hash: string;
  must_have_skills: string[];
  nice_to_have_skills: string[];
  min_years_experience: number;
  seniority_level: string;
  domain: string;
  role_category: string;
  confidence: number;
  extracted_at: Date;
  model_used: string;
  created_at: Date;
  updated_at: Date;
}): CachedJobRequirements {
  return {
    id: row.id,
    jobHash: row.job_hash,
    requirements: {
      mustHaveSkills: row.must_have_skills,
      niceToHaveSkills: row.nice_to_have_skills,
      minYearsExperience: row.min_years_experience,
      seniorityLevel: row.seniority_level as SeniorityLevel,
      domain: row.domain,
      roleCategory: row.role_category,
      confidence: row.confidence,
      extractedAt: new Date(row.extracted_at),
      modelUsed: row.model_used,
    },
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

@Injectable()
export class JobCacheService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {
    this.logger.log('JobCacheService initialized');
  }

  async getByHash(jobHash: string): Promise<CachedJobRequirements | null> {
    try {
      const row = await this.prisma.jobRequirementsCache.findUnique({
        where: { job_hash: jobHash },
      });

      if (!row) {
        this.logger.log(`Cache miss for job hash: ${jobHash.substring(0, 16)}...`);
        return null;
      }

      this.logger.log(`Cache hit for job hash: ${jobHash.substring(0, 16)}...`);
      return mapToDomain(row);
    } catch (error) {
      this.logger.error(
        `Failed to retrieve from cache for hash ${jobHash}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return null;
    }
  }

  async set(
    jobHash: string,
    requirements: ExtractedRequirements,
  ): Promise<CachedJobRequirements> {
    try {
      const row = await this.prisma.jobRequirementsCache.upsert({
        where: { job_hash: jobHash },
        update: {
          must_have_skills: requirements.mustHaveSkills,
          nice_to_have_skills: requirements.niceToHaveSkills,
          min_years_experience: requirements.minYearsExperience,
          seniority_level: requirements.seniorityLevel,
          domain: requirements.domain,
          role_category: requirements.roleCategory,
          confidence: requirements.confidence,
          model_used: requirements.modelUsed,
        },
        create: {
          job_hash: jobHash,
          must_have_skills: requirements.mustHaveSkills,
          nice_to_have_skills: requirements.niceToHaveSkills,
          min_years_experience: requirements.minYearsExperience,
          seniority_level: requirements.seniorityLevel,
          domain: requirements.domain,
          role_category: requirements.roleCategory,
          confidence: requirements.confidence,
          model_used: requirements.modelUsed,
        },
      });

      this.logger.log(`Cached requirements for job hash: ${jobHash.substring(0, 16)}...`);
      return mapToDomain(row);
    } catch (error) {
      this.logger.error(
        `Failed to cache requirements for hash ${jobHash}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw error;
    }
  }
}
