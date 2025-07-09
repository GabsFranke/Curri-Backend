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
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { TemplatesService } from 'src/cv/templates.service';

/**
 * A factory function to create all toolkits for the CV Writer Agent.
 * This provides a structured and maintainable way to assemble the agent's capabilities.
 * @param cvService - The service for interacting with CV data.
 * @param profileDataService - The service for interacting with user profile data.
 * @param templatesService - The service for managing CV templates.
 * @param authUserId - The authenticated user's ID.
 * @returns An object containing all the categorized toolkits.
 */
export const createCvWriterToolkits = (
  cvService: CvService,
  profileDataService: ProfileDataService,
  templatesService: TemplatesService,
  authUserId: string,
) => {
  return {
    aboutMe: createAboutMeToolkit(cvService, authUserId),
    awards: createAwardsToolkit(cvService, authUserId),
    certifications: createCertificationsToolkit(cvService, authUserId),
    education: createEducationToolkit(cvService, authUserId),
    experience: createExperienceToolkit(cvService, authUserId),
    foundational: createFoundationalToolkit(
      cvService,
      profileDataService,
      templatesService,
      authUserId,
    ),
    languages: createLanguagesToolkit(cvService, authUserId),
    misc: createMiscToolkit(cvService, authUserId),
    projects: createProjectsToolkit(cvService, authUserId),
    publications: createPublicationsToolkit(cvService, authUserId),
    skills: createSkillsToolkit(cvService, authUserId),
    summary: createSummaryToolkit(cvService, authUserId),
    volunteer: createVolunteerToolkit(cvService, authUserId),
  };
};
