import { titleMatchesQuery } from './title-relevance.util';

describe('titleMatchesQuery', () => {
  describe('keeps titles about the query', () => {
    it.each([
      ['developer', 'RevTech Senior Salesforce Developer - LATAM'],
      ['develop', 'Developer'],
      ['DEVELOPER', 'developer'],
      ['developers', 'Developer'],
      ['developer', 'Senior Software Engineer'],
      ['engineer', 'Desarrollador Backend'],
      ['programador', 'Software Developer'],
      ['fullstack developer', 'Senior Full Stack Engineer'],
      ['full-stack developer', 'Fullstack Engineer'],
      ['frontend engineer react', 'Senior Front-End Developer'],
      ['backend engineer', 'Back-End Developer'],
      ['nodejs', 'Node.js Engineer'],
      ['node js developer', 'NodeJS Backend Developer'],
      ['react.js', 'ReactJS Developer'],
      ['devops', 'Senior Dev Ops Engineer'],
      ['analista de datos', 'Data Analyst'],
      ['data analyst', 'Analista de Datos Sr'],
      ['desarrollador de software', 'Software Engineer'],
      ['diseñador', 'DISENADOR UX'],
      ['ingenieria', 'Ingeniería de Datos'],
      ['c++', 'C++ Engineer'],
      ['c#', 'Senior C# Developer'],
      ['product manager', 'Senior Product Manager'],
      ['gerente', 'Engineering Manager'],
      ['software developer', 'Linux devices software engineer - snapd'],
      ['remote jobs', 'Marketing Manager'],
      ['', 'Anything'],
      ['software engineer', 'Senior Backend Engineer'],
      ['software engineer', 'Full Stack Developer'],
      ['software developer', 'React Developer'],
      ['software developer', 'RevTech Senior Salesforce Developer - LATAM'],
      ['desarrollador de software', 'Desarrollador Backend Java'],
      ['web developer', 'Frontend Developer'],
      ['desarrollador de aplicaciones', 'Mobile Developer'],
      ['ingeniero de sistemas', 'Ingeniero DevOps'],
      ['IT developer', 'Java Developer'],
      ['software', 'Software Architect'],
    ])('query %p keeps %p', (query, title) => {
      expect(titleMatchesQuery(title, query)).toBe(true);
    });
  });

  describe('drops titles about something else', () => {
    it.each([
      ['developer', 'Marketing Manager'],
      ['developer', 'Development Manager'],
      ['marketing manager', 'Engineering Manager'],
      ['frontend engineer react', 'Support Engineer (AMER - Weekends)'],
      ['script', 'JavaScript Developer'],
      ['react', 'Preact Engineer'],
      ['c++', 'C Engineer'],
      ['senior developer', 'Senior Product Manager'],
      ['r developer', 'R Analyst'],
      ['manager', 'Software Engineer'],
      ['data analyst', 'Business Analyst'],
      ['software engineer', 'Marketing Manager'],
      ['web developer', 'Web Designer'],
      ['software', 'Product Manager'],
    ])('query %p drops %p', (query, title) => {
      expect(titleMatchesQuery(title, query)).toBe(false);
    });
  });

  it('keeps words ending in a double s whole', () => {
    expect(titleMatchesQuery('Business Analyst', 'business')).toBe(true);
    expect(titleMatchesQuery('Bus Driver', 'business')).toBe(false);
  });
});
