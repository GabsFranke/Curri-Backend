import {
  boardDisplayName,
  boardRefFromUrl,
  boardSlugKey,
  isBoardSlug,
  RESERVED_BOARD_PATHS,
} from './board-url.util';

describe('boardRefFromUrl', () => {
  it.each([
    [
      'https://job-boards.greenhouse.io/gitlab/jobs/8123',
      { site: 'greenhouse', slug: 'gitlab' },
    ],
    [
      'https://boards.greenhouse.io/canonical/jobs/42?gh_src=x',
      { site: 'greenhouse', slug: 'canonical' },
    ],
    [
      'https://jobs.lever.co/spotify/0b1c-uuid/apply',
      { site: 'lever', slug: 'spotify' },
    ],
    ['https://jobs.ashbyhq.com/linear/abc', { site: 'ashby', slug: 'linear' }],
    [
      'https://jobs.smartrecruiters.com/ServiceNow/744000155611429',
      { site: 'smartrecruiters', slug: 'ServiceNow' },
    ],
    ['http://jobs.ashbyhq.com/posthog', { site: 'ashby', slug: 'posthog' }],
    [
      'https://jobs.ashbyhq.com/kraken.com',
      { site: 'ashby', slug: 'kraken.com' },
    ],
  ])('reads the board of %s', (url, ref) => {
    expect(boardRefFromUrl(url)).toEqual(ref);
  });

  it("writes a board of Lever's EU host eu:<slug>", () => {
    expect(boardRefFromUrl('https://jobs.eu.lever.co/Qonto/123')).toEqual({
      site: 'lever',
      slug: 'eu:Qonto',
    });
  });

  it('keeps the case of the path, and of the host matches any case', () => {
    expect(boardRefFromUrl('https://JOB-BOARDS.Greenhouse.io/GitLab')).toEqual({
      site: 'greenhouse',
      slug: 'GitLab',
    });
  });

  it('decodes an encoded slug, and keeps an Ashby slug with inner spaces', () => {
    expect(
      boardRefFromUrl('https://jobs.ashbyhq.com/Hippocratic%20AI/123'),
    ).toEqual({ site: 'ashby', slug: 'Hippocratic AI' });
    expect(boardRefFromUrl('https://jobs.ashbyhq.com/flock safety')).toEqual({
      site: 'ashby',
      slug: 'flock safety',
    });
    expect(
      boardRefFromUrl('https://job-boards.greenhouse.io/two%2Dparts'),
    ).toEqual({ site: 'greenhouse', slug: 'two-parts' });
  });

  it('refuses spaces outside Ashby, and an encoded slash or bad escape', () => {
    expect(
      boardRefFromUrl('https://job-boards.greenhouse.io/two%20words'),
    ).toBeNull();
    expect(boardRefFromUrl('https://jobs.ashbyhq.com/a%2Fb')).toBeNull();
    expect(boardRefFromUrl('https://jobs.ashbyhq.com/%E0%A4%A')).toBeNull();
    expect(boardRefFromUrl('https://jobs.ashbyhq.com/trailing%20')).toBeNull();
  });

  it.each([
    'https://example.com/gitlab',
    'https://www.greenhouse.io/gitlab',
    'https://jobs.lever.co.evil.com/spotify',
    'ftp://jobs.lever.co/spotify',
    'not a url',
    '',
    'https://jobs.lever.co/',
    'https://jobs.lever.co',
  ])('finds no board in %p', (url) => {
    expect(boardRefFromUrl(url)).toBeNull();
  });

  it.each([...RESERVED_BOARD_PATHS])(
    'drops the reserved path %p',
    (reserved) => {
      expect(
        boardRefFromUrl(`https://boards.greenhouse.io/${reserved}/x`),
      ).toBeNull();
    },
  );

  it('matches reserved paths exactly, in any case', () => {
    expect(
      boardRefFromUrl('https://boards.greenhouse.io/Embed/job_app?for=x'),
    ).toBeNull();
    expect(boardRefFromUrl('https://boards.greenhouse.io/embedded')).toEqual({
      site: 'greenhouse',
      slug: 'embedded',
    });
    expect(boardRefFromUrl('https://jobs.lever.co/apiary')).toEqual({
      site: 'lever',
      slug: 'apiary',
    });
  });

  it('keeps slugs starting with b', () => {
    expect(boardRefFromUrl('https://jobs.lever.co/boxlunch/1')).toEqual({
      site: 'lever',
      slug: 'boxlunch',
    });
    expect(boardRefFromUrl('https://boards.greenhouse.io/b2b')).toEqual({
      site: 'greenhouse',
      slug: 'b2b',
    });
  });
});

