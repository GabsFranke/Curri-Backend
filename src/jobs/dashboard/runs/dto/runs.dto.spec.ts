// `DECORATORS.API_MODEL_PROPERTIES` of @nestjs/swagger, whose exports map
// no longer exposes `dist/constants`.
const API_MODEL_PROPERTIES = 'swagger/apiModelProperties';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ScoreManualPostingRequestDto, SearchRunDto } from './runs.dto';

/** The Swagger description of a `SearchRunDto` property. */
function description(property: keyof SearchRunDto): string {
  const metadata = Reflect.getMetadata(
    API_MODEL_PROPERTIES,
    SearchRunDto.prototype,
    property,
  ) as { description?: string } | undefined;
  return metadata?.description ?? '';
}

describe('SearchRunDto', () => {
  it('documents the status rules the worker applies', () => {
    expect(description('status')).toBe(
      'failed: something failed and no provider task or query-log hit succeeded; partial: some tasks failed (not counting not_configured) and at least one succeeded, possibly with 0 postings; completed: otherwise, including only not_configured failures beside a success, and a search with no task to run and no failure',
    );
  });
});

describe('ScoreManualPostingRequestDto', () => {
  const TEXT = 'Backend engineer, Node.js and PostgreSQL. '.repeat(6);

  function parse(body: Record<string, unknown>) {
    const dto = plainToInstance(ScoreManualPostingRequestDto, body);
    return { dto, errors: validateSync(dto).map((error) => error.property) };
  }

  it('takes a description alone, cleaned, and trims the optional fields', () => {
    const { dto, errors } = parse({
      title: '  Backend Engineer ',
      company: ' Globex ',
      description: `  ${TEXT}\u0000 `,
      url: ' https://jobs.example.test/42 ',
    });

    expect(errors).toEqual([]);
    expect(dto.title).toBe('Backend Engineer');
    expect(dto.company).toBe('Globex');
    expect(dto.description).toBe(TEXT.trim());
    expect(dto.url).toBe('https://jobs.example.test/42');
    expect(parse({ description: TEXT }).errors).toEqual([]);
  });

  it('reads score as an optional boolean, from JSON or a form string', () => {
    expect(parse({ description: TEXT }).dto.score).toBeUndefined();
    expect(parse({ description: TEXT, score: false })).toMatchObject({
      dto: { score: false },
      errors: [],
    });
    expect(parse({ description: TEXT, score: 'false' }).dto.score).toBe(false);
    expect(parse({ description: TEXT, score: 'nope' }).errors).toEqual([
      'score',
    ]);
  });

  it('strips control and bidi control characters from the title and company as from the description', () => {
    const { dto, errors } = parse({
      title: 'Backend\u0007 Engineer‮',
      company: '⁦Glo\u0000bex⁩',
      description: `‭${TEXT}`,
    });

    expect(errors).toEqual([]);
    expect(dto.title).toBe('Backend Engineer');
    expect(dto.company).toBe('Globex');
    expect(dto.description).toBe(TEXT.trim());
  });

  it('requires a description of 200 to 12000 characters', () => {
    expect(parse({}).errors).toEqual(['description']);
    expect(parse({ description: 'Too short.' }).errors).toEqual([
      'description',
    ]);
    expect(parse({ description: 'x'.repeat(12001) }).errors).toEqual([
      'description',
    ]);
  });

  it('caps the title and company at 300 characters and the url at 2048', () => {
    expect(
      parse({
        description: TEXT,
        title: 't'.repeat(301),
        company: 'c'.repeat(301),
        url: `https://x.test/${'u'.repeat(2048)}`,
      }).errors,
    ).toEqual(['title', 'company', 'url']);
  });
});
