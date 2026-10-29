import { Injectable } from '@nestjs/common';
import { SectionType, ChunkType } from '@prisma/client';
import { LoggerService } from '../../logger/logger.service';

export interface ProfileChunk {
  type: ChunkType;
  text: string;
}

/**
 * Service responsible for generating chunks from profile item data
 * Each chunk represents a focused piece of searchable content
 */
@Injectable()
export class ProfileChunkGeneratorService {
  constructor(private readonly logger: LoggerService) {
    this.logger.setContext(ProfileChunkGeneratorService.name);
  }

  /**
   * Generate chunks from profile item data based on section type
   */
  generateChunks(data: unknown, sectionType: SectionType): ProfileChunk[] {
    if (!data || typeof data !== 'object') {
      this.logger.warn(`Invalid data for chunking: ${typeof data}`);
      return [];
    }

    switch (sectionType) {
      case SectionType.EXPERIENCE:
        return this.chunkExperience(data);
      case SectionType.PROJECTS:
        return this.chunkProject(data);
      case SectionType.SKILLS:
        return this.chunkSkill(data);
      case SectionType.EDUCATION:
        return this.chunkEducation(data);
      case SectionType.CERTIFICATIONS:
        return this.chunkCertification(data);
      case SectionType.AWARDS:
        return this.chunkAward(data);
      case SectionType.PUBLICATIONS:
        return this.chunkPublication(data);
      case SectionType.VOLUNTEER_EXPERIENCE:
        return this.chunkVolunteerExperience(data);
      case SectionType.ABOUT_ME:
        return this.chunkAboutMe(data);
      case SectionType.SKILLS_SUMMARY:
        return this.chunkSkillsSummary(data);
      default:
        this.logger.warn(
          `Unknown section type for chunking: ${String(sectionType)}`,
        );
        return [];
    }
  }

  /**
   * Chunk EXPERIENCE section
   */
  private chunkExperience(data: unknown): ProfileChunk[] {
    const exp = data as Record<string, unknown>;
    const chunks: ProfileChunk[] = [];

    // TITLE_ROLE chunk
    const jobTitle =
      typeof exp.job_title === 'string'
        ? exp.job_title
        : typeof exp.jobTitle === 'string'
          ? exp.jobTitle
          : '';
    const company =
      typeof exp.company_name === 'string'
        ? exp.company_name
        : typeof exp.company === 'string'
          ? exp.company
          : '';

    if (jobTitle || company) {
      const titleParts = [jobTitle, company].filter(Boolean);
      chunks.push({
        type: ChunkType.TITLE_ROLE,
        text: titleParts.join(' at '),
      });
    }

    // DESCRIPTION chunk
    if (exp.description && typeof exp.description === 'string') {
      chunks.push({
        type: ChunkType.DESCRIPTION,
        text: exp.description,
      });
    }

    // HIGHLIGHT chunks (one per highlight)
    if (Array.isArray(exp.highlights)) {
      exp.highlights.forEach((highlight) => {
        if (typeof highlight === 'string' && highlight.trim()) {
          chunks.push({
            type: ChunkType.HIGHLIGHT,
            text: highlight.trim(),
          });
        }
      });
    }

    // METADATA chunks (recursive extraction)
    if (exp.metadata && typeof exp.metadata === 'object') {
      chunks.push(...this.extractMetadataChunks(exp.metadata));
    }

    return chunks;
  }

  /**
   * Chunk PROJECTS section
   */
  private chunkProject(data: unknown): ProfileChunk[] {
    const project = data as Record<string, unknown>;
    const chunks: ProfileChunk[] = [];

    // TITLE_ROLE chunk
    const name =
      typeof project.project_name === 'string' ? project.project_name : '';
    const role = typeof project.role === 'string' ? project.role : '';

    if (name || role) {
      const titleParts = [name, role].filter(Boolean);
      chunks.push({
        type: ChunkType.TITLE_ROLE,
        text: titleParts.join(' - '),
      });
    }

    // DESCRIPTION chunk
    if (project.description && typeof project.description === 'string') {
      chunks.push({
        type: ChunkType.DESCRIPTION,
        text: project.description,
      });
    }

    // HIGHLIGHT chunks
    if (Array.isArray(project.highlights)) {
      project.highlights.forEach((highlight) => {
        if (typeof highlight === 'string' && highlight.trim()) {
          chunks.push({
            type: ChunkType.HIGHLIGHT,
            text: highlight.trim(),
          });
        }
      });
    }

    // METADATA chunks
    if (project.metadata && typeof project.metadata === 'object') {
      chunks.push(...this.extractMetadataChunks(project.metadata));
    }

    return chunks;
  }

