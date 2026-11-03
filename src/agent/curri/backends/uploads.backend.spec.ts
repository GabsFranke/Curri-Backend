import type { BackendProtocolV2 } from 'deepagents';
import { UploadsBackend } from './uploads.backend';

const USER = 'auth0|me';
const SESSION = 'session-1';

const IMAGE_KEY = `chat-attachments/me/${SESSION}/uuid-img/photo.png`;
const PDF_KEY = `chat-attachments/me/${SESSION}/uuid-pdf/resume.pdf`;

function setup() {
  const rows = [
    {
      timestamp: new Date('2026-01-01T00:00:00Z'),
      metadata: {
        attachments: [
          {
            type: 'image',
            filename: 'photo.png',
            mimeType: 'image/png',
            storageKey: IMAGE_KEY,
            size: 4,
          },
          {
            type: 'pdf',
            filename: 'resume.pdf',
            mimeType: 'application/pdf',
            storageKey: PDF_KEY,
            size: 9,
          },
        ],
      },
    },
    { timestamp: new Date('2026-01-02T00:00:00Z'), metadata: null },
  ];
  const deps = {
    prisma: { chatHistory: { findMany: jest.fn().mockResolvedValue(rows) } },
    storage: {
      getDownloadUrl: jest.fn(async (key: string) => `http://files/${key}`),
    },
    pdf: { pdfToText: jest.fn().mockResolvedValue('Jane Doe\nEngineer') },
    logger: { warn: jest.fn(), error: jest.fn(), log: jest.fn() },
  };
  const backend: BackendProtocolV2 = new UploadsBackend(deps as never, {
    userId: USER,
    sessionId: SESSION,
  });
  return { backend, deps };
}

describe('UploadsBackend', () => {
  const realFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    })) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  it('queries the USER rows of this session and user', async () => {
    const { backend, deps } = setup();
    await backend.ls('/');

    expect(deps.prisma.chatHistory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          session_id: SESSION,
          auth0_user_id: USER,
          role: 'USER',
        },
      }),
    );
  });

  it('lists folders and the files in a folder', async () => {
    const { backend } = setup();

    const top = await backend.ls('/');
    expect(top.files?.map((f) => f.path)).toEqual(['/uuid-img/', '/uuid-pdf/']);

    const folder = await backend.ls('/uuid-pdf/');
    expect(folder.files).toEqual([
      expect.objectContaining({
        path: '/uuid-pdf/resume.pdf',
        is_dir: false,
        size: 9,
      }),
    ]);

    const prefixed = await backend.ls('/uploads/');
    expect(prefixed.files?.[0].path).toBe('/uploads/uuid-img/');
  });

  it('returns an error for an unknown folder', async () => {
    const { backend } = setup();
    expect((await backend.ls('/nope/')).error).toContain('not found');
  });

  it('reads an image as binary with its mime type', async () => {
    const { backend, deps } = setup();
    const result = await backend.read('/uuid-img/photo.png');

    expect(deps.storage.getDownloadUrl).toHaveBeenCalledWith(IMAGE_KEY);
    expect(result.mimeType).toBe('image/png');
    expect(Array.from(result.content as Uint8Array)).toEqual([1, 2, 3, 4]);
  });

  it('reads a pdf as extracted text, parsed once', async () => {
    const { backend, deps } = setup();
    const first = await backend.read('/uuid-pdf/resume.pdf');
    await backend.read('/uuid-pdf/resume.pdf');

    expect(first.content).toBe('Jane Doe\nEngineer');
    expect(first.mimeType).toBe('text/plain');
    expect(deps.pdf.pdfToText).toHaveBeenCalledTimes(1);
    expect(Buffer.isBuffer(deps.pdf.pdfToText.mock.calls[0][0])).toBe(true);
  });

  it('returns an error for a missing file or a failed download', async () => {
    const { backend } = setup();
    expect((await backend.read('/uuid-img/other.png')).error).toContain(
      'not found',
    );

    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 404,
    })) as unknown as typeof fetch;
    expect((await backend.read('/uuid-img/photo.png')).error).toContain('404');
  });

  it('is read-only', () => {
    const { backend } = setup();
    expect(backend.write('/uuid-img/x.png', 'x')).toEqual({
      error: expect.stringContaining('read-only'),
    });
    expect(backend.edit('/uuid-img/x.png', 'a', 'b')).toEqual({
      error: expect.stringContaining('read-only'),
    });
  });

  it('globs files and greps pdf text only', async () => {
    const { backend } = setup();

    const globbed = await backend.glob('**/*.pdf', '/');
    expect(globbed.files?.map((f) => f.path)).toEqual(['/uuid-pdf/resume.pdf']);

    const grepped = await backend.grep('Engineer', '/');
    expect(grepped.matches).toEqual([
      { path: '/uuid-pdf/resume.pdf', line: 2, text: 'Engineer' },
    ]);
  });
});
