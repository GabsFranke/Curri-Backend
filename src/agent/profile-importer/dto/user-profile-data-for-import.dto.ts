// All fields are optional because a PDF might not contain all information.
// Using classes for potential future use with decorators (e.g., class-validator).

export class AboutMeDataDto {
  description?: string;
  highlights?: string[] | null;
}

export class ExperienceItemDto {
  job_title?: string;
  company_name?: string;
  location?: string;
  start_date?: string;
  end_date?: string;
  description?: string;
  highlights?: string[] | null;
}

export class EducationItemDto {
  institution_name?: string;
  degree_name?: string;
  field_of_study?: string;
  start_date?: string;
  end_date?: string;
  description?: string;
  highlights?: string[] | null;
}

export class SkillItemDto {
  skill_name?: string;
  category?: string;
  proficiency?: string;
}

export class SkillsSummaryDataDto {
  description?: string;
  highlights?: string[] | null;
}

export class CertificationItemDto {
  name?: string;
  issuing_organization?: string;
  issue_date?: string;
  expiration_date?: string;
  credential_id?: string;
  credential_url?: string;
}

export class ProjectItemDto {
  project_name?: string;
  role?: string;
  project_url?: string;
  description?: string;
  highlights?: string[] | null;
}

export class PublicationItemDto {
  title?: string;
  publisher?: string;
  publication_date?: string;
  url?: string;
  description?: string;
  highlights?: string[] | null;
}

export class AwardItemDto {
  title?: string;
  awarder?: string;
  date?: string;
  description?: string;
  highlights?: string[] | null;
}

export class VolunteerExperienceItemDto {
  organization?: string;
  role?: string;
  cause?: string;
  start_date?: string;
  end_date?: string;
  description?: string;
  highlights?: string[] | null;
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
