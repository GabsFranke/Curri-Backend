import { TemplatesService } from '../../../../cv/templates.service';
import { createFoundationalToolkit } from './foundational.toolkit';
import { ListAvailableCvTemplatesTool } from './list_available_cv_templates_tool';

const USER = 'auth0|user-1';

type Row = {
  id: string;
  name: string;
  description: string | null;
  auth0_user_id: string | null;
  is_public: boolean;
};

type Where = { AND: Array<{ auth0_user_id?: string }> };

describe('ListAvailableCvTemplatesTool', () => {
  const row = (
    id: string,
    owner: string | null,
    description = 'A template',
  ): Row => ({
    id,
    name: `Template ${id}`,
    description,
    auth0_user_id: owner,
    is_public: owner === null,
  });

  /** A service over a Prisma fake holding `rows`: the own read, then the others. */
  const build = (rows: Row[]) => {
    const prisma = {
      template: {
        count: jest.fn(() => Promise.resolve(rows.length)),
        findMany: jest.fn(({ where, take }: { where: Where; take: number }) => {
          const ownRead = where.AND[1]?.auth0_user_id === USER;
          return Promise.resolve(
            rows
              .filter((r) =>
                ownRead
                  ? r.auth0_user_id === USER
                  : r.auth0_user_id !== USER && r.is_public,
              )
              .slice(0, take),
          );
        }),
      },
    };
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const service = new TemplatesService(
      prisma as never,
      {} as never,
      {} as never,
      logger as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, prisma };
  };

  const small = [
    row('own', USER),
    row('pub', null),
    row('theirs', 'auth0|user-2'),
  ];

  it('lists the own templates first, then the public ones, not another user', async () => {
    const tool = new ListAvailableCvTemplatesTool(build(small).service, USER);

    const result = await tool.invoke({});

    expect(result).toContain('ID: own');
    expect(result).toContain('ID: pub');
    expect(result).not.toContain('theirs');
    expect(result.indexOf('ID: own')).toBeLessThan(result.indexOf('ID: pub'));
  });

  it('is built by the foundational toolkit for the signed-in user', async () => {
    const toolkit = createFoundationalToolkit(
      {} as never,
      {} as never,
      build(small).service,
      USER,
      'session-1',
    );
    const tool = toolkit.find((t) => t.name === 'list_available_cv_templates');

    const result = await tool!.invoke({});

    expect(result).toContain('ID: own');
    expect(result).not.toContain('theirs');
  });

  it('passes group and search on, and says when nothing matches', async () => {
    const { service, prisma } = build([]);
    const tool = new ListAvailableCvTemplatesTool(service, USER);

    const result = await tool.invoke({
      group: 'with-photo',
      search: 'compact',
    });

    expect(result).toContain('No CV templates match');
    expect(prisma.template.count).toHaveBeenCalledWith({
      where: {
        AND: [
          expect.objectContaining({ is_public: true }),
          expect.objectContaining({ OR: expect.any(Array) }),
        ],
      },
    });
  });

  it('refuses a group that does not exist', async () => {
    const tool = new ListAvailableCvTemplatesTool(build(small).service, USER);

    await expect(tool.invoke({ group: 'nonsense' })).rejects.toThrow();
  });

  it('describes what it lists, the cap and how to narrow', () => {
    const tool = new ListAvailableCvTemplatesTool(build(small).service, USER);

    expect(tool.description).toContain('their own first');
    expect(tool.description).toContain('30 at most');
    expect(tool.description).toContain('group');
    expect(tool.description).toContain('search');
  });

  describe('with 500 templates', () => {
    const many = [
      ...Array.from({ length: 12 }, (_, i) => row(`own-${i}`, USER)),
      ...Array.from({ length: 488 }, (_, i) =>
        row(`pub-${i}`, null, 'A long description. '.repeat(40)),
      ),
    ];

    it('lists 30, the own ones first, and says how many are left and how to narrow', async () => {
      const tool = new ListAvailableCvTemplatesTool(build(many).service, USER);

      const result = await tool.invoke({});

      expect(result).toContain('(30 of 500)');
      expect(result.match(/ID: /g)).toHaveLength(30);
      expect(result).toContain('ID: own-11');
      expect(result).toContain('ID: pub-17');
      expect(result).not.toContain('ID: pub-18');
      expect(result).toContain('470 more templates match');
      expect(result).toContain('group (');
      expect(result).toContain('search');
    });

    it('stays short: the output no longer grows with the catalogue', async () => {
      const at500 = await new ListAvailableCvTemplatesTool(
        build(many).service,
        USER,
      ).invoke({});
      const at50 = await new ListAvailableCvTemplatesTool(
        build(many.slice(0, 50)).service,
        USER,
      ).invoke({});

      // About 450 characters an entry at most, 30 entries and a note
      expect(at500.length).toBeLessThan(30 * 450 + 600);
      // Against 192,000 characters for 500 templates unlimited
      expect(at500.length).toBeLessThan(15_000);
      expect(at500.length).toBeLessThan(at50.length + 600);
    });
  });
});
