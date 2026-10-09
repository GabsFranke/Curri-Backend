/**
 * ISO 3166-1 alpha-2 codes of each UN M49 geoscheme sub-region
 * (https://unstats.un.org/unsd/methodology/m49/). M49 lists neither Kosovo
 * nor Taiwan, which {@link ISO_COUNTRY_CODES} has: `XK` is placed in
 * Southern Europe and `TW` in Eastern Asia. Antarctica (`AQ`) is in no
 * region. Every other code is in exactly one sub-region.
 *
 * @see ISO_COUNTRY_CODES in `countries.util.ts`
 */
export const M49_SUBREGIONS = {
  northernAfrica: codes('DZ EG LY MA SD TN EH'),
  easternAfrica: codes(
    'IO BI KM DJ ER ET TF KE MG MW MU YT MZ RE RW SC SO SS UG TZ ZM ZW',
  ),
  middleAfrica: codes('AO CM CF TD CG CD GQ GA ST'),
  southernAfrica: codes('BW SZ LS NA ZA'),
  westernAfrica: codes('BJ BF CV CI GM GH GN GW LR ML MR NE NG SH SN SL TG'),
  caribbean: codes(
    'AI AG AW BS BB BQ VG KY CU CW DM DO GD GP HT JM MQ MS PR BL KN LC MF ' +
      'VC SX TT TC VI',
  ),
  centralAmerica: codes('BZ CR SV GT HN MX NI PA'),
  southAmerica: codes('AR BO BV BR CL CO EC FK GF GY PY PE GS SR UY VE'),
  northernAmerica: codes('BM CA GL PM US'),
  centralAsia: codes('KZ KG TJ TM UZ'),
  easternAsia: codes('CN HK MO KP JP MN KR TW'),
  southEasternAsia: codes('BN KH ID LA MY MM PH SG TH TL VN'),
  southernAsia: codes('AF BD BT IN IR MV NP PK LK'),
  westernAsia: codes('AM AZ BH CY GE IQ IL JO KW LB OM QA SA PS SY TR AE YE'),
  easternEurope: codes('BY BG CZ HU PL MD RO RU SK UA'),
  northernEurope: codes('AX DK EE FO FI GG IS IE IM JE LV LT NO SJ SE GB'),
  southernEurope: codes('AL AD BA HR GI GR VA IT MT ME MK PT SM RS SI ES XK'),
  westernEurope: codes('AT BE FR DE LI LU MC NL CH'),
  australiaAndNewZealand: codes('AU CX CC HM NZ NF'),
  melanesia: codes('FJ NC PG SB VU'),
  micronesia: codes('GU KI MH FM NR MP PW UM'),
  polynesia: codes('AS CK PF NU PN WS TK TO TV WF'),
} as const satisfies Record<string, readonly string[]>;

export type M49Subregion = keyof typeof M49_SUBREGIONS;

/**
 * Regions job boards name, as unions of M49 sub-regions:
 * - `latam`: Latin America and the Caribbean (M49 419);
 * - `europe`: Europe (M49 150) and Cyprus, an EU member;
 * - `emea`: Europe, the Middle East (M49 Western Asia) and Africa;
 * - `apac`: Asia (without Western Asia) and Oceania.
 */
const REGION_SUBREGIONS = {
  latam: ['caribbean', 'centralAmerica', 'southAmerica'],
  europe: [
    'easternEurope',
    'northernEurope',
    'southernEurope',
    'westernEurope',
  ],
  emea: [
    'easternEurope',
    'northernEurope',
    'southernEurope',
    'westernEurope',
    'westernAsia',
    'northernAfrica',
    'easternAfrica',
    'middleAfrica',
    'southernAfrica',
    'westernAfrica',
  ],
  apac: [
    'centralAsia',
    'easternAsia',
    'southEasternAsia',
    'southernAsia',
    'australiaAndNewZealand',
    'melanesia',
    'micronesia',
    'polynesia',
  ],
} as const satisfies Record<string, readonly M49Subregion[]>;

export type RegionId = keyof typeof REGION_SUBREGIONS;

/**
 * Countries a region includes beyond its M49 sub-regions: Cyprus (M49
 * Western Asia) is an EU member, so job boards' "Europe" includes it.
 */
const REGION_EXTRA_CODES: Readonly<Partial<Record<RegionId, string[]>>> = {
  europe: ['CY'],
};

/** Every {@link RegionId}, most specific first (Europe before EMEA). */
export const REGION_IDS: readonly RegionId[] = [
  'latam',
  'europe',
  'emea',
  'apac',
];

/** ISO codes of each {@link RegionId}, sorted. */
export const REGION_COUNTRY_CODES: Readonly<
  Record<RegionId, readonly string[]>
> = {
  latam: regionCodes('latam'),
  europe: regionCodes('europe'),
  emea: regionCodes('emea'),
  apac: regionCodes('apac'),
};

/** Other names of the regions, lowercased. */
const REGION_ALIASES: Readonly<Record<string, RegionId>> = {
  'latin america': 'latam',
  'latin america and the caribbean': 'latam',
};

/**
 * The ISO codes of a region named "LATAM" (or "Latin America"), "EMEA",
 * "APAC" or "Europe" (any case, surrounding spaces ignored); null for any
 * other name.
 */
export function regionCountryCodes(name: string): readonly string[] | null {
  if (typeof name !== 'string') {
    return null;
  }
  const key = name.trim().toLowerCase();
  const region = REGION_IDS.find((id) => id === key) ?? REGION_ALIASES[key];
  return region ? REGION_COUNTRY_CODES[region] : null;
}

/** The first of {@link REGION_IDS} that contains `code`, or null. */
export function regionOf(code: string): RegionId | null {
  return (
    REGION_IDS.find((region) => REGION_COUNTRY_CODES[region].includes(code)) ??
    null
  );
}

function codes(list: string): readonly string[] {
  return list.split(' ');
}

function regionCodes(region: RegionId): readonly string[] {
  return [
    ...new Set([
      ...REGION_SUBREGIONS[region].flatMap(
        (subregion) => M49_SUBREGIONS[subregion],
      ),
      ...(REGION_EXTRA_CODES[region] ?? []),
    ]),
  ].sort();
}
