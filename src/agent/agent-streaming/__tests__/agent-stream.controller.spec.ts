import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AgentStreamController } from '../agent-stream.controller';
import { TaskManagementService } from '../../../task-management/task-management.service';
import { TaskEventStream } from '../../../task-management/task-event-stream';
import { LoggerService } from '../../../logger/logger.service';

// Through real HTTP, to see the status a refused client gets and that the route
// needs no login token. The app has global interceptors, and an @Sse route
// behaves differently under one: an async handler that throws reaches the client
// as an open 200 stream. So this one has an interceptor too.
describe('GET agent/tasks/:taskId/stream/:ticket', () => {
  const taskManagement = {
    acceptsStreamTicket: jest.fn(),
    getLocalTask: jest.fn(),
  };
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AgentStreamController],
      providers: [
        { provide: TaskManagementService, useValue: taskManagement },
        {
          provide: LoggerService,
          useValue: { log: jest.fn(), warn: jest.fn() },
        },
      ],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalInterceptors({
      intercept: (_context, next) => next.handle(),
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('is a 404 for a ticket that is not accepted', async () => {
    taskManagement.acceptsStreamTicket.mockResolvedValue(false);

    const response = await request(app.getHttpServer()).get(
      '/agent/tasks/task-1/stream/wrong',
    );

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ statusCode: 404 });
    expect(taskManagement.acceptsStreamTicket).toHaveBeenCalledWith(
      'task-1',
      'wrong',
    );
    expect(taskManagement.getLocalTask).not.toHaveBeenCalled();
  });

  it('answers a task that is not running here the same way, for now', async () => {
    taskManagement.acceptsStreamTicket.mockResolvedValue(true);
    taskManagement.getLocalTask.mockReturnValue(undefined);

    const rejected = await request(app.getHttpServer()).get(
      '/agent/tasks/task-1/stream/ticket',
    );
    taskManagement.acceptsStreamTicket.mockResolvedValue(false);
    const unknown = await request(app.getHttpServer()).get(
      '/agent/tasks/task-1/stream/ticket',
    );

    expect(rejected.status).toBe(404);
    expect(rejected.body).toEqual(unknown.body);
  });

  it('streams the events of a local task to a client with no Authorization header', async () => {
    const stream = new TaskEventStream();
    stream.next(JSON.stringify({ event: 'a', data: {} }));
    stream.next(JSON.stringify({ event: 'b', data: {} }));
    stream.complete();
    taskManagement.acceptsStreamTicket.mockResolvedValue(true);
    taskManagement.getLocalTask.mockReturnValue({ stream });

    const response = await request(app.getHttpServer())
      .get('/agent/tasks/task-1/stream/ticket?after=1')
      .buffer(true)
      .parse((res, callback) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => callback(null, text));
      });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.body).toContain('id: 2');
    expect(response.body).toContain('"event":"b"');
    expect(response.body).not.toContain('"event":"a"');
  });
});