  /**
   * Chunk SKILLS section
   */
  private chunkSkill(data: unknown): ProfileChunk[] {
    const skill = data as Record<string, unknown>;
    const chunks: ProfileChunk[] = [];

    // SKILL_FULL chunk (all in one)
    const skillName =
      typeof skill.skill_name === 'string' ? skill.skill_name : '';
    const category = typeof skill.category === 'string' ? skill.category : '';
    const proficiency =
      typeof skill.proficiency === 'string' ? skill.proficiency : '';

    if (skillName) {
      const parts = [skillName, category, proficiency].filter(Boolean);
      chunks.push({
        type: ChunkType.SKILL_FULL,
        text: parts.join(' '),
      });
    }

    return chunks;
  }

  /**
   * Chunk EDUCATION section
   */
  private chunkEducation(data: unknown): ProfileChunk[] {
    const edu = data as Record<string, unknown>;
    const chunks: ProfileChunk[] = [];

    // DEGREE_INST chunk
    const degree = typeof edu.degree_name === 'string' ? edu.degree_name : '';
    const field =
      typeof edu.field_of_study === 'string' ? edu.field_of_study : '';
    const institution =
      typeof edu.institution_name === 'string' ? edu.institution_name : '';

    if (degree || field || institution) {
      const parts = [];
      if (degree && field) {
        parts.push(`${degree} in ${field}`);
      } else if (degree) {
        parts.push(degree);
      } else if (field) {
        parts.push(field);
      }
      if (institution) {
        parts.push(`at ${institution}`);
      }
      chunks.push({
        type: ChunkType.DEGREE_INST,
        text: parts.join(' '),
      });
    }

    // DESCRIPTION chunk
    if (edu.description && typeof edu.description === 'string') {
      chunks.push({
        type: ChunkType.DESCRIPTION,
        text: edu.description,
      });
    }

    // HIGHLIGHT chunks
    if (Array.isArray(edu.highlights)) {
      edu.highlights.forEach((highlight) => {
        if (typeof highlight === 'string' && highlight.trim()) {
          chunks.push({
            type: ChunkType.HIGHLIGHT,
            text: highlight.trim(),
          });
        }
      });
    }

    // METADATA chunks
    if (edu.metadata && typeof edu.metadata === 'object') {
      chunks.push(...this.extractMetadataChunks(edu.metadata));
    }

    return chunks;
  }

  /**
   * Chunk CERTIFICATIONS section
   */
  private chunkCertification(data: unknown): ProfileChunk[] {
    const cert = data as Record<string, unknown>;
    const chunks: ProfileChunk[] = [];

    // CERT_FULL chunk
    const name = typeof cert.name === 'string' ? cert.name : '';
    const issuer =
      typeof cert.issuing_organization === 'string'
        ? cert.issuing_organization
        : '';

    if (name || issuer) {
      const parts = [name, issuer ? `from ${issuer}` : ''].filter(Boolean);
      chunks.push({
        type: ChunkType.CERT_FULL,
        text: parts.join(' '),
      });
    }

    return chunks;
  }

