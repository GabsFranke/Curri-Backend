import { REGION_COUNTRY_CODES } from '../../countries/regions';
import {
  atsRemoteReach,
  atsSingleCountry,
  readAtsLocation,
} from './ats-location.util';

describe('readAtsLocation', () => {
  it('reads countries from "; " separated remote parts (Greenhouse)', () => {
    const location = readAtsLocation([
      'Remote, Canada; Remote, United Kingdom; Remote, United States',
    ]);

    expect(location).toEqual({
      remote: true,
      worldwide: false,
      codes: ['CA', 'GB', 'US'],
      named: ['Canada', 'United Kingdom', 'United States'],
      regionNamed: false,
    });
  });

  it('reads a country written right after the remote word', () => {
    expect(readAtsLocation(['Remote Ireland; Remote, Israel']).codes).toEqual([
      'IE',
      'IL',
    ]);
  });

  it('reads "home based" as remote, and a region after a dash', () => {
    const location = readAtsLocation(['Home based - EMEA']);

    expect(location.remote).toBe(true);
    expect(location.codes).toEqual([...REGION_COUNTRY_CODES.emea]);
    expect(location.named).toEqual(['EMEA']);
    expect(location.regionNamed).toBe(true);
  });

  it('names the whole world only for a part without a place', () => {
    expect(readAtsLocation(['Home based - Worldwide']).worldwide).toBe(true);
    expect(readAtsLocation(['Anywhere']).worldwide).toBe(true);
    expect(readAtsLocation(['Global']).worldwide).toBe(true);
    expect(readAtsLocation(['Anywhere in Europe'])).toMatchObject({
      worldwide: false,
      codes: [...REGION_COUNTRY_CODES.europe],
    });
    expect(
      readAtsLocation(['Home based - Worldwide; Office Based - Taipei, Taiwan'])
        .worldwide,
    ).toBe(true);
  });

  it('treats a text without remote words as on-site', () => {
    expect(readAtsLocation(['Office Based - London, UK'])).toMatchObject({
      remote: false,
      worldwide: false,
      codes: ['GB'],
    });
    expect(readAtsLocation(['Bangalore, India']).codes).toEqual(['IN']);
  });

  it('resolves "USA", "United States", "US" and "The Netherlands"', () => {
    expect(readAtsLocation(['USA']).codes).toEqual(['US']);
    expect(readAtsLocation(['United States']).codes).toEqual(['US']);
    expect(readAtsLocation(['US - Remote'])).toMatchObject({
      remote: true,
      codes: ['US'],
    });
    expect(readAtsLocation(['The Netherlands']).codes).toEqual(['NL']);
  });

  it('ignores US state and province abbreviations that are also country codes', () => {
    for (const text of [
      'San Francisco, CA',
      'Arlington, VA',
      'Boston, MA',
      'Austin, TX',
      'New York City, NY',
    ]) {
      expect(readAtsLocation([text]).codes).toEqual([]);
    }
  });

  it('knows the places the shared lookups do not ("North America", "EU", "KSA")', () => {
    expect(readAtsLocation(['Remote, North America']).codes).toEqual([
      'BM',
      'CA',
      'GL',
      'PM',
      'US',
    ]);
    expect(readAtsLocation(['NAMER']).codes).toContain('US');
    expect(readAtsLocation(['US | EU']).codes).toEqual(
      expect.arrayContaining(['US', 'DE', 'FR', 'ES']),
    );
    expect(readAtsLocation(['US | EU']).codes).not.toContain('GB');
    expect(readAtsLocation(['European Union']).codes).toHaveLength(27);
    expect(readAtsLocation(['Remote, KSA; Remote, UAE']).codes).toEqual([
      'AE',
      'SA',
    ]);
    expect(readAtsLocation(['Home Based - Americas']).codes).toEqual(
      expect.arrayContaining(['AR', 'BR', 'CA', 'MX', 'US']),
    );
    expect(readAtsLocation(['Home Based - Asia Pacific']).codes).toEqual([
      ...REGION_COUNTRY_CODES.apac,
    ]);
  });

  it('reads places in brackets and keeps hyphenated country names whole', () => {
    expect(readAtsLocation(['Remote (EMEA)']).codes).toEqual([
      ...REGION_COUNTRY_CODES.emea,
    ]);
    expect(readAtsLocation(['Taiwan (Home Mix)']).codes).toEqual(['TW']);
    expect(readAtsLocation(['Guinea-Bissau']).codes).toEqual(['GW']);
  });

  it('names each place once, leaving out words that add no country', () => {
    expect(readAtsLocation(['US | EU', 'USA', 'Remote']).named).toEqual([
      'US',
      'EU',
    ]);
    expect(
      readAtsLocation([
        'Remote, EMEA; Remote, France; Remote, Germany; Remote, United Kingdom',
      ]).named,
    ).toEqual(['EMEA']);
  });

  it('adds the codes a feed gives as such, any case', () => {
    expect(
      readAtsLocation(['New York, NY'], ['us', 'gb', 'XX', null]),
    ).toMatchObject({
      codes: ['GB', 'US'],
      named: ['United States', 'United Kingdom'],
    });
  });

  it.each<[string, string[]]>([
    ['Remote, Georgia', ['GE']],
    ['Remote - Georgia', ['GE']],
    ['Tbilisi, Georgia', ['GE']],
    ['Armenia, Georgia', ['AM', 'GE']],
    ['Atlanta, Georgia', []],
    ['Office Based - Atlanta, Georgia', []],
    ['Atlanta, Georgia, United States', ['US']],
    ['Atlanta, Georgia, USA', ['US']],
    // After a place, only its own `;` part counts; alone, the whole text.
    ['Tbilisi, Georgia; Austin, TX, USA', ['GE', 'US']],
    ['Remote, US; Georgia', ['US']],
    ['Remote, Brazil; Georgia', ['BR', 'GE']],
  ])(
    'reads "Georgia" in %p as the country only when it is one',
    (text, codes) => {
      expect(readAtsLocation([text]).codes).toEqual(codes);
    },
  );

  it('skips texts that are not strings', () => {
    expect(readAtsLocation([undefined, 42, null]).codes).toEqual([]);
  });
});

