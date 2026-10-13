import { Test, TestingModule } from '@nestjs/testing';
import {
  SkillMatcherService,
  SKILL_IMPLICATIONS,
  SKILL_SYNONYMS,
  splitAlternatives,
} from './skill-matcher.service';

/** The smoke-test profile: a senior frontend engineer's listed skills. */
const SMOKE_PROFILE_SKILLS = [
  'React',
  'TypeScript',
  'Node.js',
  'PostgreSQL',
  'Docker',
  'GraphQL',
  'Next.js',
];

describe('SkillMatcherService', () => {
  let service: SkillMatcherService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [SkillMatcherService],
    }).compile();

    service = module.get<SkillMatcherService>(SkillMatcherService);
  });

  describe('normalizeSkill', () => {
    it('should lowercase and trim', () => {
      expect(service.normalizeSkill('  React  ')).toBe('react');
    });

    it('should remove special characters', () => {
      expect(service.normalizeSkill('C#')).toBe('c#');
      expect(service.normalizeSkill('C++')).toBe('c++');
      expect(service.normalizeSkill('Node.js!!!')).toBe('node.js');
    });

    it('should collapse multiple whitespace', () => {
      expect(service.normalizeSkill('amazon   web    services')).toBe(
        'amazon web services',
      );
    });

    it('should preserve dots in skill names', () => {
      expect(service.normalizeSkill('React.js')).toBe('react.js');
      expect(service.normalizeSkill('Node.JS')).toBe('node.js');
    });
  });

  describe('getSynonymGroup', () => {
    it('should return canonical form for a known synonym', () => {
      expect(service.getSynonymGroup('reactjs')).toBe('react');
      expect(service.getSynonymGroup('react.js')).toBe('react');
      expect(service.getSynonymGroup('k8s')).toBe('kubernetes');
      expect(service.getSynonymGroup('kube')).toBe('kubernetes');
    });

    it('should return canonical form for the canonical itself', () => {
      expect(service.getSynonymGroup('react')).toBe('react');
      expect(service.getSynonymGroup('kubernetes')).toBe('kubernetes');
      expect(service.getSynonymGroup('typescript')).toBe('typescript');
    });

    it('should be case-insensitive', () => {
      expect(service.getSynonymGroup('REACT.JS')).toBe('react');
      expect(service.getSynonymGroup('K8S')).toBe('kubernetes');
      expect(service.getSynonymGroup('Ts')).toBe('typescript');
    });

    it('should return undefined for unknown skills', () => {
      expect(service.getSynonymGroup('quantum computing')).toBeUndefined();
      expect(service.getSynonymGroup('rocket science')).toBeUndefined();
    });

    it('should handle skills with special characters in synonym lookup', () => {
      expect(service.getSynonymGroup('type script')).toBe('typescript');
      expect(service.getSynonymGroup('c sharp')).toBe('c#');
    });
  });

  describe('matchSkills', () => {
    describe('exact match', () => {
      it('should match identical skills case-insensitively', () => {
        const result = service.matchSkills(
          ['React', 'TypeScript', 'Node.js'],
          ['react', 'typescript', 'node.js'],
        );

        expect(result.matched).toEqual(['React', 'TypeScript', 'Node.js']);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should detect missing skills', () => {
        const result = service.matchSkills(
          ['React', 'TypeScript'],
          ['react', 'Python', 'Docker'],
        );

        // Only React matches; TypeScript is extra, not required
        expect(result.matched).toEqual(['React']);
        expect(result.missing).toEqual(['Python', 'Docker']);
        expect(result.score).toBe(33); // 1/3
      });
    });

    describe('synonym match', () => {
      it('should match React with React.js via synonym map', () => {
        const result = service.matchSkills(['React'], ['react.js']);

        expect(result.matched).toEqual(['React']);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should match K8s to Kubernetes via synonym map', () => {
        const result = service.matchSkills(['K8s'], ['kubernetes']);

        expect(result.matched).toEqual(['K8s']);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should match Kubernetes in required when K8s is in profile (reverse direction)', () => {
        const result = service.matchSkills(['kubernetes'], ['k8s']);

        expect(result.matched).toEqual(['kubernetes']);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should match synonym-to-synonym (e.g., react.js ↔ reactjs)', () => {
        const result = service.matchSkills(['react.js'], ['reactjs']);

        expect(result.matched).toEqual(['react.js']);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should match TypeScript to ts', () => {
        const result = service.matchSkills(['ts'], ['typescript']);

        expect(result.matched).toEqual(['ts']);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should match across multiple synonym groups', () => {
        const result = service.matchSkills(
          ['k8s', 'ts', 'reactjs'],
          ['kubernetes', 'typescript', 'react'],
        );

        expect(result.matched).toEqual(['k8s', 'ts', 'reactjs']);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });
    });

    describe.each([
      ['off', {}],
      ['on', { strictSubstring: true }],
    ])('normalized substring match (strictSubstring %s)', (_label, options) => {
      it('should match when normalized forms are substrings', () => {
        const result = service.matchSkills(['aws lambda'], ['aws'], options);

        expect(result.matched).toEqual(['aws lambda']);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should match when required skill is substring of user skill', () => {
        const result = service.matchSkills(
          ['github actions'],
          ['github'],
          options,
        );

        expect(result.matched).toContain('github actions');
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });
    });

    describe('strictSubstring', () => {
      it.each([
        [['React'], 'React Native'],
        [['Linux'], 'Embedded Linux'],
        [['AWS'], 'AWS Certified Developer'],
      ])(
        'does not credit %p for a requirement that contains it (%p)',
        (userSkills, required) => {
          expect(
            service.matchSkills(userSkills, [required], {
              strictSubstring: true,
            }).missing,
          ).toEqual([required]);
          // Today's scorer, without the option, still credits it.
          expect(service.matchSkills(userSkills, [required]).score).toBe(100);
        },
      );

      it.each([
        [['AWS Lambda'], 'AWS'],
        [['React Native'], 'React'],
        [['Python'], 'Python3'],
        [['REST API'], 'REST APIs'],
        [['Microservice'], 'Microservices'],
      ])(
        'still credits %p for %p (the skill contains it, or a version or plural)',
        (userSkills, required) => {
          expect(
            service.matchSkills(userSkills, [required], {
              strictSubstring: true,
            }).score,
          ).toBe(100);
        },
      );

      describe.each([
        ['off', {}],
        ['on', { strictSubstring: true }],
      ])('a version after a space (strictSubstring %s)', (_label, options) => {
        it.each([
          [['Python'], 'Python 3'],
          [['Java'], 'Java 8+'],
          [['Node.js'], 'Node.js 18'],
          [['React'], 'React 18'],
          [['Vue'], 'Vue 3'],
          [['Python'], 'Python 3.11'],
          [['Spring'], 'Spring 5.x'],
        ])('credits %p for %p', (userSkills, required) => {
          expect(
            service.matchSkills(userSkills, [required], options).score,
          ).toBe(100);
        });

        it.each([
          [['React'], 'React Native', 0],
          [['Linux'], 'Embedded Linux', 0],
          [['AWS'], 'AWS Certified Developer', 0],
          [['React'], 'React 18 Native', 0],
        ])(
          'credits %p for %p only without the option',
          (userSkills, required, strictScore) => {
            expect(
              service.matchSkills(userSkills, [required], options).score,
            ).toBe('strictSubstring' in options ? strictScore : 100);
          },
        );
      });

      it('keeps exact, synonym, alternative and implied matches', () => {
        expect(
          service.matchSkills(
            ['React', 'Postgres', 'Zustand'],
            ['react.js', 'PostgreSQL', 'Redux or Zustand', 'JavaScript'],
            { strictSubstring: true },
          ).score,
        ).toBe(100);
      });
    });

    describe('score calculation', () => {
      it('should return 79% for 11/14 skills matched', () => {
        const userSkills = [
          'React',
          'TypeScript',
          'Node.js',
          'Docker',
          'Kubernetes',
          'PostgreSQL',
          'GraphQL',
          'AWS',
          'Git',
          'HTML',
          'CSS',
        ];
        const requiredSkills = [
          'react',
          'typescript',
          'node',
          'docker',
          'k8s',
          'postgres',
          'graphql',
          'aws',
          'git',
          'html',
          'css',
          'python',
          'java',
          'golang',
        ];

        const result = service.matchSkills(userSkills, requiredSkills);

        expect(result.matched.length).toBe(11);
        expect(result.missing.length).toBe(3);
        expect(result.score).toBe(79); // ⌊11/14 * 100⌉ = 79
      });

      it('should return 0 for no matches', () => {
        const result = service.matchSkills(
          ['React', 'TypeScript'],
          ['Python', 'Java', 'Go'],
        );

        expect(result.matched).toEqual([]);
        expect(result.missing).toEqual(['Python', 'Java', 'Go']);
        expect(result.score).toBe(0);
      });

      it('should return 100 for all matched', () => {
        const result = service.matchSkills(
          ['React', 'TypeScript', 'Node.js'],
          ['react', 'typescript', 'node'],
        );

        expect(result.matched).toEqual(['React', 'TypeScript', 'Node.js']);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should return 50 for half matched', () => {
        const result = service.matchSkills(
          ['React', 'TypeScript'],
          ['react', 'typescript', 'python', 'java'],
        );

        expect(result.matched).toEqual(['React', 'TypeScript']);
        expect(result.missing).toEqual(['python', 'java']);
        expect(result.score).toBe(50);
      });
    });

    describe('edge cases', () => {
      it('should handle empty user skills array', () => {
        const result = service.matchSkills([], ['react', 'typescript']);

        expect(result.matched).toEqual([]);
        expect(result.missing).toEqual(['react', 'typescript']);
        expect(result.score).toBe(0);
      });

      it('should handle empty required skills array', () => {
        const result = service.matchSkills(['React', 'TypeScript'], []);

        expect(result.matched).toEqual([]);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should handle both empty arrays', () => {
        const result = service.matchSkills([], []);

        expect(result.matched).toEqual([]);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should handle skills with extra whitespace', () => {
        const result = service.matchSkills(
          ['  React  ', '  Node.js  '],
          ['react', 'node'],
        );

        expect(result.matched).toEqual(['  React  ', '  Node.js  ']);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should not double-count the same user skill for multiple required skills', () => {
        // One user skill should only match one required skill
        const result = service.matchSkills(
          ['React'],
          ['react', 'react.js', 'reactjs'],
        );

        // Only one match: the user only has ONE React skill
        expect(result.matched.length).toBe(1);
        expect(result.matched).toEqual(['React']);
        expect(result.missing.length).toBe(2);
      });

      it('should prefer exact match over synonym match when both possible', () => {
        const result = service.matchSkills(['react', 'react.js'], ['react']);

        // Should consume 'react' exactly and leave 'react.js' untouched
        expect(result.matched).toEqual(['react']);
        expect(result.missing).toEqual([]);
        expect(result.score).toBe(100);
      });

      it('should prefer exact match regardless of user skill ordering', () => {
        // The synonym candidate comes first here; the exact one must still win
        const result = service.matchSkills(['react.js', 'react'], ['react']);

        expect(result.matched).toEqual(['react']);
        expect(result.missing).toEqual([]);
      });

      it('should prefer synonym match over substring match', () => {
        // 'aws lambda' would match 'aws' by substring, but 'AWS' is a synonym
        const result = service.matchSkills(['aws lambda', 'AWS'], ['aws']);

        expect(result.matched).toEqual(['AWS']);
        expect(result.missing).toEqual([]);
      });

      it('should not match unrelated skills that merely share a substring', () => {
        // 'javascript'.includes('java') is true, but they are different skills
        const result = service.matchSkills(['JavaScript'], ['java']);

        expect(result.matched).toEqual([]);
        expect(result.missing).toEqual(['java']);
        expect(result.score).toBe(0);
      });

      it('should not match a skill hidden inside an unrelated word', () => {
        // 'digital marketing' contains the letters of 'git'
        const result = service.matchSkills(['digital marketing'], ['git']);

        expect(result.matched).toEqual([]);
        expect(result.missing).toEqual(['git']);
      });

      it.each([
        ['off', {}],
        ['on', { strictSubstring: true }],
      ])(
        'should match across version suffixes (strictSubstring %s)',
        (_label, options) => {
          // CVs spell the same skill both ways; these are not different skills
          expect(
            service.matchSkills(['Python3'], ['Python'], options).score,
          ).toBe(100);
          expect(
            service.matchSkills(['Angular2'], ['angular'], options).score,
          ).toBe(100);
          expect(
            service.matchSkills(['Python'], ['Python3'], options).score,
          ).toBe(100);
        },
      );

      it.each([
        ['off', {}],
        ['on', { strictSubstring: true }],
      ])(
        'should match across a trailing plural (strictSubstring %s)',
        (_label, options) => {
          expect(
            service.matchSkills(['Microservices'], ['microservice'], options)
              .score,
          ).toBe(100);
          // 'rest api' is an entry in SKILL_SYNONYMS: a trailing 's' must not
          // defeat the synonym vocabulary the module ships with
          expect(
            service.matchSkills(['REST APIs'], ['rest api'], options).score,
          ).toBe(100);
        },
      );

      it('should not treat an arbitrary suffix as a version or plural', () => {
        // Guards the suffix tolerance from swallowing the java/javascript case
        expect(service.matchSkills(['JavaScript'], ['java']).score).toBe(0);
        expect(service.matchSkills(['Javadoc'], ['java']).score).toBe(0);
      });

      it('should never match a requirement that normalizes to nothing', () => {
        expect(service.matchSkills([''], ['']).matched).toEqual([]);
        expect(service.matchSkills(['React'], ['   ']).matched).toEqual([]);
        expect(service.matchSkills([''], ['react']).matched).toEqual([]);
      });

      it('should split on separators instead of fusing words', () => {
        expect(service.normalizeSkill('CI/CD')).toBe('ci cd');
        expect(service.normalizeSkill('AI/ML')).toBe('ai ml');
      });

      it('should consume each duplicated user skill at most once', () => {
        const result = service.matchSkills(
          ['React', 'React'],
          ['react', 'react', 'react'],
        );

        expect(result.matched).toEqual(['React', 'React']);
        expect(result.missing).toEqual(['react']);
        expect(result.score).toBe(67); // 2/3
      });

      it('should not substring-match single-character skills', () => {
        // 'c' is below the substring minimum, so it must not match 'css'/'c#'
        const result = service.matchSkills(['CSS', 'C#'], ['C']);

        expect(result.matched).toEqual([]);
        expect(result.missing).toEqual(['C']);
      });

      it('should still exact-match single-character skills', () => {
        const result = service.matchSkills(['C'], ['c']);

        expect(result.matched).toEqual(['C']);
        expect(result.missing).toEqual([]);
      });

      it('should treat ambiguous "tf" as unknown rather than guessing', () => {
        // 'tf' maps to neither TensorFlow nor Terraform: a wrong match is
        // worse than a missed one for an abbreviation this ambiguous.
        expect(service.getSynonymGroup('tf')).toBeUndefined();
        expect(service.matchSkills(['Terraform'], ['tf']).matched).toEqual([]);
        expect(service.matchSkills(['TensorFlow'], ['tf']).matched).toEqual([]);
      });
    });

    describe('implied skills', () => {
      it('credits fundamentals a listed framework presupposes', () => {
        // Real-shape must-haves of a senior React/TypeScript posting.
        const result = service.matchSkills(SMOKE_PROFILE_SKILLS, [
          'React',
          'TypeScript',
          'HTML',
          'CSS',
          'JavaScript',
          'Redux or Zustand',
          'REST APIs',
          'Jest',
          'React Testing Library',
        ]);

        expect(result.matched).toEqual([
          'React',
          'TypeScript',
          'HTML',
          'CSS',
          'JavaScript',
        ]);
        expect(result.missing).toEqual([
          'Redux or Zustand',
          'REST APIs',
          'Jest',
          'React Testing Library',
        ]);
        expect(result.score).toBe(56);
      });

      it.each([
        [['Next.js'], 'React'],
        [['Next.js'], 'JavaScript'],
        [['Vue'], 'HTML'],
        [['Angular'], 'TypeScript'],
        [['TypeScript'], 'JavaScript'],
        [['NestJS'], 'Node.js'],
        [['NestJS'], 'TypeScript'],
        [['Django'], 'Python'],
        [['FastAPI'], 'Python'],
        [['Flask'], 'Python'],
        [['Spring Boot'], 'Java'],
        [['Kubernetes'], 'Docker'],
        [['k8s'], 'Containers'],
        [['Postgres'], 'SQL'],
        [['MySQL'], 'SQL'],
      ])('credits %p with %p', (userSkills, required) => {
        const result = service.matchSkills(userSkills, [required]);

        expect(result.matched).toEqual([required]);
        expect(result.score).toBe(100);
      });

      it('never implies in the reverse direction', () => {
        expect(service.matchSkills(['JavaScript'], ['React']).score).toBe(0);
        expect(service.matchSkills(['Docker'], ['Kubernetes']).score).toBe(0);
        expect(service.matchSkills(['SQL'], ['PostgreSQL']).score).toBe(0);
      });

      it('does not consume the user skill that implies a requirement', () => {
        const result = service.matchSkills(
          ['React'],
          ['HTML', 'CSS', 'JavaScript', 'React'],
        );

        expect(result.matched).toEqual(['HTML', 'CSS', 'JavaScript', 'React']);
        expect(result.score).toBe(100);
      });

      it('credits each implied skill once', () => {
        const result = service.matchSkills(
          ['React'],
          ['JavaScript', 'javascript'],
        );

        expect(result.matched).toEqual(['JavaScript']);
        expect(result.missing).toEqual(['javascript']);
      });

      it('has canonical keys and values only', () => {
        const synonyms = new Set(
          Object.values(SKILL_SYNONYMS)
            .flat()
            .map((synonym) => service.normalizeSkill(synonym)),
        );
        for (const [skill, implied] of Object.entries(SKILL_IMPLICATIONS)) {
          for (const name of [skill, ...implied]) {
            expect(name).toBe(service.normalizeSkill(name));
            expect(synonyms.has(name)).toBe(false);
          }
        }
      });
    });

    describe('alternatives', () => {
      it.each([
        [['Zustand'], 'Redux or Zustand', 'Zustand'],
        [['Redux'], 'Redux or Zustand', 'Redux'],
        [['RabbitMQ'], 'Kafka, RabbitMQ or SQS', 'RabbitMQ'],
        [['Zustand'], 'State management (Redux or Zustand)', 'Zustand'],
        [['GraphQL'], 'GraphQL (Apollo or similar)', 'GraphQL'],
        [['Celery'], 'Celery or similar task queues', 'Celery'],
      ])('matches %p against %p', (userSkills, required, expected) => {
        const result = service.matchSkills(userSkills, [required]);

        expect(result.matched).toEqual([expected]);
        expect(result.score).toBe(100);
      });

      it('credits an implied alternative', () => {
        // FastAPI implies Python, which satisfies "Python or Go".
        expect(
          service.matchSkills(['FastAPI'], ['Python or Go']).matched,
        ).toEqual(['Python']);
      });

      it('does not match a filler word such as "similar"', () => {
        expect(
          service.matchSkills(['Similar'], ['Celery or similar']).score,
        ).toBe(0);
      });

      it('leaves a requirement without alternatives untouched', () => {
        // "CI/CD" is one skill, not "CI" or "CD".
        expect(service.matchSkills(['CD'], ['CI/CD']).score).toBe(0);
      });

      it('exports the splitter the matcher uses', () => {
        expect(splitAlternatives('Kafka, RabbitMQ or SQS')).toEqual([
          'Kafka',
          'RabbitMQ',
          'SQS',
        ]);
        expect(splitAlternatives('Celery or similar task queues')).toEqual([
          'Celery',
        ]);
        expect(splitAlternatives('CI/CD')).toEqual([]);
      });
    });

    describe('assignment order', () => {
      it('lets an exact match claim a user skill before a substring match can', () => {
        // "React Testing Library" contains "react", but the posting's own
        // "React" requirement is the exact match for the user's React.
        const result = service.matchSkills(
          ['React'],
          ['React Testing Library', 'React'],
        );

        expect(result.matched).toEqual(['React']);
        expect(result.missing).toEqual(['React Testing Library']);
      });
    });

    describe('synonym map integrity', () => {
      it('should have all canonical keys as lowercase', () => {
        for (const key of Object.keys(SKILL_SYNONYMS)) {
          expect(key).toBe(key.toLowerCase());
        }
      });

      it('should have all synonym values as lowercase', () => {
        for (const synonyms of Object.values(SKILL_SYNONYMS)) {
          for (const synonym of synonyms) {
            expect(synonym).toBe(synonym.toLowerCase());
          }
        }
      });

      it('should have no synonym equal to its canonical form', () => {
        for (const [canonical, synonyms] of Object.entries(SKILL_SYNONYMS)) {
          // Compare raw strings (case-insensitive): synonym should be a distinct
          // alternate form, not just the canonical repeated
          const lowerCanonical = canonical.toLowerCase().trim();
          for (const synonym of synonyms) {
            const lowerSynonym = synonym.toLowerCase().trim();
            expect(lowerSynonym).not.toBe(lowerCanonical);
          }
        }
      });

      it('should not map any synonym to more than one canonical form', () => {
        // buildCanonicalMap uses "first canonical wins", so a synonym shared
        // across two groups silently becomes unreachable for the later group.
        const owners = new Map<string, string>();
        const conflicts: string[] = [];

        for (const [canonical, synonyms] of Object.entries(SKILL_SYNONYMS)) {
          for (const synonym of synonyms) {
            const normalized = service.normalizeSkill(synonym);
            const owner = owners.get(normalized);
            if (owner === undefined) {
              owners.set(normalized, canonical);
            } else if (owner !== canonical) {
              conflicts.push(
                `"${synonym}" claimed by "${owner}" and "${canonical}"`,
              );
            }
          }
        }

        expect(conflicts).toEqual([]);
      });

      it('should not use a canonical form as another groups synonym', () => {
        const canonicals = new Set(
          Object.keys(SKILL_SYNONYMS).map((key) => service.normalizeSkill(key)),
        );
        const conflicts: string[] = [];

        for (const [canonical, synonyms] of Object.entries(SKILL_SYNONYMS)) {
          for (const synonym of synonyms) {
            const normalized = service.normalizeSkill(synonym);
            if (
              canonicals.has(normalized) &&
              normalized !== service.normalizeSkill(canonical)
            ) {
              conflicts.push(`"${synonym}" is also a canonical entry`);
            }
          }
        }

        expect(conflicts).toEqual([]);
      });

      it('should be extendable (can add new entries)', () => {
        // Verify the map is a plain object that can be extended
        const extended = {
          ...SKILL_SYNONYMS,
          rust: ['rust-lang', 'rustlang'],
        };
        expect(extended['rust']).toEqual(['rust-lang', 'rustlang']);
      });
    });
  });
});