  /**
   * Chunk AWARDS section
   */
  private chunkAward(data: unknown): ProfileChunk[] {
    const award = data as Record<string, unknown>;
    const chunks: ProfileChunk[] = [];

    // AWARD_TITLE chunk
    const title =
      typeof award.title === 'string'
        ? award.title
        : typeof award.name === 'string'
          ? award.name
          : '';
    const awarder = typeof award.awarder === 'string' ? award.awarder : '';

    if (title || awarder) {
      const parts = [title, awarder ? `from ${awarder}` : ''].filter(Boolean);
      chunks.push({
        type: ChunkType.AWARD_TITLE,
        text: parts.join(' '),
      });
    }

    // DESCRIPTION chunk
    if (award.description && typeof award.description === 'string') {
      chunks.push({
        type: ChunkType.DESCRIPTION,
        text: award.description,
      });
    }

    // HIGHLIGHT chunks
    if (Array.isArray(award.highlights)) {
      award.highlights.forEach((highlight) => {
        if (typeof highlight === 'string' && highlight.trim()) {
          chunks.push({
            type: ChunkType.HIGHLIGHT,
            text: highlight.trim(),
          });
        }
      });
    }

    // METADATA chunks
    if (award.metadata && typeof award.metadata === 'object') {
      chunks.push(...this.extractMetadataChunks(award.metadata));
    }

    return chunks;
  }

  /**
   * Chunk PUBLICATIONS section
   */
  private chunkPublication(data: unknown): ProfileChunk[] {
    const pub = data as Record<string, unknown>;
    const chunks: ProfileChunk[] = [];

    // PUB_TITLE chunk
    const title = typeof pub.title === 'string' ? pub.title : '';
    const publisher = typeof pub.publisher === 'string' ? pub.publisher : '';

    if (title || publisher) {
      const parts = [title, publisher ? `in ${publisher}` : ''].filter(Boolean);
      chunks.push({
        type: ChunkType.PUB_TITLE,
        text: parts.join(' '),
      });
    }

    // DESCRIPTION chunk
    if (pub.description && typeof pub.description === 'string') {
      chunks.push({
        type: ChunkType.DESCRIPTION,
        text: pub.description,
      });
    }

    // HIGHLIGHT chunks
    if (Array.isArray(pub.highlights)) {
      pub.highlights.forEach((highlight) => {
        if (typeof highlight === 'string' && highlight.trim()) {
          chunks.push({
            type: ChunkType.HIGHLIGHT,
            text: highlight.trim(),
          });
        }
      });
    }

    // METADATA chunks
    if (pub.metadata && typeof pub.metadata === 'object') {
      chunks.push(...this.extractMetadataChunks(pub.metadata));
    }

    return chunks;
  }

  /**
   * Chunk VOLUNTEER_EXPERIENCE section
   */
  private chunkVolunteerExperience(data: unknown): ProfileChunk[] {
    const volunteer = data as Record<string, unknown>;
    const chunks: ProfileChunk[] = [];

    // ROLE_ORG chunk
    const role = typeof volunteer.role === 'string' ? volunteer.role : '';
    const organization =
      typeof volunteer.organization === 'string' ? volunteer.organization : '';

    if (role || organization) {
      const parts = [role, organization ? `at ${organization}` : ''].filter(
        Boolean,
      );
      chunks.push({
        type: ChunkType.ROLE_ORG,
        text: parts.join(' '),
      });
    }

    // CAUSE chunk
    if (volunteer.cause && typeof volunteer.cause === 'string') {
      chunks.push({
        type: ChunkType.CAUSE,
        text: volunteer.cause,
      });
    }

    // DESCRIPTION chunk
    if (volunteer.description && typeof volunteer.description === 'string') {
      chunks.push({
        type: ChunkType.DESCRIPTION,
        text: volunteer.description,
      });
    }

    // HIGHLIGHT chunks
    if (Array.isArray(volunteer.highlights)) {
      volunteer.highlights.forEach((highlight) => {
        if (typeof highlight === 'string' && highlight.trim()) {
          chunks.push({
            type: ChunkType.HIGHLIGHT,
            text: highlight.trim(),
          });
        }
      });
    }

    // METADATA chunks
    if (volunteer.metadata && typeof volunteer.metadata === 'object') {
      chunks.push(...this.extractMetadataChunks(volunteer.metadata));
    }

    return chunks;
  }