describe('atsRemoteReach', () => {
  it('is worldwide when a part names the whole world', () => {
    expect(atsRemoteReach(readAtsLocation(['Home based - Worldwide']))).toEqual(
      {
        remoteScope: 'worldwide',
        locationRestrictions: [],
        location: 'Remote, worldwide',
      },
    );
  });

  it('is restricted to the countries named, listed by name', () => {
    expect(
      atsRemoteReach(
        readAtsLocation(['Remote, Canada; Remote, United States']),
      ),
    ).toEqual({
      remoteScope: 'restricted',
      locationRestrictions: ['CA', 'US'],
      location: 'Remote: Canada, United States',
    });
  });

  it('names regions as written', () => {
    const reach = atsRemoteReach(
      readAtsLocation(['Home Based - Americas; Home based - EMEA']),
    );

    expect(reach.remoteScope).toBe('restricted');
    expect(reach.location).toBe('Remote: Americas, EMEA');
  });

  it('is unknown when no place is named', () => {
    expect(atsRemoteReach(readAtsLocation(['Remote']))).toEqual({
      remoteScope: 'unknown',
      locationRestrictions: [],
      location: 'Remote',
    });
  });
});

describe('atsSingleCountry', () => {
  it('is the one country named, else undefined', () => {
    expect(atsSingleCountry(readAtsLocation(['Bangalore, India']))).toBe('IN');
    expect(
      atsSingleCountry(
        readAtsLocation(['Toronto, Canada; Austin, United States']),
      ),
    ).toBeUndefined();
    expect(atsSingleCountry(readAtsLocation(['San Francisco, CA']))).toBe(
      undefined,
    );
  });
});
