// All fields are optional because a PDF might not contain all information.
// Using classes for potential future use with decorators (e.g., class-validator).

export class AboutMeDataDto {
  description?: string | null;
  highlights?: string[] | null;
}

export class ExperienceItemDto {
  job_title: string;
  company_name: string;
  location?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  description?: string | null;
  highlights?: string[] | null;
}

export class EducationItemDto {
  institution_name: string;
  degree_name?: string | null;
  field_of_study?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  description?: string | null;
  highlights?: string[] | null;
}

export class SkillItemDto {
  skill_name: string;
  category?: string | null;
  proficiency?: string | null;
}

export class SkillsSummaryDataDto {
  description?: string | null;
  highlights?: string[] | null;
}

export class CertificationItemDto {
  name: string;
  issuing_organization: string;
  issue_date?: string | null;
  expiration_date?: string | null;
  credential_id?: string | null;
  credential_url?: string | null;
}

export class ProjectItemDto {
  project_name: string;
  role?: string | null;
  project_url?: string | null;
  description?: string | null;
  highlights?: string[] | null;
}

export class PublicationItemDto {
  title: string;
  publisher?: string | null;
  publication_date?: string | null;
  url?: string | null;
  description?: string | null;
  highlights?: string[] | null;
}

export class AwardItemDto {
  title: string;
  awarder?: string | null;
  date?: string | null;
  description?: string | null;
  highlights?: string[] | null;
}

export class VolunteerExperienceItemDto {
  organization: string;
  role: string;
  cause?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  description?: string | null;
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
