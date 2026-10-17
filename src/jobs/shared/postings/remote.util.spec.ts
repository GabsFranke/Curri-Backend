import type { JobListing } from '../../types/job.types';
import { inferRemote } from './remote.util';

function job(
  overrides: Partial<Pick<JobListing, 'isRemote' | 'location' | 'title'>>,
) {
  return { title: 'Platform Engineer', location: 'Austin, TX', ...overrides };
}

describe('inferRemote', () => {
  it('prefers the provider flag over location and title text', () => {
    expect(inferRemote(job({ isRemote: true, location: 'Berlin' }))).toBe(true);
    expect(
      inferRemote(
        job({
          isRemote: false,
          location: 'Remote',
          title: 'Designer (Remote)',
        }),
      ),
    ).toBe(false);
  });

  it.each(['Remote, US', 'Anywhere', 'Distributed team', 'Work from home'])(
    'reads the location "%s" as remote',
    (location) => {
      expect(inferRemote(job({ location }))).toBe(true);
    },
  );

  it.each([
    'Backend Engineer (Remote)',
    'Backend Engineer - Remote Role',
    'Fully Remote Data Analyst',
    'Support Rep - work from home',
  ])('reads the title "%s" as remote', (title) => {
    expect(inferRemote(job({ title }))).toBe(true);
  });

  it.each(['Senior Distributed Systems Engineer', 'Remote Sensing Engineer'])(
    'does not read the title "%s" as remote',
    (title) => {
      expect(inferRemote(job({ title }))).toBe(false);
    },
  );

  it('is false without any remote signal or text', () => {
    expect(inferRemote(job({}))).toBe(false);
    expect(
      inferRemote({
        title: undefined as unknown as string,
        location: undefined as unknown as string,
      }),
    ).toBe(false);
  });
});
