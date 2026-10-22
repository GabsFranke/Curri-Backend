import {
  matchWordSet,
  matchesSearch,
  queryWordAlternatives,
  searchWordSet,
  searchWords,
  sharesSearchWord,
} from './feed-search.util';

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

describe('sharesSearchWord', () => {
  const words = searchWordSet(['frontend junior']);

  it.each([
    'Junior Frontend Developer',
    'Senior Front-End Engineer',
    'Junior Accountant',
    'Fullstack Frontends Lead',
  ])('keeps %p for "frontend junior" (one word is enough)', (title) => {
    expect(sharesSearchWord(title, words)).toBe(true);
  });

  it('drops a title with none of the words', () => {
    expect(
      sharesSearchWord(
        'Remote Public Accountant for an Accounting Firm',
        words,
      ),
    ).toBe(false);
    expect(
      sharesSearchWord(
        'Sales Enablement Manager',
        searchWordSet(['jr engineer']),
      ),
    ).toBe(false);
  });

  it('takes the words of every query of the search', () => {
    const search = searchWordSet(['backend junior', 'junior developer']);
    expect(sharesSearchWord('Full-Stack Developer', search)).toBe(true);
    expect(sharesSearchWord('Media Buyer (iGaming)', search)).toBe(false);
  });

  it('matches joined words as matchesSearch does', () => {
    expect(
      sharesSearchWord(
        'Fullstack Engineer',
        searchWordSet(['full stack developer']),
      ),
    ).toBe(true);
    expect(
      sharesSearchWord('Full Stack Engineer', searchWordSet(['fullstack'])),
    ).toBe(true);
  });

  it('leaves out common words: articles, prepositions and "remote"', () => {
    expect(searchWordSet(['analista de datos', 'remote frontend'])).toEqual(
      new Set([
        'analista',
        'analistade',
        'dedato',
        'dato',
        'remotefrontend',
        'frontend',
      ]),
    );
    expect(
      sharesSearchWord(
        'Ejecutivo de Ventas',
        searchWordSet(['analista de datos']),
      ),
    ).toBe(false);
    expect(
      sharesSearchWord(
        'Remote Public Accountant for an Accounting Firm',
        searchWordSet(['remote frontend']),
      ),
    ).toBe(false);
    expect(searchWordSet(['remote'])).toEqual(new Set());
  });

  it('shares nothing without words', () => {
    expect(searchWordSet(['', ' - '])).toEqual(new Set());
    expect(sharesSearchWord('Frontend Developer', new Set())).toBe(false);
  });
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

describe('queryWordAlternatives', () => {
  it('gives each query word, and its pairs with its neighbours, without a final s', () => {
    expect(queryWordAlternatives('Front End Developers')).toEqual([
      ['front', 'frontend'],
      ['end', 'frontend', 'enddeveloper'],
      ['developer', 'enddeveloper'],
    ]);
    expect(queryWordAlternatives('c++')).toEqual([['c++']]);
  });

  it('is empty for a query without words', () => {
    expect(queryWordAlternatives('')).toEqual([]);
    expect(queryWordAlternatives(' - / ')).toEqual([]);
    expect(queryWordAlternatives('エンジニア')).toEqual([]);
  });
});

/**
 * `matchesSearch` as it was before it was rebuilt on `matchWordSet` and
 * `queryWordAlternatives`: the reference the rebuilt rule must equal.
 */
function previousMatchesSearch(
  query: string,
  title: string,
  tags: readonly string[] = [],
): boolean {
  const singular = (word: string): string =>
    word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word;
  const wanted = searchWords(query);
  if (wanted.length === 0) {
    return false;
  }
  const words = matchWordSet(title, tags);
  const matched = wanted.map((word) => words.has(singular(word)));
  for (let index = 1; index < wanted.length; index += 1) {
    if (words.has(singular(wanted[index - 1] + wanted[index]))) {
      matched[index - 1] = true;
      matched[index] = true;
    }
  }
  return matched.every(Boolean);
}

describe('matchesSearch parity with the rule before the split', () => {
  /** [query, title, tags, match] */
  const previousCases: Array<[string, string, string[], boolean]> = [
    ['frontend developer', 'Senior Front-End Developer', [], true],
    ['frontend developer', 'Frontend Developers', [], true],
    ['frontend developer', 'Front End Developer', [], true],
    ['frontend developer', 'Backend Developer', [], false],
    ['frontend developer', 'Frontend Engineer', [], false],
    ['developer frontend', 'Frontend Developer', [], true],
    ['react', 'Senior Engineer', ['React', 'TypeScript'], true],
    ['react engineer', 'Senior Engineer', ['TypeScript'], false],
    ['frontend', 'Engineer', ['front-end'], true],
    ['frontend', 'Engineer', ['front', 'end'], false],
    ['fullstack', 'Full Stack Engineer', [], true],
    ['front end developer', 'Frontend Developer', [], true],
    ['front end developer', 'Front-End Developer', [], true],
    ['full stack', 'Fullstack Engineer', [], true],
    ['front end', 'Engineer', ['frontend'], true],
    ['front end', 'Backend Engineer', [], false],
    ['end developer', 'Frontend Developer', [], false],
    ['front end developer', 'Frontend Engineer', [], false],
    ['desarrollador', 'Desarrollador Sr.', [], true],
    ['ingeniería de datos', 'Ingeniero de Datos', [], false],
    ['ingenieria', 'Ingeniería de Software', [], true],
    ['c++', 'C++ Engineer', [], true],
    ['c++', 'C Engineer', [], false],
    ['c#', '.NET / C# Developer', [], true],
    ['apis', 'API Engineer', [], true],
    ['aws', 'AW Engineer', [], false],
    ['', 'Frontend Developer', ['react'], false],
    ['   ', 'Frontend Developer', ['react'], false],
    [' - / ', 'Frontend Developer', ['react'], false],
  ];

  /** Thirty more title and query pairs: [query, title, match] */
  const morePairs: Array<[string, string, boolean]> = [
    ['developers', 'Senior Developer', true],
    ['developer', 'Developers Wanted', true],
    ['software engineers', 'Software Engineer II', true],
    ['bus', 'Bus Driver', true],
    ['bu', 'Bus Driver', false],
    ['sales', 'Sale Manager', true],
    ['front end', 'Frontend Engineer', true],
    ['frontend', 'Front End Engineer', true],
    ['front-end', 'Frontend Engineer', true],
    ['back end developer', 'Backend Developer', true],
    ['fullstack developers', 'Full Stack Developer', true],
    ['dev ops', 'DevOps Engineer', true],
    ['devops', 'Dev Ops Lead', true],
    ['machine learning', 'Machine-Learning Engineer', true],
    ['machinelearning', 'Machine Learning Engineer', true],
    ['c++', 'Senior C++ Developer', true],
    ['c', 'C++ Developer', false],
    ['c#', 'C# .NET Engineer', true],
    ['c#', 'C Developer', false],
    ['java', 'JavaScript Engineer', false],
    ['javascript', 'Java Script Developer', true],
    ['nodejs', 'Node.js Developer', true],
    ['node.js', 'Node.js Developer', true],
    ['engineer', 'ソフトウェアエンジニア', false],
    ['エンジニア', 'エンジニア', false],
    ['engineer', 'Инженер-программист', false],
    ['senor', 'Señor Developer', true],
    ['ingeniero de software', 'Ingeniero de Software (Ssr)', true],
    ['senior react native', 'Senior React-Native Engineer', true],
    ['product designers', 'Product Designer, Mobile', true],
  ];

  it('has thirty more pairs', () => {
    expect(morePairs).toHaveLength(30);
  });

  it.each([
    ...previousCases,
    ...morePairs.map(
      ([query, title, match]): [string, string, string[], boolean] => [
        query,
        title,
        [],
        match,
      ],
    ),
  ])(
    '%p against %p (tags %p) is %p, as before',
    (query, title, tags, match) => {
      expect(previousMatchesSearch(query, title, tags)).toBe(match);
      expect(matchesSearch(query, title, tags)).toBe(match);
    },
  );
});
