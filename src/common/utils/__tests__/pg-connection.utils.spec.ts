import { parse } from 'pg-connection-string';
import { pgConnectionString } from '../pg-connection.utils';

describe('pgConnectionString', () => {
  it('reads sslmode=require as libpq does: encrypted, certificate not verified', () => {
    const url =
      'postgresql://curri:secret@10.85.0.3:5432/curri?schema=public&sslmode=require';

    expect(parse(url).ssl).toEqual({});
    expect(parse(pgConnectionString(url)).ssl).toEqual({
      rejectUnauthorized: false,
    });
  });

  it('keeps a URL with no sslmode free of TLS', () => {
    const url =
      'postgresql://devuser:devpassword@localhost:5800/curri_local_dev';

    expect(parse(pgConnectionString(url)).ssl).toBeUndefined();
  });

  it('appends the flag with ? when the URL has no query', () => {
    expect(pgConnectionString('postgresql://u:p@db:5432/curri')).toBe(
      'postgresql://u:p@db:5432/curri?uselibpqcompat=true',
    );
  });

  it('leaves the rest of the URL as written, an empty host before ?host= included', () => {
    const url = 'postgresql://u:p%40ss@/curri?host=/cloudsql/proj:region:db';

    expect(pgConnectionString(url)).toBe(`${url}&uselibpqcompat=true`);
    expect(parse(pgConnectionString(url))).toMatchObject({
      host: '/cloudsql/proj:region:db',
      password: 'p@ss',
      database: 'curri',
    });
  });

  it('returns a URL that already sets the flag, and a bare socket path, unchanged', () => {
    const flagged = 'postgresql://u:p@db/curri?uselibpqcompat=false';

    expect(pgConnectionString(flagged)).toBe(flagged);
    expect(pgConnectionString('/var/run/postgresql curri')).toBe(
      '/var/run/postgresql curri',
    );
  });
});
