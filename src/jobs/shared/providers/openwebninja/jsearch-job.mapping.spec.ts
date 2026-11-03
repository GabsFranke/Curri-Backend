import { readFileSync } from 'fs';
import { join } from 'path';
import { MAX_LISTING_DESCRIPTION_LENGTH } from '../../postings/listing-normalizers';
import {
  JSearchJob,
  jsearchListing,
  jsearchPostedDate,
  plainText,
} from './jsearch-job.mapping';

/** The jobs of a saved real response (2026-10-20), descriptions cut short. */
function jobsOf(name: string): JSearchJob[] {
  return (
    JSON.parse(
      readFileSync(join(__dirname, '..', 'fixtures', `${name}.json`), 'utf8'),
    ) as { data: JSearchJob[] }
  ).data;
}

/** "desarrollador" on Indeed Argentina. */
const INDEED_AR = jobsOf('openwebninja-indeed-ar');
/** "react developer" on LinkedIn, Location Argentina. */
const LINKEDIN_AR = jobsOf('openwebninja-linkedin-ar');
/** "react developer jobs in argentina" on Bing. */
const BING_AR = jobsOf('openwebninja-bing-ar');
/** "react developer remote" on Google Jobs, US. */
const GOOGLE_US = jobsOf('openwebninja-google-us');
/** "react developer" on Monster, US. */
const MONSTER_US = jobsOf('openwebninja-monster-us');

