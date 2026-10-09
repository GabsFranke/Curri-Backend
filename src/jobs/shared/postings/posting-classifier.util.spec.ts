import type { Seniority } from '../../types/job-search.types';
import {
  classifySeniority,
  extractMinYearsExperience,
} from './posting-classifier.util';

describe('classifySeniority', () => {
  it.each<[string, Seniority]>([
    // Contract 2.2 must-hold titles.
    ['Internal Tools Engineer', 'mid'],
    ['Senior Staff Engineer', 'lead'],
    ['Senior Associate', 'senior'],
    ['Associate Director', 'director'],
    ['Lead Software Engineer - Java / AWS', 'lead'],
    ['Jr Developer - DevOps', 'entry'],
    [
      '[Hiring] Junior/Entry Level Coder/Programmer/Developer @SynergisticIT',
      'entry',
    ],
    ['Staff/ referente tecnico - AWS', 'lead'],
    ['AI Software Developer - All Levels Remote', 'mid'],
    ['Sr. DevOps Engineer (Platform Engineering) (Remote)', 'senior'],
  ])('"%s" is %s', (title, expected) => {
    expect(classifySeniority(title)).toBe(expected);
  });

  it.each<[string, Seniority]>([
    ['Software Engineering Intern', 'intern'],
    ['Summer Internship - Data', 'intern'],
    ['Co-op Student, Firmware', 'intern'],
    ['Engineering Coop (Fall)', 'intern'],
    ['Intern Director of Programs', 'intern'],
    ['Director of Engineering', 'director'],
    ['Head of Product', 'director'],
    ['VP, Engineering', 'director'],
    ['Vice President of Sales', 'director'],
    ['Chief of Staff', 'director'],
    ['CTO', 'director'],
    ['Fractional CIO', 'director'],
    ['CPO / Co-founder', 'director'],
    ['Team Lead, Payments', 'lead'],
    ['Principal Engineer', 'lead'],
    ['Solutions Architect', 'lead'],
    ['Distinguished Engineer', 'lead'],
    ['Senior Frontend Engineer', 'senior'],
    ['SR Data Engineer', 'senior'],
    ['Snr. Product Designer', 'senior'],
    ['Software Engineer III', 'senior'],
    ['Software Engineer IV (Remote)', 'senior'],
    ['Data Engineer V - Platform', 'senior'],
    ['Junior Frontend Developer', 'entry'],
    ['Jr. QA Analyst', 'entry'],
    ['Entry-Level Support Engineer', 'entry'],
    ['Entry Level Data Analyst', 'entry'],
    ['Graduate Software Engineer', 'entry'],
    ['New Grad Software Engineer 2027', 'entry'],
    ['Associate Product Manager', 'entry'],
    ['IT Trainee', 'entry'],
    ['Apprentice Electrician', 'entry'],
    ['Software Engineer I', 'entry'],
    ['Data Analyst I, Growth', 'entry'],
    ['Software Engineer II', 'mid'],
    ['Mid-Level Backend Developer', 'mid'],
    ['Intermediate Web Developer', 'mid'],
    ['Backend Engineer', 'mid'],
    ['', 'mid'],
  ])('"%s" is %s', (title, expected) => {
    expect(classifySeniority(title)).toBe(expected);
  });

  it.each([
    ['Internal Auditor', 'no "intern" inside "Internal"'],
    ['Leadership Coach', 'no "lead" inside "Leadership"'],
    ['Staffing Coordinator', 'no "staff" inside "Staffing"'],
    ['Seniority Analyst', 'no "senior" inside "Seniority"'],
    ['Directory Services Engineer', 'no "director" inside "Directory"'],
    ['DevOps Engineer', 'no "vp" inside "DevOps"'],
    ['Juniper Network Engineer', 'no "junior" inside "Juniper"'],
    ['Tier I Support Engineer', 'a numeral that is not trailing'],
    ['Engineer I could trust', 'a lower-case phrase after the numeral'],
  ])('"%s" is mid (%s)', (title) => {
    expect(classifySeniority(title)).toBe('mid');
  });

  it('is case-insensitive for keywords', () => {
    expect(classifySeniority('SENIOR ENGINEER')).toBe('senior');
    expect(classifySeniority('junior engineer')).toBe('entry');
    expect(classifySeniority('software engineer iii')).toBe('mid');
  });

  it('treats a non-string as an empty title', () => {
    expect(classifySeniority(undefined as unknown as string)).toBe('mid');
  });
});

describe('extractMinYearsExperience', () => {
  it.each<[string, number]>([
    ['5+ years of experience', 5],
    ['3-5 years experience', 3],
    ['3 - 5 years experience', 3],
    ['3–5 years of experience', 3],
    ['3 to 5 years of professional experience', 3],
    ['at least 2 years of experience', 2],
    ["minimum of 4 years' experience", 4],
    ['minimum of 4 years’ experience', 4],
    ['2+ yrs exp', 2],
    ['1 year of experience', 1],
    ['1 yr exp', 1],
    ['0-2 years of experience', 0],
    ['10+ years of hands-on software experience', 10],
    ['7 years of relevant work experience', 7],
    ['5+ YEARS OF EXPERIENCE', 5],
    ['8 years experienced engineer', 8],
    ['1.5 years of experience', 1],
    ['Experience: 3+ years', 3],
    ['experience of at least 2 years', 2],
    ['Experience (2-4 years) with Go', 2],
    ['30 years of experience', 30],
  ])('"%s" asks for %i', (text, expected) => {
    expect(extractMinYearsExperience(text)).toBe(expected);
  });

  it('takes the smallest figure of the text', () => {
    const text = [
      'Senior Engineer',
      'Requirements: 7+ years of experience with backend systems.',
      'Nice to have: 2 years experience with Kubernetes.',
    ].join('\n');

    expect(extractMinYearsExperience(text)).toBe(2);
  });

  it('ignores figures above 30', () => {
    expect(extractMinYearsExperience('35 years of experience')).toBeNull();
    expect(
      extractMinYearsExperience(
        '35 years of experience, or 4 years experience',
      ),
    ).toBe(4);
  });

  it.each([
    ['', 'empty text'],
    ['We have 5 offices worldwide.', 'no years'],
    ['Founded 25 years ago, our experience counts.', 'punctuation in between'],
    [
      '5 years in a fast growing startup environment with experience',
      'too far apart',
    ],
    [
      'Experience with React, Node and TypeScript. Contract for 2 years.',
      'too far apart, experience first',
    ],
    ['A 6 month contract with experience required', 'months, not years'],
    ['2026 years of experience', 'part of a longer number'],
    ['We value expertise over 5 years', 'not the word experience'],
  ])('returns null for %p (%s)', (text) => {
    expect(extractMinYearsExperience(text)).toBeNull();
  });

  it('treats a non-string as no text', () => {
    expect(extractMinYearsExperience(null as unknown as string)).toBeNull();
  });
});
