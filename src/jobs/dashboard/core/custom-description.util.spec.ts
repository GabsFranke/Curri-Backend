import { jobContentHash } from '../../shared/postings/content-hash.util';
import {
  EXCERPT_ONLY_WHERE,
  cleanCustomDescription,
  contentHashForUser,
  isScorable,
} from './custom-description.util';

const LONG =
  'Build and ship product features with React and TypeScript. '.repeat(3);

const state = (
  description: string,
  descriptionComplete: boolean,
  customDescription: string | null = null,
) => ({
  custom_description: customDescription,
  posting: { description, description_complete: descriptionComplete },
});

describe('isScorable', () => {
  it('never scores a posting that is only the source excerpt, however long', () => {
    expect(isScorable(state(LONG, false))).toBe(false);
  });

  it('scores an excerpt once the user pasted its full description', () => {
    expect(isScorable(state('Short teaser.', false, LONG))).toBe(true);
  });

  it('scores a complete description long enough to extract requirements from', () => {
    expect(isScorable(state(LONG, true))).toBe(true);
  });

  it('does not score a description under 80 characters, complete or pasted', () => {
    expect(isScorable(state('Senior React developer, remote.', true))).toBe(
      false,
    );
    expect(isScorable(state(LONG, true, 'Too short to read.'))).toBe(false);
  });

  it('picks out the excerpt-only states for queries', () => {
    expect(EXCERPT_ONLY_WHERE).toEqual({
      custom_description: null,
      posting: { description_complete: false },
    });
  });
});

describe('cleanCustomDescription', () => {
  it('strips control and bidi control characters and trims', () => {
    expect(cleanCustomDescription(' ‮Ac\u0000me‬ ⁧Corp⁩\r\n')).toBe(
      'Acme Corp',
    );
  });
});

describe('contentHashForUser', () => {
  const posting = (source: string, externalId: string) => ({
    title: 'Backend Engineer',
    company: 'Globex',
    content_hash: 'stored',
    source,
    external_id: externalId,
  });

  it("keys a pasted posting's text by its external id, so two users' pastes never share a cache entry", () => {
    const mine = contentHashForUser(posting('manual', 'ext-mine'), LONG);

    expect(contentHashForUser(posting('manual', 'ext-theirs'), LONG)).not.toBe(
      mine,
    );
    expect(contentHashForUser(posting('manual', 'ext-mine'), LONG)).toBe(mine);
  });

  it('keys a found posting by its text alone, as before', () => {
    expect(contentHashForUser(posting('jsearch', 'a'), LONG)).toBe(
      contentHashForUser(posting('jsearch', 'b'), LONG),
    );
    expect(contentHashForUser(posting('jsearch', 'b'), LONG)).toBe(
      jobContentHash({
        title: 'Backend Engineer',
        company: 'Globex',
        description: LONG,
      }),
    );
    expect(contentHashForUser(posting('manual', 'a'), null)).toBe('stored');
  });
});
