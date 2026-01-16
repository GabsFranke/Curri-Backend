import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { createExperienceToolkit } from './experience.toolkit';
import { createEducationToolkit } from './education.toolkit';
import { createSkillsToolkit } from './skills.toolkit';
import { createSkillsSummaryToolkit } from './skills-summary.toolkit';
import { createCertificationsToolkit } from './certifications.toolkit';
import { createProjectsToolkit } from './projects.toolkit';
import { createPublicationsToolkit } from './publications.toolkit';
import { createAwardsToolkit } from './awards.toolkit';
import { createVolunteerToolkit } from './volunteer.toolkit';
import { createAboutMeToolkit } from './about-me.toolkit';

/**
 * Complete profile toolkit containing all profile state management tools
 */
export function createCompleteProfileToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [
    ...createAboutMeToolkit(profileVersionService, auth0UserId),
    ...createExperienceToolkit(profileVersionService, auth0UserId),
    ...createEducationToolkit(profileVersionService, auth0UserId),
    ...createSkillsToolkit(profileVersionService, auth0UserId),
    ...createSkillsSummaryToolkit(profileVersionService, auth0UserId),
    ...createCertificationsToolkit(profileVersionService, auth0UserId),
    ...createProjectsToolkit(profileVersionService, auth0UserId),
    ...createPublicationsToolkit(profileVersionService, auth0UserId),
    ...createAwardsToolkit(profileVersionService, auth0UserId),
    ...createVolunteerToolkit(profileVersionService, auth0UserId),
  ];
}

/**
 * Create toolkit for multi-item sections only (excludes about me)
 */
export function createMultiItemProfileToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [
    ...createExperienceToolkit(profileVersionService, auth0UserId),
    ...createEducationToolkit(profileVersionService, auth0UserId),
    ...createSkillsToolkit(profileVersionService, auth0UserId),
    ...createCertificationsToolkit(profileVersionService, auth0UserId),
    ...createProjectsToolkit(profileVersionService, auth0UserId),
    ...createPublicationsToolkit(profileVersionService, auth0UserId),
    ...createAwardsToolkit(profileVersionService, auth0UserId),
    ...createVolunteerToolkit(profileVersionService, auth0UserId),
  ];
}

/**
 * Create toolkit for add operations only
 */
export function createAddProfileToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  const allTools = createCompleteProfileToolkit(
    profileVersionService,
    auth0UserId,
  );
  return allTools.filter((tool) => tool.name.includes('AddNew'));
}

/**
 * Create toolkit for update operations only
 */
export function createUpdateProfileToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  const allTools = createCompleteProfileToolkit(
    profileVersionService,
    auth0UserId,
  );
  return allTools.filter(
    (tool) =>
      tool.name.toLowerCase().includes('update') ||
      tool.name.includes('upsert'),
  );
}
