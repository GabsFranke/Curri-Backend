import { CV_SENIORITY_TITLE_MAX_CHARS, cvSeniority } from './cv-seniority.util';

describe('cvSeniority', () => {
  it.each([
    ['Senior Frontend Engineer', 'senior'],
    ['Junior Developer', 'entry'],
    ['Product Designer', 'mid'],
    ['Desenvolvedor Sênior', 'senior'],
    ['Analista Sênior', 'senior'],
    ['Engenheiro de Software Sênior', 'senior'],
    ['Desenvolvedor Júnior', 'entry'],
    ['Analista Júnior', 'entry'],
    ['Desarrollador Semi Senior', 'mid'],
    ['Estagiário de TI', 'intern'],
    ['Pasante de Sistemas', 'intern'],
    ['Senior', 'senior'],
    ['Sr', 'senior'],
    ['Jr', 'entry'],
    ['Pleno', 'mid'],
    ['SSR', 'mid'],
    ['Senior Frontend Engineer (React, SSR)', 'senior'],
    ['Senior Next.js Engineer - SSR', 'senior'],
    ['Desarrollador .NET Ssr/Sr', 'senior'],
    ['Analista Funcional SSr - Sr', 'senior'],
    ['Desarrollador Semi Senior / Senior', 'senior'],
  ])('classifies %p as %p', (title, seniority) => {
    expect(cvSeniority(title)).toBe(seniority);
  });

  it.each([[undefined], [null], [''], ['   ']])(
    'gives no seniority for the blank title %p',
    (title) => {
      expect(cvSeniority(title)).toBeNull();
    },
  );

  it(`reads only the first ${CV_SENIORITY_TITLE_MAX_CHARS} characters`, () => {
    const filler = 'x'.repeat(CV_SENIORITY_TITLE_MAX_CHARS);

    expect(cvSeniority(`${filler} Senior Engineer`)).toBe('mid');
    expect(cvSeniority(`Senior Engineer ${'y'.repeat(100_000)}`)).toBe(
      'senior',
    );
  });
});
