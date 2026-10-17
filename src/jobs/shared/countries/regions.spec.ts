import { ISO_COUNTRY_CODES } from './countries.util';
import {
  M49_SUBREGIONS,
  REGION_COUNTRY_CODES,
  REGION_IDS,
  regionCountryCodes,
  regionOf,
} from './regions';

describe('regions', () => {
  it('places every country code but Antarctica in exactly one M49 sub-region', () => {
    const placed = Object.values(M49_SUBREGIONS).flat();

    expect(new Set(placed).size).toBe(placed.length);
    expect([...placed].sort()).toEqual(
      ISO_COUNTRY_CODES.filter((code) => code !== 'AQ'),
    );
  });

  it('builds LATAM from the Caribbean, Central and South America', () => {
    const latam = REGION_COUNTRY_CODES.latam;

    expect(latam).toHaveLength(28 + 8 + 16);
    expect(latam).toEqual(
      expect.arrayContaining(['AR', 'BR', 'MX', 'CU', 'PR', 'JM', 'UY']),
    );
    expect(latam).not.toContain('US');
    expect(latam).not.toContain('CA');
    expect(latam).not.toContain('ES');
  });

  it('builds Europe from its four M49 sub-regions, Kosovo and Cyprus included', () => {
    const europe = REGION_COUNTRY_CODES.europe;

    expect(europe).toEqual(
      expect.arrayContaining(['GB', 'DE', 'PL', 'UA', 'ES', 'XK', 'IS']),
    );
    expect(europe).not.toContain('TR');
    // Cyprus (M49 Western Asia) is an EU member.
    expect(europe).toContain('CY');
    expect(europe).toHaveLength(10 + 16 + 17 + 9 + 1);
  });

  it('builds EMEA from Europe, Western Asia and Africa', () => {
    const emea = REGION_COUNTRY_CODES.emea;

    expect(emea).toEqual(
      expect.arrayContaining([...REGION_COUNTRY_CODES.europe]),
    );
    expect(emea).toEqual(
      expect.arrayContaining(['AE', 'IL', 'TR', 'SA', 'EG', 'NG', 'ZA', 'KE']),
    );
    expect(emea).not.toContain('IN');
    expect(emea).not.toContain('IR');
    expect(emea).toHaveLength(52 + 18 + 7 + 22 + 9 + 5 + 17);
  });

  it('builds APAC from Asia without Western Asia, and Oceania', () => {
    const apac = REGION_COUNTRY_CODES.apac;

    expect(apac).toEqual(
      expect.arrayContaining(['IN', 'CN', 'JP', 'TW', 'SG', 'AU', 'NZ', 'FJ']),
    );
    expect(apac).not.toContain('AE');
    expect(apac).not.toContain('TR');
    expect(apac.some((code) => REGION_COUNTRY_CODES.emea.includes(code))).toBe(
      false,
    );
  });

  it('leaves Northern America in no region', () => {
    for (const code of ['US', 'CA', 'BM', 'GL', 'PM']) {
      expect(regionOf(code)).toBeNull();
    }
  });

  it.each([
    ['LATAM', 'latam'],
    ['latam', 'latam'],
    [' EMEA ', 'emea'],
    ['APAC', 'apac'],
    ['Europe', 'europe'],
    ['Latin America', 'latam'],
    ['latin america and the Caribbean', 'latam'],
  ] as const)('reads the region name %p', (name, region) => {
    expect(regionCountryCodes(name)).toBe(REGION_COUNTRY_CODES[region]);
  });

  it.each(['UK', 'USA', 'Anywhere', 'Asia', 'North America', ''])(
    'knows no region named %p',
    (name) => {
      expect(regionCountryCodes(name)).toBeNull();
    },
  );

  it('finds the most specific region of a country', () => {
    expect(REGION_IDS).toEqual(['latam', 'europe', 'emea', 'apac']);
    expect(regionOf('UY')).toBe('latam');
    expect(regionOf('IS')).toBe('europe');
    expect(regionOf('CY')).toBe('europe');
    expect(regionOf('SA')).toBe('emea');
    expect(regionOf('NG')).toBe('emea');
    expect(regionOf('IN')).toBe('apac');
    expect(regionOf('AQ')).toBeNull();
    expect(regionOf('ZZ')).toBeNull();
  });
});
