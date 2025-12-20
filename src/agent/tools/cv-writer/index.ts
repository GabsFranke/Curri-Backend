import { createAboutMeToolkit } from './about-me/about-me.toolkit';
import { createAwardsToolkit } from './awards/awards.toolkit';
import { createCertificationsToolkit } from './certifications/certifications.toolkit';
import { createEducationToolkit } from './education/education.toolkit';
import { createExperienceToolkit } from './experience/experience.toolkit';
import { createFoundationalToolkit } from './foundational/foundational.toolkit';
import { createLanguagesToolkit } from './languages/languages.toolkit';
import { createMiscToolkit } from './misc/misc.toolkit';
import { createProjectsToolkit } from './projects/projects.toolkit';
import { createPublicationsToolkit } from './publications/publications.toolkit';
import { createSkillsToolkit } from './skills/skills.toolkit';
import { createSummaryToolkit } from './summary/summary.toolkit';
import { createVolunteerToolkit } from './volunteer/volunteer.toolkit';
import { CvService } from 'src/cv/cv.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { TemplatesService } from 'src/cv/templates.service';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';
import { ThumbnailDebounceService } from 'src/cv/thumbnail-debounce.service';

/**
 * A factory function to create all toolkits for the CV Writer Agent.
 * This provides a structured and maintainable way to assemble the agent's capabilities.
 * @param cvService - The service for interacting with CV data.
 * @param profileVersionService - The service for interacting with user profile version data.
 * @param templatesService - The service for managing CV templates.
 * @param authUserId - The authenticated user's ID.
 * @param chat_session_id - The chat session ID.
 * @param cvOperationQueue - The queue service for serializing CV operations.
 * @param thumbnailDebounceService - The service for debouncing thumbnail generation.
 * @returns An object containing all the categorized toolkits.
 */
export const createCvWriterToolkits = (
  cvService: CvService,
  profileVersionService: ProfileVersionService,
  templatesService: TemplatesService,
  authUserId: string,
  chat_session_id: string,
  cvOperationQueue: CvOperationQueueService,
  thumbnailDebounceService: ThumbnailDebounceService,
) => {
  return {
    aboutMe: createAboutMeToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    awards: createAwardsToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    certifications: createCertificationsToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    education: createEducationToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    experience: createExperienceToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    foundational: createFoundationalToolkit(
      cvService,
      profileVersionService,
      templatesService,
      authUserId,
      chat_session_id,
    ),
    languages: createLanguagesToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    misc: createMiscToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    projects: createProjectsToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    publications: createPublicationsToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    skills: createSkillsToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    summary: createSummaryToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    volunteer: createVolunteerToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
  };
};
