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

/**
 * A factory function to create all toolkits for the CV Writer Agent.
 * This provides a structured and maintainable way to assemble the agent's capabilities.
 * @param cvService - The service for interacting with CV data.
 * @param profileVersionService - The service for interacting with user profile version data.
 * @param templatesService - The service for managing CV templates.
 * @param authUserId - The authenticated user's ID.
 * @param chat_session_id - The chat session ID.
 * @param cvOperationQueue - The queue service for serializing CV operations.
 * @returns An object containing all the categorized toolkits.
 */
export const createCvWriterToolkits = (
  cvService: CvService,
  profileVersionService: ProfileVersionService,
  templatesService: TemplatesService,
  authUserId: string,
  chat_session_id: string,
  cvOperationQueue: CvOperationQueueService,
) => {
  return {
    aboutMe: createAboutMeToolkit(cvService, authUserId, cvOperationQueue),
    awards: createAwardsToolkit(cvService, authUserId, cvOperationQueue),
    certifications: createCertificationsToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
    ),
    education: createEducationToolkit(cvService, authUserId, cvOperationQueue),
    experience: createExperienceToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
    ),
    foundational: createFoundationalToolkit(
      cvService,
      profileVersionService,
      templatesService,
      authUserId,
      chat_session_id,
    ),
    languages: createLanguagesToolkit(cvService, authUserId, cvOperationQueue),
    misc: createMiscToolkit(cvService, authUserId, cvOperationQueue),
    projects: createProjectsToolkit(cvService, authUserId, cvOperationQueue),
    publications: createPublicationsToolkit(
      cvService,
      authUserId,
      cvOperationQueue,
    ),
    skills: createSkillsToolkit(cvService, authUserId, cvOperationQueue),
    summary: createSummaryToolkit(cvService, authUserId, cvOperationQueue),
    volunteer: createVolunteerToolkit(cvService, authUserId, cvOperationQueue),
  };
};
