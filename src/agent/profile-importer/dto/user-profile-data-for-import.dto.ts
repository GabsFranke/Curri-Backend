// All fields are optional because a PDF might not contain all information.
// Using classes for potential future use with decorators (e.g., class-validator).

export class AboutMeDataDto {
  description?: string;
  highlights?: string[];
}

export class ExperienceItemDto {
  job_title?: string;
  company_name?: string;
  location?: string;
  startDate?: string;
  endDate?: string;
  description?: string;
  highlights?: string[];
}

export class EducationItemDto {
  institution_name?: string;
  degree_name?: string;
  fieldOfStudy?: string;
  startDate?: string;
  endDate?: string;
  grade?: string;
  description?: string;
  highlights?: string[];
}

export class SkillItemDto {
  skillName?: string;
  category?: string;
  proficiency?: string;
}

export class SkillsSummaryDataDto {
  description?: string;
  highlights?: string[];
}

export class CertificationItemDto {
  name?: string;
  issuingOrganization?: string;
  issueDate?: string;
  expirationDate?: string;
  credentialId?: string;
  credentialUrl?: string;
}

export class ProjectItemDto {
  projectName?: string;
  role?: string;
  projectUrl?: string;
  description?: string;
  highlights?: string[];
}

export class PublicationItemDto {
  title?: string;
  publisher?: string;
  publicationDate?: string;
  url?: string;
  description?: string;
  highlights?: string[];
}

export class AwardItemDto {
  title?: string;
  awarder?: string;
  date?: string;
  description?: string;
  highlights?: string[];
}

export class VolunteerExperienceItemDto {
  organization?: string;
  role?: string;
  cause?: string;
  startDate?: string;
  endDate?: string;
  description?: string;
  highlights?: string[];
}

// This is the main structure the ProfileImportAgent should aim to produce.
export class UserProfileDataForImportDto {
  aboutMe?: AboutMeDataDto | null;
  experience?: ExperienceItemDto[] | null;
  education?: EducationItemDto[] | null;
  skills?: SkillItemDto[] | null;
  skillsSummary?: SkillsSummaryDataDto | null;
  certifications?: CertificationItemDto[] | null;
  projects?: ProjectItemDto[] | null;
  publications?: PublicationItemDto[] | null;
  awards?: AwardItemDto[] | null;
  volunteerExperience?: VolunteerExperienceItemDto[] | null;
}
