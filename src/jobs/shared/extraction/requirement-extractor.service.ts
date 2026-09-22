import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { z } from 'zod';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { LoggerService } from '../../../logger/logger.service';
import { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import { JobCacheService } from '../cache/job-cache.service';
import { JobListing } from '../../types/job.types';
import {
  ExtractedRequirements,
  CachedJobRequirements,
  LlmExtractedRequirementsSchema,
  LlmExtractedRequirements,
  SeniorityLevel,
} from '../types/job-requirements.types';

const EXTRACTION_SYSTEM_PROMPT = `You are a precise job requirements extraction engine. Your task is to analyze a job description and extract structured requirements as JSON.

## Instructions
1. Extract ALL mentioned skills and qualifications — be thorough.
2. Separate into must-have (required/essential) and nice-to-have (preferred/bonus).
3. Infer the minimum years of experience from explicit mentions (e.g., "5+ years", "3-5 years").
4. Determine seniority level from the title, required experience, and responsibilities.
5. Identify the industry domain and role category when possible.
6. Rate your confidence in the extraction accuracy (0.0-1.0). Lower confidence if the description is vague, very short, or missing key details.

## Output Format
Respond ONLY with a valid JSON object matching this structure. Do NOT include any other text:
{
  "mustHaveSkills": ["skill1", "skill2"],
  "niceToHaveSkills": ["skill3"],
  "minYearsExperience": 5,
  "seniorityLevel": "senior",
  "domain": "FinTech",
  "roleCategory": "Engineering",
  "confidence": 0.85
}`;

const EXTRACTION_USER_PROMPT_TEMPLATE = `Extract the structured job requirements from the following job description:

**Job Title:** {title}
**Company:** {company}

**Description:**
{description}`;

const LOW_CONFIDENCE_THRESHOLD = 0.5;

@Injectable()
export class RequirementExtractorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly jobCacheService: JobCacheService,
    private readonly logger: LoggerService,
  ) {
    this.logger.log('RequirementExtractorService initialized');
  }

  async extractRequirements(
    job: JobListing,
  ): Promise<CachedJobRequirements> {
    const jobHash = this.hashDescription(job.description);

    this.logger.log(
      `Extracting requirements for job "${job.title}" at ${job.company} [hash: ${jobHash.substring(0, 16)}...]`,
    );

    const cached = await this.jobCacheService.getByHash(jobHash);
    if (cached) {
      this.logger.log(`Cache hit — returning cached requirements`);
      return cached;
    }

    try {
      const extracted = await this.extractWithLlm(job);
      this.logger.log(
        `LLM extraction successful — confidence: ${extracted.confidence}, ` +
          `${extracted.mustHaveSkills.length} must-have skills, ` +
          `${extracted.niceToHaveSkills.length} nice-to-have skills`,
      );

      if (extracted.confidence < LOW_CONFIDENCE_THRESHOLD) {
        this.logger.log(
          `Low confidence extraction (${extracted.confidence}) — consider review`,
        );
      }

      const result = await this.jobCacheService.set(jobHash, extracted);
      return result;
    } catch (error) {
      this.logger.error(
        `LLM extraction failed for "${job.title}": ${(error as Error).message}. Falling back to keyword extraction.`,
        (error as Error).stack,
      );

      const fallbackRequirements = this.extractWithKeywords(job);
      const result = await this.jobCacheService.set(
        jobHash,
        fallbackRequirements,
      );
      return result;
    }
  }

  private hashDescription(description: string): string {
    return createHash('sha256')
      .update(description.trim().toLowerCase())
      .digest('hex');
  }

  private async extractWithLlm(job: JobListing): Promise<ExtractedRequirements> {
    const model = this.llmProxyService.getChatModel('quality');
    const modelName =
      ((model as unknown as Record<string, unknown>).model as string) ||
      'unknown';

    const systemMessage = new SystemMessage(EXTRACTION_SYSTEM_PROMPT);
    const userMessage = new HumanMessage(
      EXTRACTION_USER_PROMPT_TEMPLATE.replace('{title}', job.title)
        .replace('{company}', job.company)
        .replace('{description}', job.description),
    );

    const response = await model.invoke([systemMessage, userMessage]);
    const responseText =
      typeof response.content === 'string'
        ? response.content
        : Array.isArray(response.content)
          ? response.content
              .map((block: Record<string, unknown>) =>
                typeof block === 'string'
                  ? block
                  : block && 'text' in block
                    ? String(block.text)
                    : '',
              )
              .join('')
          : '';

    const jsonMatch = responseText.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    const jsonText = jsonMatch ? jsonMatch[1].trim() : responseText.trim();

    let parsed: LlmExtractedRequirements;
    try {
      const rawParsed = JSON.parse(jsonText);
      parsed = LlmExtractedRequirementsSchema.parse(rawParsed);
    } catch (parseError) {
      if (parseError instanceof z.ZodError) {
        this.logger.error(
          `LLM output failed Zod validation: ${parseError.errors.map((e) => `${e.path.join('.')}: ${e.message}`).join('; ')}`,
        );
      }
      throw new Error(
        `Failed to parse LLM response: ${(parseError as Error).message}`,
      );
    }

    return {
      mustHaveSkills: parsed.mustHaveSkills,
      niceToHaveSkills: parsed.niceToHaveSkills,
      minYearsExperience: parsed.minYearsExperience ?? 0,
      seniorityLevel: parsed.seniorityLevel,
      domain: parsed.domain ?? '',
      roleCategory: parsed.roleCategory ?? '',
      confidence: parsed.confidence,
      extractedAt: new Date(),
      modelUsed: modelName,
    };
  }

  private extractWithKeywords(job: JobListing): ExtractedRequirements {
    const text = job.description.toLowerCase();
    const title = job.title.toLowerCase();

    const commonTechSkills = [
      'javascript', 'typescript', 'python', 'java', 'c#', 'c++', 'go', 'rust',
      'ruby', 'php', 'swift', 'kotlin', 'scala', 'r', 'sql', 'nosql',
      'react', 'angular', 'vue', 'svelte', 'next.js', 'nuxt', 'node.js',
      'express', 'django', 'flask', 'spring', 'rails', 'laravel', 'fastapi',
      'graphql', 'rest', 'grpc', 'docker', 'kubernetes', 'aws', 'azure',
      'gcp', 'terraform', 'ansible', 'jenkins', 'github actions', 'ci/cd',
      'git', 'linux', 'unix', 'postgresql', 'mysql', 'mongodb', 'redis',
      'elasticsearch', 'kafka', 'rabbitmq', 'nginx', 'apache',
      'machine learning', 'ai', 'data science', 'tensorflow', 'pytorch',
      'nlp', 'computer vision', 'excel', 'tableau', 'power bi',
      'figma', 'sketch', 'adobe', 'photoshop', 'illustrator',
      'agile', 'scrum', 'kanban', 'jira', 'confluence',
      'html', 'css', 'sass', 'tailwind', 'bootstrap',
    ];

    const foundSkills = commonTechSkills.filter(
      (skill) => text.includes(skill) || title.includes(skill),
    );

    const capitalizedPattern = /\b([A-Z][a-zA-Z]*(?:\.[a-zA-Z]+)*)\b/g;
    const capitalizedWords = [
      ...new Set(text.match(capitalizedPattern) || []),
    ].filter(
      (w) =>
        w.length > 2 &&
        !['The', 'And', 'For', 'Our', 'You', 'Are', 'All', 'Has', 'Can'].includes(w),
    );

    const mustHaveSkills = [
      ...new Set([...foundSkills, ...capitalizedWords]),
    ].slice(0, 20);

    const yearsMatch = text.match(
      /(\d+)[\+\s]*years?(?:\s+of)?\s+(?:of\s+)?experience/i,
    );
    let minYearsExperience = 0;
    if (yearsMatch) {
      minYearsExperience = parseInt(yearsMatch[1], 10);
    }

    const seniorityLevel = this.inferSeniorityFromTitle(title);

    return {
      mustHaveSkills,
      niceToHaveSkills: [],
      minYearsExperience,
      seniorityLevel,
      domain: '',
      roleCategory: '',
      confidence: 0,
      extractedAt: new Date(),
      modelUsed: 'keyword-fallback',
    };
  }

  private inferSeniorityFromTitle(title: string): SeniorityLevel {
    const t = title.toLowerCase();

    const executivePatterns = [
      'chief', 'cto', 'ceo', 'cfo', 'coo', 'cio', 'president',
      'vp ', 'vice president', 'head of ', 'director of',
    ];
    const leadPatterns = ['lead ', 'principal', 'staff ', 'architect', 'head '];
    const seniorPatterns = ['senior', 'sr.', 'sr ', 'iii', 'level 3', 'level iii'];
    const midPatterns = ['mid', 'level 2', 'level ii', 'ii'];
    const juniorPatterns = ['junior', 'jr.', 'jr ', 'associate', 'level 1', 'level i', 'graduate'];
    const entryPatterns = ['intern', 'trainee', 'apprentice', 'entry', 'entry-level'];

    if (executivePatterns.some((p) => t.includes(p))) return 'executive';
    if (leadPatterns.some((p) => t.includes(p))) return 'lead';
    if (seniorPatterns.some((p) => t.includes(p))) return 'senior';
    if (midPatterns.some((p) => t.includes(p))) return 'mid';
    if (juniorPatterns.some((p) => t.includes(p))) return 'junior';
    if (entryPatterns.some((p) => t.includes(p))) return 'entry';

    return 'mid';
  }
}