  /**
   * Chunk ABOUT_ME section
   */
  private chunkAboutMe(data: unknown): ProfileChunk[] {
    const aboutMe = data as Record<string, unknown>;
    const chunks: ProfileChunk[] = [];

    // DESCRIPTION chunk
    if (aboutMe.description && typeof aboutMe.description === 'string') {
      chunks.push({
        type: ChunkType.DESCRIPTION,
        text: aboutMe.description,
      });
    }

    // HIGHLIGHT chunks
    if (Array.isArray(aboutMe.highlights)) {
      aboutMe.highlights.forEach((highlight) => {
        if (typeof highlight === 'string' && highlight.trim()) {
          chunks.push({
            type: ChunkType.HIGHLIGHT,
            text: highlight.trim(),
          });
        }
      });
    }

    // METADATA chunks
    if (aboutMe.metadata && typeof aboutMe.metadata === 'object') {
      chunks.push(...this.extractMetadataChunks(aboutMe.metadata));
    }

    return chunks;
  }

  /**
   * Chunk SKILLS_SUMMARY section
   */
  private chunkSkillsSummary(data: unknown): ProfileChunk[] {
    const summary = data as Record<string, unknown>;
    const chunks: ProfileChunk[] = [];

    // DESCRIPTION chunk
    if (summary.description && typeof summary.description === 'string') {
      chunks.push({
        type: ChunkType.DESCRIPTION,
        text: summary.description,
      });
    }

    // HIGHLIGHT chunks
    if (Array.isArray(summary.highlights)) {
      summary.highlights.forEach((highlight) => {
        if (typeof highlight === 'string' && highlight.trim()) {
          chunks.push({
            type: ChunkType.HIGHLIGHT,
            text: highlight.trim(),
          });
        }
      });
    }

    return chunks;
  }

  /**
   * Recursively extract all arrays from metadata, each becomes a separate chunk
   */
  private extractMetadataChunks(
    metadata: unknown,
    path: string = '',
  ): ProfileChunk[] {
    const chunks: ProfileChunk[] = [];

    if (!metadata || typeof metadata !== 'object') {
      return chunks;
    }

    if (Array.isArray(metadata)) {
      // This is an array - flatten it to strings and create a chunk
      const strings = this.flattenToStrings(metadata);
      if (strings.length > 0) {
        chunks.push({
          type: ChunkType.METADATA,
          text: strings.join(' '),
        });
      }
    } else {
      // This is an object - recurse into each property
      for (const [key, value] of Object.entries(metadata)) {
        const newPath = path ? `${path}.${key}` : key;

        if (!path && key === 'evidence' && Array.isArray(value)) {
          // One chunk per highlight's evidence: its skills and metric, without the index
          for (const entry of value) {
            if (!entry || typeof entry !== 'object') continue;
            const { skills, metric } = entry as Record<string, unknown>;
            const strings = this.flattenToStrings(skills);
            if (typeof metric === 'string' && metric.trim()) {
              strings.push(metric.trim());
            }
            if (strings.length > 0) {
              chunks.push({
                type: ChunkType.METADATA,
                text: strings.join(' '),
              });
            }
          }
        } else if (Array.isArray(value)) {
          // Found an array - flatten and create chunk
          const strings = this.flattenToStrings(value);
          if (strings.length > 0) {
            chunks.push({
              type: ChunkType.METADATA,
              text: strings.join(' '),
            });
          }
        } else if (value && typeof value === 'object') {
          // Nested object - recurse
          chunks.push(...this.extractMetadataChunks(value, newPath));
        }
        // Skip primitives (strings, numbers, booleans) at top level
      }
    }

    return chunks;
  }

  /**
   * Flatten array to strings (handles nested arrays and objects within arrays)
   */
  private flattenToStrings(value: unknown): string[] {
    const results: string[] = [];

    if (value === null || value === undefined) {
      return results;
    }

    if (typeof value === 'string' && value.trim()) {
      results.push(value.trim());
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      results.push(String(value));
    } else if (Array.isArray(value)) {
      for (const item of value) {
        results.push(...this.flattenToStrings(item));
      }
    } else if (typeof value === 'object') {
      // Object within array - flatten all its values
      for (const objValue of Object.values(value)) {
        results.push(...this.flattenToStrings(objValue));
      }
    }

    return results;
  }
}
