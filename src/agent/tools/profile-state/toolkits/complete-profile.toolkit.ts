import { createExperienceToolkit } from './experience.toolkit';
import { createEducationToolkit } from './education.toolkit';
import { createSkillsToolkit } from './skills.toolkit';
import { createCertificationsToolkit } from './certifications.toolkit';
import { createProjectsToolkit } from './projects.toolkit';
import { createPublicationsToolkit } from './publications.toolkit';
import { createAwardsToolkit } from './awards.toolkit';
import { createVolunteerToolkit } from './volunteer.toolkit';
import { createAboutMeToolkit } from './about-me.toolkit';

/**
 * Complete profile toolkit containing all profile state management tools
 */
export function createCompleteProfileToolkit() {
  return [
    ...createAboutMeToolkit(),
    ...createExperienceToolkit(),
    ...createEducationToolkit(),
    ...createSkillsToolkit(),
    ...createCertificationsToolkit(),
    ...createProjectsToolkit(),
    ...createPublicationsToolkit(),
    ...createAwardsToolkit(),
    ...createVolunteerToolkit(),
  ];
}

/**
 * Create toolkit for multi-item sections only (excludes about me)
 */
export function createMultiItemProfileToolkit() {
  return [
    ...createExperienceToolkit(),
    ...createEducationToolkit(),
    ...createSkillsToolkit(),
    ...createCertificationsToolkit(),
    ...createProjectsToolkit(),
    ...createPublicationsToolkit(),
    ...createAwardsToolkit(),
    ...createVolunteerToolkit(),
  ];
}

/**
 * Create toolkit for add operations only
 */
export function createAddProfileToolkit() {
  const allTools = createCompleteProfileToolkit();
  return allTools.filter((tool) => tool.name.includes('AddNew'));
}

/**
 * Create toolkit for update operations only
 */
export function createUpdateProfileToolkit() {
  const allTools = createCompleteProfileToolkit();
  return allTools.filter(
    (tool) =>
      tool.name.toLowerCase().includes('update') ||
      tool.name.includes('upsert'),
  );
}
