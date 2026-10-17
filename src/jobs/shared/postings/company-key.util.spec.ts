import { comparableText, companyStackKey } from './company-key.util';

describe('comparableText', () => {
  it('lowercases, removes accents and turns other runs into one space', () => {
    expect(comparableText('  Ação & Cía. (Brasil)  ')).toBe('acao cia brasil');
    expect(comparableText('C++ / C# Shop')).toBe('c++ c# shop');
    expect(comparableText(null)).toBe('');
  });
});

describe('companyStackKey', () => {
  it('ignores case, accents and punctuation', () => {
    expect(companyStackKey('Mercado Libre')).toBe('mercado libre');
    expect(companyStackKey('MERCADO   LIBRE')).toBe('mercado libre');
    expect(companyStackKey('Señor Café')).toBe('senor cafe');
    expect(companyStackKey('Senor-Cafe!')).toBe('senor cafe');
  });

  it('keeps + and # (C++ and C# stay apart from C)', () => {
    expect(companyStackKey('C++ Labs')).toBe('c++ labs');
    expect(companyStackKey('C# Labs')).toBe('c# labs');
    expect(companyStackKey('C Labs')).toBe('c labs');
  });

  it.each([
    ['EPAM Systems, Inc.', 'epam systems'],
    ['Acme Incorporated', 'acme'],
    ['Leidos LLC', 'leidos'],
    ['Hitachi, Ltd.', 'hitachi'],
    ['Tether Operations Limited', 'tether operations'],
    ['Big Corp', 'big'],
    ['Big Corporation', 'big'],
    ['Johnson & Co.', 'johnson'],
    ['Accenture Plc', 'accenture'],
    ['CloudCops GmbH', 'cloudcops'],
    ['Siemens AG', 'siemens'],
    ['Philips B.V.', 'philips'],
    ['Philips BV', 'philips'],
    ['Airbus N.V.', 'airbus'],
    ['Airbus NV', 'airbus'],
    ['Credencial Argentina S.A', 'credencial argentina'],
    ['Credencial Argentina SA', 'credencial argentina'],
    ['Globant S.A.S.', 'globant'],
    ['Globant SAS', 'globant'],
    ['Inteligentia S.R.L.', 'inteligentia'],
    ['Inteligentia SRL', 'inteligentia'],
    ['Ibérica S.L.', 'iberica'],
    ['Ibérica SL', 'iberica'],
    ['Totvs Ltda', 'totvs'],
    ['Atlassian Pty Ltd', 'atlassian'],
    ['Capital One Group', 'capital one'],
    ['NTT DATA Group Inc.', 'ntt data'],
  ])('drops trailing legal words: %p is %p', (company, key) => {
    expect(companyStackKey(company)).toBe(key);
  });

  it('keeps a legal word inside the name', () => {
    expect(companyStackKey('The Group Agency')).toBe('the group agency');
    expect(companyStackKey('Inc Magazine')).toBe('inc magazine');
    expect(companyStackKey('Sa Pa Travel')).toBe('sa pa travel');
    expect(companyStackKey('Visa')).toBe('visa');
    expect(companyStackKey('Acme Group')).toBe('acme');
    expect(companyStackKey('Unknown Company Group')).toBeNull();
  });

  it.each(['Inc.', 'S.A.', 'Group', 'LLC', 'Group Inc', 'S.A.S.', 'Ltd. Co.'])(
    'never stacks %p, a name made only of legal words (null)',
    (company) => {
      expect(companyStackKey(company)).toBeNull();
    },
  );

  it.each([
    'Unknown Company',
    'unknown company',
    'Confidential',
    'CONFIDENCIAL',
    'Empresa Confidencial',
    'Undisclosed',
    '',
    '   ',
    '***',
  ])('never stacks %p (null)', (company) => {
    expect(companyStackKey(company)).toBeNull();
  });

  it.each([
    // Case only, as found in a real feed.
    [['NTT DATA', 'NTT Data', 'NTT DATA Group'], 'ntt data'],
    [['Move Your Biz', 'MOVE Your Biz'], 'move your biz'],
    [['NipaTalent', 'Nipatalent'], 'nipatalent'],
    [
      [
        'Credencial Argentina',
        'CREDENCIAL ARGENTINA',
        'Credencial Argentina Sa',
        'Credencial Argentina S.A',
      ],
      'credencial argentina',
    ],
    [['Easyapplyrekluti', 'easyapplyrekluti'], 'easyapplyrekluti'],
    [['Fullstack', 'FullStack'], 'fullstack'],
    [['Airtm', 'AirTM'], 'airtm'],
    [['Bunker db', 'Bunker Db'], 'bunker db'],
    [['Puntorojo', 'puntorojo'], 'puntorojo'],
    [['nametag', 'Nametag'], 'nametag'],
    [['Encora10', 'encora10'], 'encora10'],
    [['VeloceHR', 'Velocehr'], 'velocehr'],
    // Legal suffix.
    [['Leidos LLC', 'Leidos'], 'leidos'],
    [['Lever, Inc.', 'Lever'], 'lever'],
    [['Hitachi, Ltd.', 'Hitachi'], 'hitachi'],
    [
      ['Excelencia & Management', 'Excelencia & Management Srl'],
      'excelencia management',
    ],
    [['EPAM Systems', 'EPAM Systems, Inc.'], 'epam systems'],
    [['Inteligentia', 'Inteligentia S.R.L.'], 'inteligentia'],
    [['Capital One Group', 'Capital One'], 'capital one'],
    [['Accenture Plc', 'Accenture'], 'accenture'],
    [
      ['BOOZ, ALLEN & HAMILTON, INC.', 'Booz Allen Hamilton'],
      'booz allen hamilton',
    ],
    [['CloudCops', 'CloudCops GmbH'], 'cloudcops'],
  ])('gives one key to the variants %j', (companies, key) => {
    expect(companies.map((company) => companyStackKey(company))).toEqual(
      companies.map(() => key),
    );
  });

  it('keeps a longer name apart', () => {
    expect(companyStackKey('EPAM Systems Poland')).toBe('epam systems poland');
    expect(companyStackKey('EPAM Systems Poland')).not.toBe(
      companyStackKey('EPAM Systems'),
    );
  });
});
