import { readFileSync } from 'fs';
import { join } from 'path';
import { SAMPLE_PERSONAS } from './sample-cv';

const DOC = readFileSync(
  join(__dirname, '../../agent/curri/skills/template/references/personas.md'),
  'utf8',
);

/** The table rows of the doc: id, name, job, place and photo text. */
const rows = DOC.split(/\r?\n/)
  .filter((line) => /^\| `[a-z0-9-]+` \|/.test(line))
  .map((line) =>
    line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim()),
  );

// Curri reads the ids from this file, so it cannot drift from the personas
describe('references/personas.md', () => {
  it('lists exactly the built-in personas, in order', () => {
    expect(rows.map((row) => row[0].replace(/`/g, ''))).toEqual(
      SAMPLE_PERSONAS.map((persona) => persona.id),
    );
  });

  it.each(SAMPLE_PERSONAS.map((persona) => [persona.id, persona] as const))(
    'describes %s as the persona is',
    (id, persona) => {
      const row = rows.find((cells) => cells[0] === `\`${id}\``);
      const about = persona.cv.about_me;
      expect(row?.slice(1)).toEqual([
        about.full_name,
        about.target_job_title,
        about.address,
        persona.portrait,
      ]);
    },
  );
});
