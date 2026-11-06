import express, { type Request, type Response } from 'express';
import { json } from 'body-parser';
import request from 'supertest';
import { renderBodyLimit } from './render-body-limit';

describe('renderBodyLimit', () => {
  // Registered as main.ts does: the render route first, then the global parser
  const app = express();
  app.post('/api/v1/templates/:templateId/render', renderBodyLimit);
  app.use(
    json({
      limit: '10mb',
      type: (req) =>
        (req.headers['content-type'] || '').includes('application/json'),
    }),
  );
  const echo = (req: Request, res: Response) => {
    const body = req.body as { text?: string };
    res.json({ length: body.text?.length ?? 0 });
  };
  app.post('/api/v1/templates/:templateId/render', echo);
  app.post('/api/v1/cv/:id/other', echo);

  const big = JSON.stringify({ text: 'a'.repeat(600 * 1024) });

  it('refuses a 600 KB body on the render route with a 413', async () => {
    const response = await request(app)
      .post('/api/v1/templates/abc/render')
      .set('Content-Type', 'application/json')
      .send(big);
    expect(response.status).toBe(413);
  });

  it('hands a smaller body to the route, parsed once', async () => {
    const response = await request(app)
      .post('/api/v1/templates/abc/render')
      .set('Content-Type', 'application/json; charset=utf-8')
      .send(JSON.stringify({ text: 'a'.repeat(400 * 1024) }));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ length: 400 * 1024 });
  });

  it('leaves other routes at the global limit', async () => {
    const response = await request(app)
      .post('/api/v1/cv/abc/other')
      .set('Content-Type', 'application/json')
      .send(big);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ length: 600 * 1024 });
  });
});
