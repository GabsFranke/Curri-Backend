import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { SearchRunDto } from './runs.dto';

/** The Swagger description of a `SearchRunDto` property. */
function description(property: keyof SearchRunDto): string {
  const metadata = Reflect.getMetadata(
    DECORATORS.API_MODEL_PROPERTIES,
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