describe('isBoardSlug', () => {
  it('accepts letters, digits, dots, underscores and dashes in any case', () => {
    expect(isBoardSlug('greenhouse', 'gitlab')).toBe(true);
    expect(isBoardSlug('smartrecruiters', 'BoschGroup')).toBe(true);
    expect(isBoardSlug('ashby', 'kraken.com')).toBe(true);
    expect(isBoardSlug('greenhouse', '10x_genomics-inc')).toBe(true);
  });

  it('refuses the slugs the crawl lists held that are no boards', () => {
    expect(isBoardSlug('greenhouse', '1pyra)mid_health&care')).toBe(false);
    expect(isBoardSlug('greenhouse', 'harrison&star')).toBe(false);
    expect(isBoardSlug('greenhouse', 'ep+co')).toBe(false);
    expect(isBoardSlug('ashby', 'tldr.tech=')).toBe(false);
  });

  it('refuses an empty slug or one starting with a separator', () => {
    expect(isBoardSlug('lever', '')).toBe(false);
    expect(isBoardSlug('lever', '-dash')).toBe(false);
    expect(isBoardSlug('lever', '.dot')).toBe(false);
    expect(isBoardSlug('greenhouse', '_next')).toBe(false);
  });

  it('allows single inner spaces on Ashby only', () => {
    expect(isBoardSlug('ashby', 'hippocratic ai')).toBe(true);
    expect(isBoardSlug('ashby', 'a b c')).toBe(true);
    expect(isBoardSlug('ashby', 'two  spaces')).toBe(false);
    expect(isBoardSlug('ashby', ' leading')).toBe(false);
    expect(isBoardSlug('ashby', 'trailing ')).toBe(false);
    expect(isBoardSlug('lever', 'flock safety')).toBe(false);
    expect(isBoardSlug('greenhouse', 'flock safety')).toBe(false);
  });

  it('strips the eu: prefix of a Lever slug first, on Lever only', () => {
    expect(isBoardSlug('lever', 'eu:qonto')).toBe(true);
    expect(isBoardSlug('lever', 'eu:Qonto')).toBe(true);
    expect(isBoardSlug('lever', 'eu:')).toBe(false);
    expect(isBoardSlug('lever', 'eu:embed')).toBe(false);
    expect(isBoardSlug('greenhouse', 'eu:qonto')).toBe(false);
  });

  it('refuses reserved names in any case, and keeps names that only start with one', () => {
    expect(isBoardSlug('greenhouse', 'B')).toBe(false);
    expect(isBoardSlug('greenhouse', 'robots.txt')).toBe(false);
    expect(isBoardSlug('greenhouse', 'MEETING')).toBe(false);
    expect(isBoardSlug('greenhouse', 'bosch')).toBe(true);
    expect(isBoardSlug('greenhouse', 'meetings')).toBe(true);
    expect(isBoardSlug('greenhouse', 'v1ctory')).toBe(true);
  });
});

describe('boardSlugKey', () => {
  it('is the lowercase slug, prefix included', () => {
    expect(boardSlugKey('ServiceNow')).toBe('servicenow');
    expect(boardSlugKey('eu:Qonto')).toBe('eu:qonto');
    expect(boardSlugKey('Hippocratic AI')).toBe('hippocratic ai');
  });
});

describe('boardDisplayName', () => {
  it.each([
    ['kraken.com', 'Kraken'],
    ['grafana-labs', 'Grafana Labs'],
    ['my_company.io', 'My Company'],
    ['scale-ai', 'Scale'],
    ['acme.co', 'Acme'],
    ['flock safety', 'Flock Safety'],
    ['ServiceNow', 'ServiceNow'],
    ['eu:qonto', 'Qonto'],
    ['gitlab', 'Gitlab'],
    ['ai', 'Ai'],
    ['io', 'Io'],
    ['n8n', 'N8n'],
  ])('names %p %p', (slug, name) => {
    expect(boardDisplayName(slug)).toBe(name);
  });
});
