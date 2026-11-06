import { TemplatesService } from '../../../../cv/templates.service';
import { createFoundationalToolkit } from './foundational.toolkit';
import { ListAvailableCvTemplatesTool } from './list_available_cv_templates_tool';

const USER = 'auth0|user-1';

type Condition = { auth0_user_id?: string; is_public?: boolean };

describe('ListAvailableCvTemplatesTool', () => {
  const rows = [
    { id: 'own', name: 'Own', auth0_user_id: USER, is_public: false },
    { id: 'pub', name: 'Public', auth0_user_id: null, is_public: true },
    {
      id: 'theirs',
      name: 'Theirs',
      auth0_user_id: 'auth0|user-2',
      is_public: false,
    },
  ].map((row) => ({
    description: 'A template',
    style_variables: {},
    preview_image_url: null,
    created_at: new Date(),
    updated_at: new Date(),
    styleRelations: [],
    ...row,
  }));

  /** A service over a Prisma mock that applies the OR the service asks for. */
  const build = () => {
    const prisma = {
      template: {
        findMany: jest.fn(({ where }: { where: { OR?: Condition[] } }) =>
          Promise.resolve(
            rows.filter(
              (row) =>
                !where.OR ||
                where.OR.some(
                  (c) =>
                    c.auth0_user_id === row.auth0_user_id ||
                    c.is_public === row.is_public,
                ),
            ),
          ),
        ),
      },
    };
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    return new TemplatesService(
      prisma as never,
      {} as never,
      {} as never,
      logger as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  };

  it("lists the user's own templates and the public ones, not another user's", async () => {
    const tool = new ListAvailableCvTemplatesTool(build(), USER);

    const result = await tool.invoke({});

    expect(result).toContain('ID: own');
    expect(result).toContain('ID: pub');
    expect(result).not.toContain('theirs');
  });

  it('is built by the foundational toolkit for the signed-in user', async () => {
    const toolkit = createFoundationalToolkit(
      {} as never,
      {} as never,
      build(),
      USER,
      'session-1',
    );
    const tool = toolkit.find((t) => t.name === 'list_available_cv_templates');

    const result = await tool!.invoke({});

    expect(result).toContain('ID: own');
    expect(result).not.toContain('theirs');
  });
});
