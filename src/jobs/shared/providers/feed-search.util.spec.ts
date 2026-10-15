import { matchWordSet, matchesSearch, searchWords } from './feed-search.util';

describe('searchWords', () => {
  it('drops accents, lowercases and splits on anything but letters, digits, + and #', () => {
    expect(searchWords('Sr. C# / Node.js Développeur (C++)')).toEqual([
      'sr',
      'c#',
      'node',
      'js',
      'developpeur',
      'c++',
    ]);
  });

  it('gives no words for blank or punctuation-only text', () => {
    expect(searchWords('')).toEqual([]);
    expect(searchWords(' - / . ')).toEqual([]);
  });
});

describe('matchesSearch', () => {
  it.each([
    'Senior Front-End Developer',
    'Frontend Developers',
    'Front End Developer',
  ])('matches "frontend developer" with %p', (title) => {
    expect(matchesSearch('frontend developer', title)).toBe(true);
  });

  it('needs every word of the search', () => {
    expect(matchesSearch('frontend developer', 'Backend Developer')).toBe(
      false,
    );
    expect(matchesSearch('frontend developer', 'Frontend Engineer')).toBe(
      false,
    );
  });

  it('matches words in any order', () => {
    expect(matchesSearch('developer frontend', 'Frontend Developer')).toBe(
      true,
    );
  });

  it('matches a word of a tag', () => {
    expect(
      matchesSearch('react', 'Senior Engineer', ['React', 'TypeScript']),
    ).toBe(true);
    expect(
      matchesSearch('react engineer', 'Senior Engineer', ['TypeScript']),
    ).toBe(false);
  });

  it('joins two adjacent words of one tag, never across tags', () => {
    expect(matchesSearch('frontend', 'Engineer', ['front-end'])).toBe(true);
    expect(matchesSearch('frontend', 'Engineer', ['front', 'end'])).toBe(false);
  });

  it('matches "full stack" in a title for "fullstack"', () => {
    expect(matchesSearch('fullstack', 'Full Stack Engineer')).toBe(true);
  });

  it.each(['Frontend Developer', 'Front-End Developer'])(
    'matches the split query "front end developer" with %p',
    (title) => {
      expect(matchesSearch('front end developer', title)).toBe(true);
    },
  );

  it('matches the split query "full stack" with one title word', () => {
    expect(matchesSearch('full stack', 'Fullstack Engineer')).toBe(true);
  });

  it('matches two query words joined into one tag word', () => {
    expect(matchesSearch('front end', 'Engineer', ['frontend'])).toBe(true);
  });

  it('still needs every split query word', () => {
    expect(matchesSearch('front end', 'Backend Engineer')).toBe(false);
    expect(matchesSearch('end developer', 'Frontend Developer')).toBe(false);
    expect(matchesSearch('front end developer', 'Frontend Engineer')).toBe(
      false,
    );
  });

  it('matches Spanish titles with abbreviations and accents', () => {
    expect(matchesSearch('desarrollador', 'Desarrollador Sr.')).toBe(true);
    expect(matchesSearch('ingeniería de datos', 'Ingeniero de Datos')).toBe(
      false,
    );
    expect(matchesSearch('ingenieria', 'Ingeniería de Software')).toBe(true);
  });

  it('keeps + and # in words', () => {
    expect(matchesSearch('c++', 'C++ Engineer')).toBe(true);
    expect(matchesSearch('c++', 'C Engineer')).toBe(false);
    expect(matchesSearch('c#', '.NET / C# Developer')).toBe(true);
  });

  it('drops a final s only from words longer than 3 letters', () => {
    expect(matchesSearch('apis', 'API Engineer')).toBe(true);
    expect(matchesSearch('aws', 'AW Engineer')).toBe(false);
  });

  it.each(['', '   ', ' - / '])(
    'matches nothing for the blank query %p',
    (query) => {
      expect(matchesSearch(query, 'Frontend Developer', ['react'])).toBe(false);
    },
  );
});

describe('matchWordSet', () => {
  it('holds each word and each adjacent pair joined, without a final s', () => {
    expect([...matchWordSet('Senior Front-End Developers (C++)')]).toEqual([
      'senior',
      'front',
      'seniorfront',
      'end',
      'frontend',
      'developer',
      'enddeveloper',
      'c++',
      'developersc++',
    ]);
  });

  it('joins words within a tag, never across texts', () => {
    expect([...matchWordSet('Engineer', ['full stack', 'React'])]).toEqual([
      'engineer',
      'full',
      'stack',
      'fullstack',
      'react',
    ]);
  });

  it('is empty for a title without Latin words', () => {
    expect(matchWordSet('エンジニア').size).toBe(0);
  });
});
