import { ContentFactory } from './content-factory.service';

describe('ContentFactory', () => {
  const pdfProcessingService = {
    pdfToText: jest.fn().mockResolvedValue('Jane Doe, engineer'),
    pdfToImage: jest.fn(),
  };
  const logger = { log: jest.fn(), warn: jest.fn() };
  const factory = new ContentFactory(
    pdfProcessingService as never,
    logger as never,
  );

  const upload = (name: string, mimetype: string) =>
    ({
      originalname: name,
      mimetype,
      buffer: Buffer.from(name),
    }) as Express.Multer.File;
  const imagePart = (name: string, mimetype = 'image/png') => ({
    type: 'image_url',
    image_url: {
      url: `data:${mimetype};base64,${Buffer.from(name).toString('base64')}`,
    },
  });

  it('is the text alone without files', async () => {
    await expect(factory.createContent('openai', 'Hi')).resolves.toEqual([
      { type: 'text', text: 'Hi' },
    ]);
    await expect(factory.createContent('openai', 'Hi', [])).resolves.toEqual([
      { type: 'text', text: 'Hi' },
    ]);
  });

  it('is unchanged for a single file', async () => {
    const png = upload('a.png', 'image/png');

    await expect(factory.createContent('openai', 'Hi', png)).resolves.toEqual([
      { type: 'text', text: 'Hi' },
      imagePart('a.png'),
    ]);
    await expect(factory.createContent('openai', 'Hi', [png])).resolves.toEqual(
      [{ type: 'text', text: 'Hi' }, imagePart('a.png')],
    );
  });

  it('adds one image_url part per image, in order', async () => {
    const content = await factory.createContent('openai', 'Hi', [
      upload('a.png', 'image/png'),
      upload('b.jpg', 'image/jpeg'),
    ]);

    expect(content).toEqual([
      { type: 'text', text: 'Hi' },
      imagePart('a.png'),
      imagePart('b.jpg', 'image/jpeg'),
    ]);
  });

  it('mixes the text of a PDF and the images of the other files', async () => {
    const content = await factory.createContent('openai', 'Hi', [
      upload('a.png', 'image/png'),
      upload('cv.pdf', 'application/pdf'),
      upload('b.png', 'image/png'),
    ]);

    expect(content).toEqual([
      { type: 'text', text: 'Hi' },
      imagePart('a.png'),
      { type: 'text', text: 'PDF Content:\nJane Doe, engineer' },
      imagePart('b.png'),
    ]);
  });

  it('drops images when the model has no media support but still reads PDFs', async () => {
    const content = await factory.createContent(
      'openai',
      'Hi',
      [upload('a.png', 'image/png'), upload('cv.pdf', 'application/pdf')],
      false,
    );

    expect(content).toEqual([
      { type: 'text', text: 'Hi' },
      { type: 'text', text: 'PDF Content:\nJane Doe, engineer' },
    ]);
  });

  it('attaches an image as an image_url part under the bedrock provider', async () => {
    const content = await factory.createContent('bedrock', 'Hi', [
      upload('a.png', 'image/png'),
    ]);

    expect(content).toEqual([{ type: 'text', text: 'Hi' }, imagePart('a.png')]);
  });

  it('reads a PDF as text under every provider, also with media support', async () => {
    const content = await factory.createContent('bedrock', 'Hi', [
      upload('cv.pdf', 'application/pdf'),
    ]);

    expect(content).toEqual([
      { type: 'text', text: 'Hi' },
      { type: 'text', text: 'PDF Content:\nJane Doe, engineer' },
    ]);
    expect(pdfProcessingService.pdfToImage).not.toHaveBeenCalled();
  });
});
