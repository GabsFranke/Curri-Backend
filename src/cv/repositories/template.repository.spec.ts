import type { StyleVariables } from 'src/cv/style-generation.service';
import { TemplateRepository } from './template.repository';

/** A public template's preview: another object in the bucket. */
const FOREIGN =
  'https://storage.googleapis.com/b/thumbnails/public/templates/template-public-1.jpg';

describe('TemplateRepository', () => {
  const build = () => {
    const prisma = {
      template: {
        create: jest.fn((args: unknown) => Promise.resolve(args)),
        findFirst: jest.fn((): Promise<unknown> =>
          Promise.resolve({ id: 't1' }),
        ),
        findUnique: jest.fn((args: { where: { id: string } }) =>
          Promise.resolve({ id: args.where.id }),
        ),
        update: jest.fn((args: unknown) => Promise.resolve(args)),
      },
    };
    return { prisma, repository: new TemplateRepository(prisma as never) };
  };

  /** The data of the first call to a mocked Prisma write. */
  const dataOf = (write: jest.Mock) =>
    (write.mock.calls[0] as [{ data: Record<string, unknown> }])[0].data;

  it('stores no preview_image_url a client sends with a new template', async () => {
    const { prisma, repository } = build();

    await repository.createTemplate('auth0|user-1', {
      name: 'Mine',
      style_variables: {} as StyleVariables,
      preview_image_url: FOREIGN,
    });

    expect(dataOf(prisma.template.create)).not.toHaveProperty(
      'preview_image_url',
    );
  });

  it('stores no preview_image_url a client sends with an update', async () => {
    const { prisma, repository } = build();

    await repository.updateTemplate('t1', 'auth0|user-1', {
      name: 'Renamed',
      preview_image_url: FOREIGN,
    });

    expect(dataOf(prisma.template.update)).toEqual({ name: 'Renamed' });
  });

  it('gives a blank template a layout with every section, including about_me', async () => {
    const { prisma, repository } = build();
    prisma.template.create.mockResolvedValue({ id: 't-1' });

    await repository.createTemplate('auth0|user-1', {
      name: 'Blank',
      style_variables: { typography: {}, colors: {}, layout: {} },
    });

    const layout = dataOf(prisma.template.create).layout_html as string;
    expect(layout).toContain('{{#> section "about_me"}}{{/section}}');
    expect(layout).not.toContain('"header"');
    expect(layout.match(/\{\{#> section /g)).toHaveLength(11);
  });

  it('always creates a template private, whatever the input says', async () => {
    const { prisma, repository } = build();

    await repository.createTemplate('auth0|user-1', {
      name: 'Mine',
      style_variables: {} as StyleVariables,
      // A request body cannot carry this (the DTO refuses it): the cast is the
      // bypass the repository has to survive.
      ...({ is_public: true } as object),
    });

    expect(dataOf(prisma.template.create)).toMatchObject({ is_public: false });
  });

  it('creates with the content layers the server passes in', async () => {
    const { prisma, repository } = build();

    await repository.createTemplate('auth0|user-1', {
      name: 'Mine',
      style_variables: {} as StyleVariables,
      layout_html: '<div class="cv-container"></div>',
      sections: { summary: '<p></p>' },
      global_css: 'body {}',
      section_css: { summary: 'p {}' },
    });

    expect(dataOf(prisma.template.create)).toMatchObject({
      layout_html: '<div class="cv-container"></div>',
      sections: { summary: '<p></p>' },
      global_css: 'body {}',
      section_css: { summary: 'p {}' },
    });
  });

  it('never updates is_public or the content layers', async () => {
    const { prisma, repository } = build();

    await repository.updateTemplate('t1', 'auth0|user-1', {
      name: 'Renamed',
      ...({
        is_public: true,
        layout_html: '<script></script>',
        sections: { summary: '<script></script>' },
        global_css: 'body {}',
        section_css: { summary: 'p {}' },
      } as object),
    });

    expect(dataOf(prisma.template.update)).toEqual({ name: 'Renamed' });
  });

  it("gives a duplicate no preview_image_url, not the original's key", async () => {
    const { prisma, repository } = build();
    prisma.template.findFirst.mockResolvedValueOnce({
      id: 't1',
      name: 'Mine',
      preview_image_url: FOREIGN,
      styleRelations: [],
    });
    prisma.template.create.mockResolvedValueOnce({ id: 't2' });

    await repository.duplicateTemplate('t1', 'auth0|user-1');

    expect(dataOf(prisma.template.create)).toMatchObject({
      name: 'Mine (Copy)',
      preview_image_url: null,
    });
  });

  it('gives a duplicate the 3D scene of the original', async () => {
    const { prisma, repository } = build();
    prisma.template.findFirst.mockResolvedValueOnce({
      id: 't1',
      name: 'Cosmos',
      scene_js: 'export default {};',
      styleRelations: [],
    });
    prisma.template.create.mockResolvedValueOnce({ id: 't2' });

    await repository.duplicateTemplate('t1', 'auth0|user-1');

    expect(dataOf(prisma.template.create)).toMatchObject({
      scene_js: 'export default {};',
    });
  });
});
