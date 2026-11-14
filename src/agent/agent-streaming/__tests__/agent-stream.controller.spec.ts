import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Observable, of } from 'rxjs';
import request from 'supertest';
import { AgentStreamController } from '../agent-stream.controller';
import { TaskManagementService } from '../../../task-management/task-management.service';
import { TaskEventStream } from '../../../task-management/task-event-stream';
import { TaskEventLogService } from '../../../task-management/task-event-log.service';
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
  const eventLog = { tail: jest.fn() };
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AgentStreamController],
      providers: [
        { provide: TaskManagementService, useValue: taskManagement },
        { provide: TaskEventLogService, useValue: eventLog },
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

  const readStream = (url: string, headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .get(url)
      .set(headers)
      .buffer(true)
      .parse((res, callback) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (text += chunk));
        res.on('end', () => callback(null, text));
      });

  it('is a 404 for a ticket that is not accepted', async () => {
    taskManagement.acceptsStreamTicket.mockResolvedValue(false);

    const response = await request(app.getHttpServer()).get(
      '/agent/tasks/task-1/stream/wrong',
    );

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'TASK_NOT_FOUND' });
    expect(taskManagement.acceptsStreamTicket).toHaveBeenCalledWith(
      'task-1',
      'wrong',
    );
    expect(taskManagement.getLocalTask).not.toHaveBeenCalled();
  });

  it('streams a task that is not running here from the event log, from the id after `after`', async () => {
    taskManagement.acceptsStreamTicket.mockResolvedValue(true);
    taskManagement.getLocalTask.mockReturnValue(undefined);
    eventLog.tail.mockReturnValue(
      of(
        { id: 4, data: JSON.stringify({ event: 'd', data: {} }) },
        { id: 5, data: JSON.stringify({ event: 'e', data: {} }) },
      ),
    );

    const response = await readStream(
      '/agent/tasks/task-1/stream/ticket?after=3',
    );

    expect(response.status).toBe(200);
    expect(eventLog.tail).toHaveBeenCalledWith('task-1', 3);
    expect(response.body).toContain('id: 4');
    expect(response.body).toContain('id: 5');
    expect(response.body).toContain('"event":"e"');
  });

  it('reads `Last-Event-ID` for the event log too, and ends the stream when the tail ends', async () => {
    taskManagement.acceptsStreamTicket.mockResolvedValue(true);
    taskManagement.getLocalTask.mockReturnValue(undefined);
    eventLog.tail.mockReturnValue(
      new Observable((subscriber) => subscriber.complete()),
    );

    const response = await readStream('/agent/tasks/task-1/stream/ticket', {
      'Last-Event-ID': '7',
    });

    expect(response.status).toBe(200);
    expect(eventLog.tail).toHaveBeenCalledWith('task-1', 7);
  });

  it('streams the events of a local task to a client with no Authorization header', async () => {
    const stream = new TaskEventStream();
    stream.next(JSON.stringify({ event: 'a', data: {} }));
    stream.next(JSON.stringify({ event: 'b', data: {} }));
    stream.complete();
    taskManagement.acceptsStreamTicket.mockResolvedValue(true);
    taskManagement.getLocalTask.mockReturnValue({ stream });

    const response = await readStream(
      '/agent/tasks/task-1/stream/ticket?after=1',
    );

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.body).toContain('id: 2');
    expect(response.body).toContain('"event":"b"');
    expect(response.body).not.toContain('"event":"a"');
  });
});
