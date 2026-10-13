import { Injectable } from '@nestjs/common';
import { ProfileItemStatus, SectionType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';
import { ProfileChunkGeneratorService } from './profile-chunk-generator.service';

/**
 * First key of the transaction-level advisory lock that serializes the chunk
 * writes of one version (the second key is `hashtext(version id)`). Locks
 * taken with two int keys never collide with locks taken with one bigint key.
 */
export const PROFILE_CHUNKS_LOCK_NAMESPACE = 41_207;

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
    private readonly chunkGenerator: ProfileChunkGeneratorService,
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
   * Writes the chunk embeddings of a version for callers that fire and forget
   * it after a profile write: a failure is logged, never thrown.
   *
   * @param versionId - The ID of the ProfileItemVersion to generate chunked embeddings for
   */
  async generateChunkedEmbeddingsAsync(versionId: string): Promise<void> {
    try {
      await this.writeChunks(versionId);
    } catch (error) {
      this.logger.error(
        `Failed to write chunked embeddings for version ${versionId}: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Replaces the chunks of a version with freshly embedded ones. Chunks the
   * item data, drops empty chunk texts, embeds the rest in batched Bedrock
   * calls, then deletes the old chunks and inserts the new ones in one
   * transaction under an advisory lock on the version, so writes of the same
   * version that overlap (a save racing the backfill, two instances) leave
   * exactly one chunk set.
   *
   * Does nothing, and calls no model, for a version that is missing or not
   * ACTIVE when it starts, or that yields no chunks.
   *
   * @param versionId - The ID of the ProfileItemVersion to write chunks for
   * @returns How many chunks were written
   * @throws When the embedding call or the database write fails
   */
  async writeChunks(versionId: string): Promise<number> {
    const version = await this.prisma.profileItemVersion.findUnique({
      where: { id: versionId },
    });

    if (!version) {
      this.logger.warn(
        `Version ${versionId} not found for chunked embedding generation`,
      );
      return 0;
    }

    if (version.status !== ProfileItemStatus.ACTIVE) {
      this.logger.debug(
        `Version ${versionId} is ${version.status}, skipping chunked embeddings`,
      );
      return 0;
    }

    const chunks = this.chunkGenerator
      .generateChunks(version.data, version.section_type)
      .filter((chunk) => chunk.text.trim().length > 0);

    if (chunks.length === 0) {
      this.logger.warn(
        `No chunks generated for version ${versionId}, section type: ${version.section_type}`,
      );
      return 0;
    }

    const embeddings = await this.llmProxy.generateEmbeddings(
      chunks.map((chunk) => chunk.text),
      'search_document',
    );

    const types = chunks.map((chunk) => chunk.type);
    const indexes = chunks.map((_chunk, index) => index);
    const texts = chunks.map((chunk) => chunk.text);
    const vectors = embeddings.map((embedding) => `[${embedding.join(',')}]`);

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT pg_advisory_xact_lock(${PROFILE_CHUNKS_LOCK_NAMESPACE}::int, hashtext(${versionId}))
      `;
      await tx.$executeRaw`
        DELETE FROM user_content.profile_item_chunks
        WHERE version_id = ${versionId}
      `;
      await tx.$executeRaw`
        INSERT INTO user_content.profile_item_chunks (
          id, version_id, canonical_id, auth0_user_id, section_type,
          chunk_type, chunk_index, chunk_text, content_embedding
        )
        SELECT
          gen_random_uuid(),
          ${versionId},
          ${version.canonical_id},
          ${version.auth0_user_id},
          ${version.section_type}::user_content."SectionType",
          c.chunk_type::user_content."ChunkType",
          c.chunk_index,
          c.chunk_text,
          c.embedding::vector
        FROM unnest(
          ${types}::text[],
          ${indexes}::int[],
          ${texts}::text[],
          ${vectors}::text[]
        ) AS c(chunk_type, chunk_index, chunk_text, embedding)
      `;
    });

    this.logger.debug(
      `Successfully generated ${chunks.length} chunked embeddings for version ${versionId}`,
    );
    return chunks.length;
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
   * Uses snake_case field names per schema definition, but also supports camelCase
   */
  private constructExperienceText(data: unknown): string {
    const exp = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line (schema: job_title, company_name, but also support camelCase)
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

    // Duration (schema: start_date, end_date, but also support camelCase)
    const startDate =
      typeof exp.start_date === 'string'
        ? exp.start_date
        : typeof exp.startDate === 'string'
          ? exp.startDate
          : '';
    const endDate =
      typeof exp.end_date === 'string'
        ? exp.end_date
        : typeof exp.endDate === 'string'
          ? exp.endDate
          : 'Present';
    if (startDate) {
      parts.push(`Duration: ${startDate} - ${endDate}`);
    }

    // Employment type (schema: employment_type)
    if (typeof exp.employment_type === 'string') {
      parts.push(`Type: ${exp.employment_type}`);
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
   * Uses snake_case field names per schema definition
   */
  private constructEducationText(data: unknown): string {
    const edu = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line (schema: degree_name, field_of_study)
    const degree = typeof edu.degree_name === 'string' ? edu.degree_name : '';
    const fieldOfStudy =
      typeof edu.field_of_study === 'string' ? edu.field_of_study : '';

    if (degree && fieldOfStudy) {
      parts.push(`Education: ${degree} in ${fieldOfStudy}`);
    } else if (degree) {
      parts.push(`Education: ${degree}`);
    }

    // Institution (schema: institution_name)
    if (typeof edu.institution_name === 'string') {
      parts.push(`Institution: ${edu.institution_name}`);
    }

    // Location
    if (typeof edu.location === 'string') {
      parts.push(`Location: ${edu.location}`);
    }

    // Field of study
    if (fieldOfStudy && !parts[0]?.includes(fieldOfStudy)) {
      parts.push(`Field: ${fieldOfStudy}`);
    }

    // Duration (schema: start_date, end_date)
    const startDate = typeof edu.start_date === 'string' ? edu.start_date : '';
    const endDate = typeof edu.end_date === 'string' ? edu.end_date : 'Present';
    if (startDate) {
      parts.push(`Duration: ${startDate} - ${endDate}`);
    }

    // Grade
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
    if (typeof edu.activities === 'string' && edu.activities.trim()) {
      parts.push(`Activities: ${edu.activities}`);
    }

    // Metadata
    if (edu.metadata && typeof edu.metadata === 'object') {
      const metadata = edu.metadata as Record<string, unknown>;

      // Extract any relevant metadata fields
      Object.entries(metadata).forEach(([key, value]) => {
        if (Array.isArray(value) && value.length > 0) {
          const items = value.filter((v) => typeof v === 'string').join(', ');
          if (items) {
            parts.push(`${key}: ${items}`);
          }
        } else if (typeof value === 'string' && value) {
          parts.push(`${key}: ${value}`);
        }
      });
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for PROJECTS section
   * Format: Project name, role, description, technologies, and highlights
   * Uses snake_case field names per schema definition
   */
  private constructProjectText(data: unknown): string {
    const project = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line (schema: project_name)
    const name =
      typeof project.project_name === 'string' ? project.project_name : '';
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

    // Organization
    if (typeof project.organization === 'string') {
      parts.push(`Organization: ${project.organization}`);
    }

    // Duration (schema: start_date, end_date)
    const startDate =
      typeof project.start_date === 'string' ? project.start_date : '';
    const endDate =
      typeof project.end_date === 'string' ? project.end_date : 'Present';
    if (startDate) {
      parts.push(`Duration: ${startDate} - ${endDate}`);
    }

    // Description
    if (project.description && typeof project.description === 'string') {
      parts.push(`Description: ${project.description}`);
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

    // URL (schema: project_url)
    if (project.project_url && typeof project.project_url === 'string') {
      parts.push(`URL: ${project.project_url}`);
    }

    // Metadata (technologies, skills, and other extracted facts)
    if (project.metadata && typeof project.metadata === 'object') {
      const metadata = project.metadata as Record<string, unknown>;

      // Technologies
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

      // Skills
      if (Array.isArray(metadata.skills) && metadata.skills.length > 0) {
        const skills = metadata.skills
          .filter((s) => typeof s === 'string')
          .join(', ');
        if (skills) {
          parts.push(`Skills: ${skills}`);
        }
      }

      // Tools
      if (Array.isArray(metadata.tools) && metadata.tools.length > 0) {
        const tools = metadata.tools
          .filter((t) => typeof t === 'string')
          .join(', ');
        if (tools) {
          parts.push(`Tools: ${tools}`);
        }
      }

      // Project type
      if (
        Array.isArray(metadata.project_type) &&
        metadata.project_type.length > 0
      ) {
        const types = metadata.project_type
          .filter((t) => typeof t === 'string')
          .join(', ');
        if (types) {
          parts.push(`Type: ${types}`);
        }
      }

      // Qualities
      if (Array.isArray(metadata.qualities) && metadata.qualities.length > 0) {
        const qualities = metadata.qualities
          .filter((q) => typeof q === 'string')
          .join(', ');
        if (qualities) {
          parts.push(`Qualities: ${qualities}`);
        }
      }
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for SKILLS section
   * Format: Skill name, category, proficiency level
   * Uses snake_case field names per schema definition
   */
  private constructSkillText(data: unknown): string {
    const skill = data as Record<string, unknown>;
    const parts: string[] = [];

    // Skill name (schema: skill_name)
    if (typeof skill.skill_name === 'string') {
      parts.push(`Skill: ${skill.skill_name}`);
    }

    // Category
    if (typeof skill.category === 'string') {
      parts.push(`Category: ${skill.category}`);
    }

    // Proficiency level
    if (typeof skill.proficiency === 'string') {
      parts.push(`Proficiency: ${skill.proficiency}`);
    }

    // Years of experience (schema: years_of_experience)
    if (
      typeof skill.years_of_experience === 'number' &&
      skill.years_of_experience > 0
    ) {
      parts.push(`Experience: ${skill.years_of_experience} years`);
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
   * Uses snake_case field names per schema definition
   */
  private constructCertificationText(data: unknown): string {
    const cert = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line (schema: name, issuing_organization)
    const name = typeof cert.name === 'string' ? cert.name : '';
    const issuer =
      typeof cert.issuing_organization === 'string'
        ? cert.issuing_organization
        : '';

    if (name && issuer) {
      parts.push(`Certification: ${name} from ${issuer}`);
    } else if (name) {
      parts.push(`Certification: ${name}`);
    }

    // Issuer
    if (issuer && !parts[0]?.includes(issuer)) {
      parts.push(`Issuer: ${issuer}`);
    }

    // Date issued (schema: issue_date)
    if (typeof cert.issue_date === 'string') {
      parts.push(`Date Issued: ${cert.issue_date}`);
    }

    // Expiration date (schema: expiration_date)
    if (typeof cert.expiration_date === 'string') {
      parts.push(`Expires: ${cert.expiration_date}`);
    }

    // Credential ID (schema: credential_id)
    if (typeof cert.credential_id === 'string') {
      parts.push(`Credential ID: ${cert.credential_id}`);
    }

    // Description
    if (cert.description && typeof cert.description === 'string') {
      parts.push(`Description: ${cert.description}`);
    }

    // URL (schema: credential_url)
    if (cert.credential_url && typeof cert.credential_url === 'string') {
      parts.push(`URL: ${cert.credential_url}`);
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for AWARDS section
   * Format: Award name, awarder, date, and description
   * Uses snake_case field names per schema definition, but also supports camelCase
   */
  private constructAwardText(data: unknown): string {
    const award = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line (schema: title, awarder) - also support 'name' field
    const title =
      typeof award.title === 'string'
        ? award.title
        : typeof award.name === 'string'
          ? award.name
          : '';
    const awarder = typeof award.awarder === 'string' ? award.awarder : '';

    if (title && awarder) {
      parts.push(`Award: ${title} from ${awarder}`);
    } else if (title) {
      parts.push(`Award: ${title}`);
    } else if (awarder) {
      parts.push(`Award from ${awarder}`);
    }

    // Awarder
    if (awarder && !parts[0]?.includes(awarder)) {
      parts.push(`Awarder: ${awarder}`);
    }

    // Date
    if (typeof award.date === 'string') {
      parts.push(`Date: ${award.date}`);
    }

    // Description
    if (award.description && typeof award.description === 'string') {
      parts.push(`Description: ${award.description}`);
    }

    // Highlights
    if (Array.isArray(award.highlights) && award.highlights.length > 0) {
      parts.push('Highlights:');
      award.highlights.forEach((highlight) => {
        if (typeof highlight === 'string') {
          parts.push(`- ${highlight}`);
        }
      });
    }

    // Metadata
    if (award.metadata && typeof award.metadata === 'object') {
      const metadata = award.metadata as Record<string, unknown>;
      Object.entries(metadata).forEach(([key, value]) => {
        if (Array.isArray(value) && value.length > 0) {
          const items = value.filter((v) => typeof v === 'string').join(', ');
          if (items) {
            parts.push(`${key}: ${items}`);
          }
        } else if (typeof value === 'string' && value) {
          parts.push(`${key}: ${value}`);
        }
      });
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for PUBLICATIONS section
   * Format: Title, publisher, date, and description
   * Uses snake_case field names per schema definition, but also supports camelCase
   */
  private constructPublicationText(data: unknown): string {
    const pub = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line (schema: title, publisher)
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

    // Date (schema: publication_date, but also support 'date')
    const date =
      typeof pub.publication_date === 'string'
        ? pub.publication_date
        : typeof pub.date === 'string'
          ? pub.date
          : '';
    if (date) {
      parts.push(`Date: ${date}`);
    }

    // Description
    if (pub.description && typeof pub.description === 'string') {
      parts.push(`Description: ${pub.description}`);
    }

    // Authors (schema: authors) - can be string or array
    if (typeof pub.authors === 'string' && pub.authors) {
      parts.push(`Authors: ${pub.authors}`);
    } else if (Array.isArray(pub.authors) && pub.authors.length > 0) {
      const authors = pub.authors
        .filter((a) => typeof a === 'string')
        .join(', ');
      if (authors) {
        parts.push(`Authors: ${authors}`);
      }
    }

    // Highlights
    if (Array.isArray(pub.highlights) && pub.highlights.length > 0) {
      parts.push('Highlights:');
      pub.highlights.forEach((highlight) => {
        if (typeof highlight === 'string') {
          parts.push(`- ${highlight}`);
        }
      });
    }

    // URL (schema: publication_url, but also support 'url')
    const url =
      pub.publication_url && typeof pub.publication_url === 'string'
        ? pub.publication_url
        : pub.url && typeof pub.url === 'string'
          ? pub.url
          : '';
    if (url) {
      parts.push(`URL: ${url}`);
    }

    // Metadata
    if (pub.metadata && typeof pub.metadata === 'object') {
      const metadata = pub.metadata as Record<string, unknown>;
      Object.entries(metadata).forEach(([key, value]) => {
        if (Array.isArray(value) && value.length > 0) {
          const items = value.filter((v) => typeof v === 'string').join(', ');
          if (items) {
            parts.push(`${key}: ${items}`);
          }
        } else if (typeof value === 'string' && value) {
          parts.push(`${key}: ${value}`);
        }
      });
    }

    return parts.filter(Boolean).join('\n');
  }

  /**
   * Construct embedding text for VOLUNTEER_EXPERIENCE section
   * Format: Organization, role, duration, and description
   * Uses snake_case field names per schema definition, but also supports camelCase
   */
  private constructVolunteerText(data: unknown): string {
    const volunteer = data as Record<string, unknown>;
    const parts: string[] = [];

    // Title line (schema: role, organization)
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

    // Cause
    if (typeof volunteer.cause === 'string') {
      parts.push(`Cause: ${volunteer.cause}`);
    }

    // Duration (schema: start_date, end_date, but also support camelCase)
    const startDate =
      typeof volunteer.start_date === 'string'
        ? volunteer.start_date
        : typeof volunteer.startDate === 'string'
          ? volunteer.startDate
          : '';
    const endDate =
      typeof volunteer.end_date === 'string'
        ? volunteer.end_date
        : typeof volunteer.endDate === 'string'
          ? volunteer.endDate
          : 'Present';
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

    // Metadata
    if (volunteer.metadata && typeof volunteer.metadata === 'object') {
      const metadata = volunteer.metadata as Record<string, unknown>;
      Object.entries(metadata).forEach(([key, value]) => {
        if (Array.isArray(value) && value.length > 0) {
          const items = value.filter((v) => typeof v === 'string').join(', ');
          if (items) {
            parts.push(`${key}: ${items}`);
          }
        } else if (typeof value === 'string' && value) {
          parts.push(`${key}: ${value}`);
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
