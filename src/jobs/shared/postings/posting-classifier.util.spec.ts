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
    ['Intern Director of Programs', 'director'],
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

  it.each<[string, Seniority]>([
    ['Staff Engineer', 'lead'],
    ['Staff Software Engineer', 'lead'],
    ['Staff Data Scientist', 'lead'],
    ['Staff Product Designer', 'lead'],
    ['Staff Engineer, Payroll Accounting', 'lead'],
    ['Staff Accountant', 'mid'],
    ['Staff Nurse - ICU', 'mid'],
    ['Staff Writer', 'mid'],
    ['Staff Auditor', 'mid'],
    ['Senior Staff Accountant', 'senior'],
    ['Staff RN, Med/Surg', 'mid'],
  ])('staff: "%s" is %s', (title, expected) => {
    expect(classifySeniority(title)).toBe(expected);
  });

  it.each(['SVP, Sales', 'EVP Operations', 'CEO', 'CFO', 'COO', 'CMO', 'CISO'])(
    '"%s" is director',
    (title) => {
      expect(classifySeniority(title)).toBe('director');
    },
  );

  it.each<[string, Seniority]>([
    ['Internship Coordinator', 'mid'],
    ['Internship Program Manager', 'mid'],
    ['Intern Recruiter', 'mid'],
    ['Internship Program Director', 'director'],
    ['Intern, Program Management', 'intern'],
    ['Product Intern (Summer)', 'intern'],
  ])('"%s" is %s (a program role is not an intern)', (title, expected) => {
    expect(classifySeniority(title)).toBe(expected);
  });

  it.each<[string, Seniority]>([
    ['Desenvolvedor Sênior', 'senior'],
    ['Analista Sênior', 'senior'],
    ['Engenheiro de Software Sênior', 'senior'],
    ['Desarrolladora Sénior', 'senior'],
    ['Desenvolvedor Júnior', 'entry'],
    ['Analista Júnior', 'entry'],
    ['Desarrollador Semi Senior', 'mid'],
    ['Desarrollador Semi-Senior', 'mid'],
    ['Analista Semisenior', 'mid'],
    ['Desarrollador Semi Sr.', 'mid'],
    ['Desarrollador SSR', 'mid'],
    ['Desarrollador Ssr.', 'mid'],
    ['Analista Pleno', 'mid'],
    ['Desarrollador Sr', 'senior'],
    ['Desarrollador Jr', 'entry'],
    ['Estagiário de TI', 'intern'],
    ['Estagiária de Marketing', 'intern'],
    ['Estágio em Desenvolvimento', 'intern'],
    ['Pasante de Sistemas', 'intern'],
    ['Becario de Desarrollo', 'intern'],
    ['Practicante de Software', 'intern'],
    ['Stagiaire Développeur', 'intern'],
    ['Praktikant Softwareentwicklung', 'intern'],
    ['Werkstudentin Data Science', 'intern'],
    ['Líder Técnico', 'lead'],
    ['Tech Líder', 'lead'],
    ['Arquiteto de Software', 'lead'],
    ['Arquitecta de Soluciones', 'lead'],
    ['Diretor de Tecnologia', 'director'],
    ['Directora de Producto', 'director'],
  ])('"%s" is %s (Portuguese, Spanish, French, German)', (title, expected) => {
    expect(classifySeniority(title)).toBe(expected);
  });

  it.each([
    ['Liderança Comercial', 'no "lider" inside "Liderança"'],
    ['Semiconductor Engineer', 'no "semi" level in "Semiconductor"'],
  ])('"%s" is mid (%s)', (title) => {
    expect(classifySeniority(title)).toBe('mid');
  });

  it.each<[string, Seniority]>([
    // SSR as server-side rendering, and Ssr/Sr ranges, next to senior.
    ['Senior Frontend Engineer (React, SSR)', 'senior'],
    ['Senior Next.js Engineer - SSR', 'senior'],
    ['Desarrollador .NET Ssr/Sr', 'senior'],
    ['Analista Funcional SSr - Sr', 'senior'],
    // A range takes its higher level, as "Junior / Senior" does.
    ['Desarrollador Semi Senior / Senior', 'senior'],
    ['Desarrollador Junior / Semi Senior', 'mid'],
    ['Semi Senior Tech Lead', 'lead'],
    ['Pasante Semi Senior', 'intern'],
    // A numeral before a semi senior is still not trailing.
    ['Analista I Semi Senior', 'mid'],
    ['Developer Semi Senior III', 'senior'],
  ])('"%s" is %s (semi senior and ssr)', (title, expected) => {
    expect(classifySeniority(title)).toBe(expected);
  });

  it('reads titles with odd whitespace like single spaces', () => {
    expect(classifySeniority('  Head \n\t of   Data ')).toBe('director');
    expect(classifySeniority('Software Engineer   III  ')).toBe('senior');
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

  it.each<[string, number | null]>([
    ['Must be 18 years or older with experience in sales', null],
    ['Applicants must be 21 years of age; sales experience a plus', null],
    ['16 years old minimum, no experience needed', null],
    ['We have 25 years of experience serving clients', null],
    ["We've 20 years experience in logistics", null],
    ['We bring over 15 years of experience to every project.', null],
    ['Our team has more than 12 years of experience in fintech.', null],
    ['We require 5+ years of experience.', 5],
    ['You have 4 years of experience with Go.', 4],
    [
      'We have 25 years of experience serving clients. You have 3+ years of experience.',
      3,
    ],
    ['2+ years of relevant, hands-on experience', 2],
    ['3 years of proven, relevant experience', 3],
  ])('%p asks for %p', (text, expected) => {
    expect(extractMinYearsExperience(text)).toBe(expected);
  });

  it('reads figures across odd whitespace', () => {
    expect(
      extractMinYearsExperience(
        'Requirements:\n\n  5 \n -  7\t years \n of\n experience',
      ),
    ).toBe(5);
  });

  describe('stays linear on adversarial descriptions (12000 chars)', () => {
    /** Best of three runs, so a scheduling hiccup does not fail it. */
    function bestOfThreeMs(text: string): number {
      let best = Number.POSITIVE_INFINITY;
      for (let run = 0; run < 3; run += 1) {
        const started = process.hrtime.bigint();
        extractMinYearsExperience(text);
        const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
        best = Math.min(best, elapsed);
      }
      return best;
    }

    it.each<[string, string]>([
      ['a range then 11000 newlines', `5 - 7${'\n'.repeat(11_000)}`],
      [
        '1600-space runs around 5, - and 7',
        `${' '.repeat(1600)}5${' '.repeat(1600)}-${' '.repeat(1600)}7${' '.repeat(1600)} years`.padEnd(
          12_000,
          ' ',
        ),
      ],
      [
        'many figures each before a long whitespace run',
        Array.from({ length: 60 }, () => `3 +${' '.repeat(190)}`).join(''),
      ],
      [
        'experience then long separator runs',
        `experience${' :('.repeat(3_990)}`,
      ],
      ['digits and dashes', '1-'.repeat(6_000)],
    ])('%s', (_label, text) => {
      expect(text.length).toBeGreaterThanOrEqual(10_000);
      expect(bestOfThreeMs(text)).toBeLessThan(50);
    });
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
    ['Founded 25 years ago, our experience counts.', 'years ago'],
    ['5 years. Experience matters.', 'a sentence end in between'],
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
