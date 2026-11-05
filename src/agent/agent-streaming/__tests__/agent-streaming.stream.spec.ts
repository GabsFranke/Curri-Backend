import type { MessageEvent as SseMessage } from '@nestjs/common';
import { AgentStreamController } from '../agent-stream.controller';
import { TaskEventStream } from '../../../task-management/task-event-stream';

describe('task event stream', () => {
  const logger = { log: jest.fn(), debug: jest.fn(), warn: jest.fn() };
  let task: { stream: TaskEventStream };
  let controller: AgentStreamController;
  let received: SseMessage[];

  const connect = (after?: string, headers: Record<string, string> = {}) =>
    controller.stream({ on: jest.fn(), headers } as never, 'task-1', after);
  const open = async (after?: string, headers: Record<string, string> = {}) =>
    (await connect(after, headers)).subscribe((message) =>
      received.push(message),
    );

  const ids = () => received.map((m) => m.id);
  const events = () =>
    received.map(
      (m) => (JSON.parse(m.data as string) as { event: string }).event,
    );

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    task = { stream: new TaskEventStream() };
    received = [];
    controller = new AgentStreamController(
      logger as never,
      {
        getLocalTask: () => task,
      } as never,
      { tail: jest.fn() } as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const emit = (event: string) =>
    task.stream.next(JSON.stringify({ event, data: {} }));

  it('gives every event the next id, in emit order, from 1', async () => {
    await open();
    emit('a');
    emit('b');
    emit('c');

    expect(ids()).toEqual(['1', '2', '3']);
    expect(events()).toEqual(['a', 'b', 'c']);
  });

  it('replays what a late client missed, then follows the live events', async () => {
    emit('a');
    emit('b');

    await open();
    emit('c');

    expect(ids()).toEqual(['1', '2', '3']);
  });

  it('replays only the events after `after`', async () => {
    emit('a');
    emit('b');
    emit('c');

    await open('2');
    emit('d');

    expect(ids()).toEqual(['3', '4']);
    expect(events()).toEqual(['c', 'd']);
  });

  it('reads the position from Last-Event-ID when `after` is not given', async () => {
    emit('a');
    emit('b');

    await open(undefined, { 'last-event-id': '1' });

    expect(ids()).toEqual(['2']);
  });

  it.each(['abc', '-4', '0', ''])(
    'replays everything for the position %p',
    async (after) => {
      emit('a');
      emit('b');

      await open(after);

      expect(ids()).toEqual(['1', '2']);
    },
  );

  it('keeps the ids of the first connection on a second one', async () => {
    const first = await open();
    emit('a');
    emit('b');
    first.unsubscribe();
    emit('c');

    await open('2');

    expect(ids()).toEqual(['1', '2', '3']);
  });

  it('sends a ping every 15 seconds that repeats the last id', async () => {
    await open();
    jest.advanceTimersByTime(14_999);
    expect(received).toHaveLength(0);

    jest.advanceTimersByTime(1);
    emit('a');
    jest.advanceTimersByTime(15_000);

    expect(events()).toEqual(['ping', 'a', 'ping']);
    expect(ids()).toEqual(['0', '1', '1']);
    expect(JSON.parse(received[0].data as string)).toEqual({
      event: 'ping',
      data: {},
    });
  });

  it('starts the ping ids at the position the client resumed from', async () => {
    emit('a');
    emit('b');
    await open('2');

    jest.advanceTimersByTime(15_000);

    expect(ids()).toEqual(['2']);
  });

  it('stops the ping when the client leaves', async () => {
    const connection = await open();
    connection.unsubscribe();

    jest.advanceTimersByTime(60_000);

    expect(received).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('stops the ping when the task stream completes', async () => {
    let completed = false;
    (await connect()).subscribe({ complete: () => (completed = true) });

    task.stream.complete();
    jest.advanceTimersByTime(60_000);

    expect(completed).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('replays the log and completes for a client that connects after the end', async () => {
    emit('a');
    task.stream.complete();
    let completed = false;
    (await connect()).subscribe({
      next: (message) => received.push(message),
      complete: () => (completed = true),
    });

    expect(ids()).toEqual(['1']);
    expect(completed).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('passes the failure of the task on to the client', async () => {
    let failure: unknown;
    (await connect()).subscribe({
      error: (error: unknown) => (failure = error),
    });

    task.stream.error(new Error('boom'));

    expect(failure).toEqual(new Error('boom'));
    expect(jest.getTimerCount()).toBe(0);
  });
});