describe('jsearchListing', () => {
  it('maps an Indeed job with its employer link, place and country', () => {
    const listing = jsearchListing(INDEED_AR[0], 'indeed');

    expect(listing).toEqual({
      id: 'aW5kZWVkOmUyN2FmMjE0MDM4ZjY3OGY',
      title: 'Desarrollador/a Fullstack SSr - C# / React',
      company: 'ASAP Consulting',
      description: expect.stringContaining(
        'Estamos buscando un/a Desarrollador/a Fullstack Semi Senior',
      ),
      url: 'https://asapconsulting-busquedas.na.teamtailor.com/jobs/722089-desarrollador-a-fullstack-ssr-c-react',
      location: 'Buenos Aires, Buenos Aires',
      isRemote: false,
      country: 'AR',
      employmentType: undefined,
      postedDate: new Date('2026-10-19T17:32:55.000Z'),
      seniority: undefined,
      source: 'indeed',
    });
  });

  it('reads the employment type from job_employment_types', () => {
    expect(jsearchListing(INDEED_AR[1], 'indeed')?.employmentType).toBe(
      'FULLTIME',
    );
    expect(jsearchListing(INDEED_AR[2], 'indeed')?.employmentType).toBe(
      'CONTRACTOR',
    );
    expect(
      jsearchListing(
        { ...INDEED_AR[0], job_employment_type: 'Part-time' },
        'indeed',
      )?.employmentType,
    ).toBe('PARTTIME');
    expect(jsearchListing(LINKEDIN_AR[0], 'linkedin')?.employmentType).toBe(
      undefined,
    );
  });

  it('annualizes a monthly salary and takes the on-site country currency when none is given', () => {
    const listing = jsearchListing(INDEED_AR[2], 'indeed');

    expect(listing).toMatchObject({
      salaryMin: 12_000_000,
      salaryPeriod: 'month',
      salaryCurrency: 'ARS',
    });
    expect(listing?.salaryMax).toBeUndefined();
  });

  it('keeps a given salary currency, annualizing hourly pay', () => {
    expect(jsearchListing(MONSTER_US[0], 'monster')).toMatchObject({
      salaryMin: 124_800,
      salaryMax: 156_000,
      salaryPeriod: 'hour',
      salaryCurrency: 'USD',
    });
  });

  it('gives a remote job without a currency none, and keeps no salary of unknown period', () => {
    expect(jsearchListing(GOOGLE_US[1], 'googlejobs')).toMatchObject({
      isRemote: true,
      salaryMin: 120_000,
      salaryMax: 150_000,
      salaryPeriod: 'year',
    });
    expect(jsearchListing(GOOGLE_US[1], 'googlejobs')).not.toHaveProperty(
      'salaryCurrency',
    );
    expect(
      jsearchListing(
        { ...MONSTER_US[0], job_salary_period: 'FORTNIGHT' },
        'monster',
      ),
    ).not.toHaveProperty('salaryMin');
  });

  it('restricts a remote job to its own job_country, whatever the search country', () => {
    const listing = jsearchListing(LINKEDIN_AR[2], 'linkedin', 'CL');

    expect(listing).toMatchObject({
      isRemote: true,
      remoteScope: 'restricted',
      locationRestrictions: ['AR'],
      location: 'Mendoza, Mendoza, Argentina',
    });
    expect(listing).not.toHaveProperty('country');
  });

  it('restricts a remote job with no job_country to the search country', () => {
    const listing = jsearchListing(
      { ...LINKEDIN_AR[2], job_country: null },
      'linkedin',
      'CL',
    );

    expect(listing).toMatchObject({
      isRemote: true,
      remoteScope: 'restricted',
      locationRestrictions: ['CL'],
    });
    expect(listing).not.toHaveProperty('country');
  });

  it('leaves the reach of a remote job unknown with no job_country and no search country', () => {
    const job = { ...LINKEDIN_AR[2], job_country: null };

    for (const searchCountry of [undefined, 'not a code']) {
      const listing = jsearchListing(job, 'linkedin', searchCountry);

      expect(listing).toMatchObject({ isRemote: true, remoteScope: 'unknown' });
      expect(listing).not.toHaveProperty('locationRestrictions');
    }
  });

  it('ignores the search country for an on-site job', () => {
    const listing = jsearchListing(INDEED_AR[0], 'indeed', 'CL');

    expect(listing?.country).toBe('AR');
    expect(listing).not.toHaveProperty('remoteScope');
    expect(listing).not.toHaveProperty('locationRestrictions');
  });

  it('leaves isRemote unset when the API does not know (LinkedIn null)', () => {
    const listing = jsearchListing(LINKEDIN_AR[0], 'linkedin');

    expect(listing).not.toHaveProperty('isRemote');
    expect(listing).not.toHaveProperty('remoteScope');
    expect(listing?.country).toBe('AR');
  });

  it('reads an Indeed hybrid job as on-site, saying so in the location', () => {
    const listing = jsearchListing(
      { ...INDEED_AR[0], job_is_remote: true, job_indeed_is_hybrid: true },
      'indeed',
    );

    expect(listing).toMatchObject({
      isRemote: false,
      country: 'AR',
      location: 'Hybrid: Buenos Aires, Buenos Aires',
    });
  });

  it('builds the location from city, region and country without job_location', () => {
    expect(
      jsearchListing({ ...MONSTER_US[1], job_location: null }, 'monster')
        ?.location,
    ).toBe('Charlotte, North Carolina, United States');
    expect(
      jsearchListing(
        {
          ...MONSTER_US[1],
          job_location: '',
          job_state: 'charlotte',
          job_country: 'us',
        },
        'monster',
      )?.location,
    ).toBe('Charlotte, United States');
  });

  it('drops the site Google Jobs appends to a location', () => {
    expect(
      jsearchListing(
        {
          ...MONSTER_US[1],
          job_location: 'Darmstadt     •  über Stepstone',
        },
        'googlejobs',
      )?.location,
    ).toBe('Darmstadt');
  });

  it('says Remote for a remote job with no place', () => {
    expect(
      jsearchListing(
        { ...GOOGLE_US[0], job_location: null, job_city: null },
        'googlejobs',
      )?.location,
    ).toBe('Remote');
  });

  it('reads LinkedIn levels it can place, and leaves the broad ones to the title', () => {
    const level = (job_seniority_level: string) =>
      jsearchListing({ ...LINKEDIN_AR[0], job_seniority_level }, 'linkedin')
        ?.seniority;

    expect(level('Internship')).toBe('intern');
    expect(level('Entry level')).toBe('entry');
    expect(level('Director')).toBe('director');
    expect(level('Executive')).toBe('director');
    expect(level('Associate')).toBeUndefined();
    expect(level('Mid-Senior level')).toBeUndefined();
    expect(level('Not Applicable')).toBeUndefined();
  });

  it('keeps Bing expiry dates and its links (tracking parameters stay for the dedup to ignore)', () => {
    const listing = jsearchListing(BING_AR[1], 'bing');

    expect(listing).toMatchObject({
      expiresAt: new Date('2026-11-17T05:21:31.000Z'),
      url: 'https://ar.jooble.org/jdp/-5043088609786148457?trk=bingjobs',
      company: 'Chevron',
    });
  });

  it('drops utm_* parameters from the apply link', () => {
    expect(
      jsearchListing(
        {
          ...GOOGLE_US[0],
          job_apply_link:
            'https://careers.example.com/job/1?utm_campaign=google_jobs_apply&utm_source=google_jobs_apply&id=7',
        },
        'googlejobs',
      )?.url,
    ).toBe('https://careers.example.com/job/1?id=7');
  });

  it('fills an empty description and caps a long one', () => {
    expect(jsearchListing(LINKEDIN_AR[1], 'linkedin')?.description).toBe(
      'No description available.',
    );
    const long = jsearchListing(
      { ...INDEED_AR[0], job_description: 'x'.repeat(20_000) },
      'indeed',
    );
    expect(long?.description).toHaveLength(MAX_LISTING_DESCRIPTION_LENGTH);
  });

  it('names the company "Unknown Company" without one', () => {
    expect(
      jsearchListing({ ...INDEED_AR[0], employer_name: ' ' }, 'indeed')
        ?.company,
    ).toBe('Unknown Company');
  });

  it('skips a job without an id, a title or an http(s) apply link', () => {
    for (const overrides of [
      { job_id: '' },
      { job_id: 42 },
      { job_title: '  ' },
      { job_apply_link: null },
      { job_apply_link: 'javascript:alert(1)' },
    ]) {
      expect(jsearchListing({ ...INDEED_AR[0], ...overrides }, 'indeed')).toBe(
        null,
      );
    }
  });
});

