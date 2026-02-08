import { Injectable } from '@nestjs/common';
import { SectionType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';

/**
 * Service responsible for generating and storing embeddings for profile items
 * Embeddings enable semantic search of profile data using natural language queries
 */
@Injectable()
export class ProfileEmbeddingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly llmProxy: LlmProxyService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Generate embedding for a profile item version (async, fire-and-forget)
   * This method is designed to be called asynchronously without blocking profile operations
   * Errors are logged but do not propagate to ensure profile operations always succeed
   *
   * @param versionId - The ID of the ProfileItemVersion to generate embedding for
   */
  async generateEmbeddingAsync(versionId: string): Promise<void> {
    try {
      const version = await this.prisma.profileItemVersion.findUnique({
        where: { id: versionId },
      });

      if (!version) {
        this.logger.warn(
          `Version ${versionId} not found for embedding generation`,
        );
        return;
      }

      // Construct searchable text from profile item data
      const embeddingText = this.constructEmbeddingText(
        version.data,
        version.section_type,
      );

      // Generate embedding using Amazon Titan Embed Text v2
      const embedding = await this.llmProxy.generateEmbedding(embeddingText);

      // Validate embedding dimensions
      if (embedding.length !== 1024) {
        throw new Error(
          `Invalid embedding dimension: ${embedding.length}, expected 1024`,
        );
      }

      // Store embedding in database (pgvector format)
      // Use raw SQL because content_embedding is Unsupported type in Prisma
      await this.prisma.$executeRaw`
        UPDATE user_content.profile_item_versions
        SET content_embedding = ${`[${embedding.join(',')}]`}::vector
        WHERE id = ${versionId}
      `;

      this.logger.debug(
        `Successfully generated embedding for version ${versionId}`,
      );
    } catch (error) {
      // Fire-and-forget pattern: log error but don't throw
      // Profile operation has already succeeded, embedding is optional
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      const errorStack = error instanceof Error ? error.stack : undefined;

      if (error instanceof Error && error.name === 'ThrottlingException') {
        this.logger.warn(
          `Throttled embedding generation for version ${versionId}, will retry on next update`,
        );
      } else if (
        error instanceof Error &&
        error.name === 'ServiceUnavailableException'
      ) {
        this.logger.error(
          `Bedrock unavailable for version ${versionId}: ${errorMessage}`,
          errorStack,
        );
      } else {
        this.logger.error(
          `Unexpected error generating embedding for version ${versionId}: ${errorMessage}`,
          errorStack,
        );
      }
    }
  }

  /**
   * Construct searchable text from profile item data
   * Creates rich, structured text that captures semantic meaning for embedding generation
   *
   * @param data - The profile item data (JSON)
   * @param sectionType - The type of profile section
   * @returns Formatted text suitable for embedding generation
   */
  private constructEmbeddingText(
    data: unknown,
    sectionType: SectionType,
  ): string {
    // Ensure data is an object
    if (!data || typeof data !== 'object') {
      return JSON.stringify(data);
    }

    switch (sectionType) {
      case SectionType.EXPERIENCE:
        return this.constructExperienceText(data);
      case SectionType.EDUCATION:
        return this.constructEducationText(data);
      case SectionType.PROJECTS:
        return this.constructProjectText(data);
      case SectionType.SKILLS:
        return this.constructSkillText(data);
      case SectionType.CERTIFICATIONS:
        return this.constructCertificationText(data);
      case SectionType.AWARDS:
        return this.constructAwardText(data);
      case SectionType.PUBLICATIONS:
        return this.constructPublicationText(data);
      case SectionType.VOLUNTEER_EXPERIENCE:
        return this.constructVolunteerText(data);
      case SectionType.ABOUT_ME:
      case SectionType.SKILLS_SUMMARY:
        return this.constructSingleItemText(data, sectionType);
      default:
        // Fallback for unknown section types
        return JSON.stringify(data);
    }
  }

  /**
   * Construct embedding text for EXPERIENCE section
   * Format: Job title, company, duration, description, highlights, and metadata
   */
  private constructExperienceText(data: unknown): string {
    const exp = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line
    const jobTitle = typeof exp.jobTitle === 'string' ? exp.jobTitle : '';
    const company = typeof exp.company === 'string' ? exp.company : '';

    if (jobTitle && company) {
      parts.push(`Experience: ${jobTitle} at ${company}`);
    } else if (jobTitle) {
      parts.push(`Experience: ${jobTitle}`);
    } else if (company) {
      parts.push(`Experience at ${company}`);
    }

    // Company
    if (company) {
      parts.push(`Company: ${company}`);
    }

    // Location
    if (typeof exp.location === 'string') {
      parts.push(`Location: ${exp.location}`);
    }

    // Duration
    const startDate = typeof exp.startDate === 'string' ? exp.startDate : '';
    const endDate = typeof exp.endDate === 'string' ? exp.endDate : 'Present';
    if (startDate) {
      parts.push(`Duration: ${startDate} - ${endDate}`);
    }

    // Employment type
    if (typeof exp.employmentType === 'string') {
      parts.push(`Type: ${exp.employmentType}`);
    }

    // Description
    if (exp.description && typeof exp.description === 'string') {
      parts.push(`Description: ${exp.description}`);
    }

    // Highlights
    if (Array.isArray(exp.highlights) && exp.highlights.length > 0) {
      parts.push('Highlights:');
      exp.highlights.forEach((highlight) => {
        if (typeof highlight === 'string') {
          parts.push(`- ${highlight}`);
        }
      });
    }

    // Metadata (skills, technologies, tools)
    if (exp.metadata && typeof exp.metadata === 'object') {
      const metadata = exp.metadata as Record<string, unknown>;

      if (Array.isArray(metadata.skills) && metadata.skills.length > 0) {
        const skills = metadata.skills
          .filter((s) => typeof s === 'string')
          .join(', ');
        if (skills) {
          parts.push(`Skills: ${skills}`);
        }
      }

      if (
        Array.isArray(metadata.technologies) &&
        metadata.technologies.length > 0
      ) {
        const technologies = metadata.technologies
          .filter((t) => typeof t === 'string')
          .join(', ');
        if (technologies) {
          parts.push(`Technologies: ${technologies}`);
        }
      }

      if (Array.isArray(metadata.tools) && metadata.tools.length > 0) {
        const tools = metadata.tools
          .filter((t) => typeof t === 'string')
          .join(', ');
        if (tools) {
          parts.push(`Tools: ${tools}`);
        }
      }
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for EDUCATION section
   * Format: Degree, institution, field of study, duration, and highlights
   */
  private constructEducationText(data: unknown): string {
    const edu = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line
    const degree = typeof edu.degree === 'string' ? edu.degree : '';
    const fieldOfStudy =
      typeof edu.fieldOfStudy === 'string' ? edu.fieldOfStudy : '';

    if (degree && fieldOfStudy) {
      parts.push(`Education: ${degree} in ${fieldOfStudy}`);
    } else if (degree) {
      parts.push(`Education: ${degree}`);
    }

    // Institution
    if (typeof edu.institution === 'string') {
      parts.push(`Institution: ${edu.institution}`);
    }

    // Field of study
    if (fieldOfStudy && !parts[0]?.includes(fieldOfStudy)) {
      parts.push(`Field: ${fieldOfStudy}`);
    }

    // Location
    if (typeof edu.location === 'string') {
      parts.push(`Location: ${edu.location}`);
    }

    // Duration
    const startDate = typeof edu.startDate === 'string' ? edu.startDate : '';
    const endDate = typeof edu.endDate === 'string' ? edu.endDate : 'Present';
    if (startDate) {
      parts.push(`Duration: ${startDate} - ${endDate}`);
    }

    // Grade/GPA
    if (typeof edu.grade === 'string') {
      parts.push(`Grade: ${edu.grade}`);
    }

    // Description
    if (edu.description && typeof edu.description === 'string') {
      parts.push(`Description: ${edu.description}`);
    }

    // Highlights
    if (Array.isArray(edu.highlights) && edu.highlights.length > 0) {
      parts.push('Highlights:');
      edu.highlights.forEach((highlight) => {
        if (typeof highlight === 'string') {
          parts.push(`- ${highlight}`);
        }
      });
    }

    // Activities
    if (edu.activities && typeof edu.activities === 'string') {
      parts.push(`Activities: ${edu.activities}`);
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for PROJECTS section
   * Format: Project name, role, description, technologies, and highlights
   */
  private constructProjectText(data: unknown): string {
    const project = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line
    const name = typeof project.name === 'string' ? project.name : '';
    const role = typeof project.role === 'string' ? project.role : '';

    if (name && role) {
      parts.push(`Project: ${name} - ${role}`);
    } else if (name) {
      parts.push(`Project: ${name}`);
    }

    // Role
    if (role && !parts[0]?.includes(role)) {
      parts.push(`Role: ${role}`);
    }

    // Organization/Company
    if (typeof project.organization === 'string') {
      parts.push(`Organization: ${project.organization}`);
    }

    // Duration
    const startDate =
      typeof project.startDate === 'string' ? project.startDate : '';
    const endDate =
      typeof project.endDate === 'string' ? project.endDate : 'Present';
    if (startDate) {
      parts.push(`Duration: ${startDate} - ${endDate}`);
    }

    // Description
    if (project.description && typeof project.description === 'string') {
      parts.push(`Description: ${project.description}`);
    }

    // Technologies
    if (
      Array.isArray(project.technologies) &&
      project.technologies.length > 0
    ) {
      const technologies = project.technologies
        .filter((t) => typeof t === 'string')
        .join(', ');
      if (technologies) {
        parts.push(`Technologies: ${technologies}`);
      }
    }

    // Highlights
    if (Array.isArray(project.highlights) && project.highlights.length > 0) {
      parts.push('Highlights:');
      project.highlights.forEach((highlight) => {
        if (typeof highlight === 'string') {
          parts.push(`- ${highlight}`);
        }
      });
    }

    // URL
    if (project.url && typeof project.url === 'string') {
      parts.push(`URL: ${project.url}`);
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for SKILLS section
   * Format: Skill name, category, proficiency level, and years of experience
   */
  private constructSkillText(data: unknown): string {
    const skill = data as Record<string, unknown>;
    const parts: string[] = [];

    // Skill name
    if (typeof skill.name === 'string') {
      parts.push(`Skill: ${skill.name}`);
    }

    // Category
    if (typeof skill.category === 'string') {
      parts.push(`Category: ${skill.category}`);
    }

    // Proficiency level
    if (typeof skill.proficiency === 'string') {
      parts.push(`Proficiency: ${skill.proficiency}`);
    }

    // Years of experience
    if (typeof skill.yearsOfExperience === 'number') {
      parts.push(`Experience: ${skill.yearsOfExperience} years`);
    } else if (typeof skill.yearsOfExperience === 'string') {
      parts.push(`Experience: ${skill.yearsOfExperience} years`);
    }

    // Description
    if (skill.description && typeof skill.description === 'string') {
      parts.push(`Description: ${skill.description}`);
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for CERTIFICATIONS section
   * Format: Certification name, issuer, date, and description
   */
  private constructCertificationText(data: unknown): string {
    const cert = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line
    const name = typeof cert.name === 'string' ? cert.name : '';
    const issuer = typeof cert.issuer === 'string' ? cert.issuer : '';

    if (name && issuer) {
      parts.push(`Certification: ${name} from ${issuer}`);
    } else if (name) {
      parts.push(`Certification: ${name}`);
    }

    // Issuer
    if (issuer && !parts[0]?.includes(issuer)) {
      parts.push(`Issuer: ${issuer}`);
    }

    // Date issued
    if (typeof cert.dateIssued === 'string') {
      parts.push(`Date Issued: ${cert.dateIssued}`);
    }

    // Expiration date
    if (typeof cert.expirationDate === 'string') {
      parts.push(`Expires: ${cert.expirationDate}`);
    }

    // Credential ID
    if (typeof cert.credentialId === 'string') {
      parts.push(`Credential ID: ${cert.credentialId}`);
    }

    // Description
    if (cert.description && typeof cert.description === 'string') {
      parts.push(`Description: ${cert.description}`);
    }

    // URL
    if (cert.url && typeof cert.url === 'string') {
      parts.push(`URL: ${cert.url}`);
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for AWARDS section
   * Format: Award name, issuer, date, and description
   */
  private constructAwardText(data: unknown): string {
    const award = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line
    const name = typeof award.name === 'string' ? award.name : '';
    const issuer = typeof award.issuer === 'string' ? award.issuer : '';

    if (name && issuer) {
      parts.push(`Award: ${name} from ${issuer}`);
    } else if (name) {
      parts.push(`Award: ${name}`);
    }

    // Issuer
    if (issuer && !parts[0]?.includes(issuer)) {
      parts.push(`Issuer: ${issuer}`);
    }

    // Date
    if (typeof award.date === 'string') {
      parts.push(`Date: ${award.date}`);
    }

    // Description
    if (award.description && typeof award.description === 'string') {
      parts.push(`Description: ${award.description}`);
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for PUBLICATIONS section
   * Format: Title, publisher, date, and description
   */
  private constructPublicationText(data: unknown): string {
    const pub = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line
    const title = typeof pub.title === 'string' ? pub.title : '';
    const publisher = typeof pub.publisher === 'string' ? pub.publisher : '';

    if (title && publisher) {
      parts.push(`Publication: ${title} - ${publisher}`);
    } else if (title) {
      parts.push(`Publication: ${title}`);
    }

    // Publisher
    if (publisher && !parts[0]?.includes(publisher)) {
      parts.push(`Publisher: ${publisher}`);
    }

    // Authors
    if (Array.isArray(pub.authors) && pub.authors.length > 0) {
      const authors = pub.authors
        .filter((a) => typeof a === 'string')
        .join(', ');
      if (authors) {
        parts.push(`Authors: ${authors}`);
      }
    }

    // Date
    if (typeof pub.date === 'string') {
      parts.push(`Date: ${pub.date}`);
    }

    // Description
    if (pub.description && typeof pub.description === 'string') {
      parts.push(`Description: ${pub.description}`);
    }

    // URL
    if (pub.url && typeof pub.url === 'string') {
      parts.push(`URL: ${pub.url}`);
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for VOLUNTEER_EXPERIENCE section
   * Format: Organization, role, duration, and description
   */
  private constructVolunteerText(data: unknown): string {
    const volunteer = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line
    const role = typeof volunteer.role === 'string' ? volunteer.role : '';
    const organization =
      typeof volunteer.organization === 'string' ? volunteer.organization : '';

    if (role && organization) {
      parts.push(`Volunteer: ${role} at ${organization}`);
    } else if (organization) {
      parts.push(`Volunteer at ${organization}`);
    } else if (role) {
      parts.push(`Volunteer: ${role}`);
    }

    // Organization
    if (organization && !parts[0]?.includes(organization)) {
      parts.push(`Organization: ${organization}`);
    }

    // Role
    if (role && !parts[0]?.includes(role)) {
      parts.push(`Role: ${role}`);
    }

    // Duration
    const startDate =
      typeof volunteer.startDate === 'string' ? volunteer.startDate : '';
    const endDate =
      typeof volunteer.endDate === 'string' ? volunteer.endDate : 'Present';
    if (startDate) {
      parts.push(`Duration: ${startDate} - ${endDate}`);
    }

    // Description
    if (volunteer.description && typeof volunteer.description === 'string') {
      parts.push(`Description: ${volunteer.description}`);
    }

    // Highlights
    if (
      Array.isArray(volunteer.highlights) &&
      volunteer.highlights.length > 0
    ) {
      parts.push('Highlights:');
      volunteer.highlights.forEach((highlight) => {
        if (typeof highlight === 'string') {
          parts.push(`- ${highlight}`);
        }
      });
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for single-item sections (ABOUT_ME, SKILLS_SUMMARY)
   * Format: Section type and full text content
   */
  private constructSingleItemText(
    data: unknown,
    sectionType: SectionType,
  ): string {
    const item = data as Record<string, unknown>;
    const parts: string[] = [];

    // Section header
    const sectionName =
      sectionType === SectionType.ABOUT_ME ? 'About Me' : 'Skills Summary';
    parts.push(`${sectionName}:`);

    // Text content (common field names)
    const textFields = ['text', 'content', 'summary', 'description'];
    for (const field of textFields) {
      if (item[field] && typeof item[field] === 'string') {
        parts.push(String(item[field]));
        break;
      }
    }

    // If no text field found, stringify the entire object
    if (parts.length === 1) {
      parts.push(JSON.stringify(item));
    }

    return parts.join('\n');
  }
}
