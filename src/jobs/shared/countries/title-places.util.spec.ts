import { REGION_COUNTRY_CODES } from './regions';
import { titlePlaces } from './title-places.util';

describe('titlePlaces', () => {
  it.each([
    // English names and acronyms.
    ['Backend Engineer - Remote - USA', ['US']],
    ['Remote - work from anywhere in the US', ['US']],
    ['React Developer (Remote, UK)', ['GB']],
    ['Remote Developer - United States or Canada', ['CA', 'US']],
    ['Remote - New Zealand', ['NZ']],
    ['Remote Engineer - Papua New Guinea', ['PG']],
    ['Remote - Nigeria', ['NG']],
    ['Remote Analyst - Dominican Republic', ['DO']],
    // Spanish and Portuguese names and aliases, accents and case ignored.
    ['Remoto - España', ['ES']],
    ['Remote Brasil', ['BR']],
    ['Desarrollador Remoto - EEUU', ['US']],
    ['Desarrollador Remoto - EE.UU.', ['US']],
    ['Desenvolvedor remoto - EUA', ['US']],
    ['Trabajo remoto Reino Unido', ['GB']],
    ['Desarrollador remoto - Chile', ['CL']],
    ['Desarrollador remoto Mexico', ['MX']],
    ['Programador remoto - Nueva Zelanda', ['NZ']],
    // Ambiguous names next to a remote marker.
    ['Remote - Georgia', ['GE']],
    ['Remoto Georgia', ['GE']],
    ['Remote Jordan', ['JO']],
  ])('reads %p as %p', (title, codes) => {
    expect(titlePlaces(title).codes).toEqual(codes);
  });

  it.each([
    // Another place with a country's name.
    'Remote Nurse - New Mexico',
    'Remote Analyst - New Jersey',
    'Developer, Jersey City (Remote)',
    'Remote Engineer - Panama City',
    'Enfermera remota - Nuevo México',
    // Ambiguous names without a remote marker next to them.
    'Atlanta, Georgia - Remote Developer',
    'Chad Smith Recruiting - Remote Engineer',
    'Remote Sales - Jordan & Co',
    'Remote Developer for Guinea Pig Labs',
    'Software Engineer Georgia Remote',
    'Remoto Granada',
    'Remoto Antartida, Tierra del Fuego',
    'Desarrollador remoto Santa Elena, Entre Rios',
    'Remoto, Gral. San Martin, Buenos Aires',
    // Negated.
    'Remote Developer (not US)',
    'Remote Developer, no USA',
    'Desarrollador remoto excepto Chile',
    'Remote role except UK applicants',
    // Words that are no country.
    'IT Support - Remote',
    'Empresa que usa React busca dev remoto',
    'Frontend Developer SR REACT - Remoto',
    'Constructor remoto de APIs',
  ])('names no country in %p', (title) => {
    expect(titlePlaces(title)).toEqual({
      codes: [],
      words: [],
      regionListed: false,
    });
  });

  it.each([
    ['Remoto LATAM - Desarrollador React', 'LATAM'],
    ['Remote Latam Engineer', 'Latam'],
    ['Remoto Latinoamérica', 'Latinoamérica'],
    ['Desarrollador remoto América Latina', 'América Latina'],
    ['Senior Developer (Latin America, remote)', 'Latin America'],
  ])('reads %p as the LATAM region', (title, word) => {
    expect(titlePlaces(title)).toEqual({
      codes: [...REGION_COUNTRY_CODES.latam],
      words: [word],
      regionListed: true,
    });
  });

  it('reads Europa and EMEA as their regions', () => {
    expect(titlePlaces('Remoto Europa').codes).toEqual([
      ...REGION_COUNTRY_CODES.europe,
    ]);
    expect(titlePlaces('Remote EMEA').codes).toEqual([
      ...REGION_COUNTRY_CODES.emea,
    ]);
  });

  it('keeps every name once, as written, in order', () => {
    expect(
      titlePlaces('Remote - Chile, Uruguay or Chile (LATAM)'),
    ).toMatchObject({
      words: ['Chile', 'Uruguay', 'LATAM'],
      regionListed: true,
    });
  });
});