describe('jsearchPostedDate', () => {
  it('reads the UTC date time, else the Unix timestamp, else nothing', () => {
    expect(
      jsearchPostedDate({
        job_posted_at_datetime_utc: '2026-10-19T17:32:55.000Z',
        job_posted_at_timestamp: 1,
      }),
    ).toEqual(new Date('2026-10-19T17:32:55.000Z'));
    expect(
      jsearchPostedDate({
        job_posted_at_datetime_utc: null,
        job_posted_at_timestamp: 1792431175,
      }),
    ).toEqual(new Date(1792431175 * 1000));
    expect(
      jsearchPostedDate({
        job_posted_at_datetime_utc: 'yesterday',
        job_posted_at_timestamp: null,
      }),
    ).toBeUndefined();
  });

  it('leaves a listing without a posting time undated', () => {
    const listing = jsearchListing(
      {
        ...INDEED_AR[0],
        job_posted_at_datetime_utc: null,
        job_posted_at_timestamp: null,
      },
      'indeed',
    );

    expect(Number.isNaN(listing?.postedDate.getTime())).toBe(true);
  });
});

describe('plainText', () => {
  it('normalizes line ends, trailing spaces and blank lines', () => {
    expect(plainText('About Us:\n\r\nFounded  \r\n\n\n\nwe hire\r ')).toBe(
      'About Us:\n\nFounded\n\nwe hire',
    );
    expect(plainText(null)).toBe('');
  });
});
