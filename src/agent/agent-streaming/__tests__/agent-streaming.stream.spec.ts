import type { MessageEvent as SseMessage } from '@nestjs/common';
import { AgentStreamingController } from '../agent-streaming.controller';
import { TaskEventStream } from '../../../task-management/task-event-stream';

describe('task event stream', () => {
  const logger = { log: jest.fn(), debug: jest.fn(), warn: jest.fn() };
  let task: { stream: TaskEventStream };
  let controller: AgentStreamingController;
  let received: SseMessage[];

  const open = (after?: string, headers: Record<string, string> = {}) =>
    controller
      .stream({ on: jest.fn(), headers } as never, 'task-1', 'token', after)
      .subscribe((message) => received.push(message));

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
    const noop = {} as never;
    controller = new AgentStreamingController(
      logger as never,
      noop,
      noop,
      { getTask: () => task } as never,
      noop,
      noop,
      noop,
      noop,
      noop,
      noop,
      noop,
      noop,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const emit = (event: string) =>
    task.stream.next(JSON.stringify({ event, data: {} }));

  it('gives every event the next id, in emit order, from 1', () => {
    open();
    emit('a');
    emit('b');
    emit('c');

    expect(ids()).toEqual(['1', '2', '3']);
    expect(events()).toEqual(['a', 'b', 'c']);
  });

  it('replays what a late client missed, then follows the live events', () => {
    emit('a');
    emit('b');

    open();
    emit('c');

    expect(ids()).toEqual(['1', '2', '3']);
  });

  it('replays only the events after `after`', () => {
    emit('a');
    emit('b');
    emit('c');

    open('2');
    emit('d');

    expect(ids()).toEqual(['3', '4']);
    expect(events()).toEqual(['c', 'd']);
  });

  it('reads the position from Last-Event-ID when `after` is not given', () => {
    emit('a');
    emit('b');

    open(undefined, { 'last-event-id': '1' });

    expect(ids()).toEqual(['2']);
  });

  it.each(['abc', '-4', '0', ''])(
    'replays everything for the position %p',
    (after) => {
      emit('a');
      emit('b');

      open(after);

      expect(ids()).toEqual(['1', '2']);
    },
  );

  it('keeps the ids of the first connection on a second one', () => {
    const first = open();
    emit('a');
    emit('b');
    first.unsubscribe();
    emit('c');

    open('2');

    expect(ids()).toEqual(['1', '2', '3']);
  });

  it('sends a ping every 15 seconds that repeats the last id', () => {
    open();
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

  it('starts the ping ids at the position the client resumed from', () => {
    emit('a');
    emit('b');
    open('2');

    jest.advanceTimersByTime(15_000);

    expect(ids()).toEqual(['2']);
  });

  it('stops the ping when the client leaves', () => {
    const connection = open();
    connection.unsubscribe();

    jest.advanceTimersByTime(60_000);

    expect(received).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('stops the ping when the task stream completes', () => {
    let completed = false;
    controller
      .stream({ on: jest.fn(), headers: {} } as never, 'task-1', 'token')
      .subscribe({ complete: () => (completed = true) });

    task.stream.complete();
    jest.advanceTimersByTime(60_000);

    expect(completed).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('replays the log and completes for a client that connects after the end', () => {
    emit('a');
    task.stream.complete();
    let completed = false;
    controller
      .stream({ on: jest.fn(), headers: {} } as never, 'task-1', 'token')
      .subscribe({
        next: (message) => received.push(message),
        complete: () => (completed = true),
      });

    expect(ids()).toEqual(['1']);
    expect(completed).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('passes the failure of the task on to the client', () => {
    let failure: unknown;
    controller
      .stream({ on: jest.fn(), headers: {} } as never, 'task-1', 'token')
      .subscribe({ error: (error: unknown) => (failure = error) });

    task.stream.error(new Error('boom'));

    expect(failure).toEqual(new Error('boom'));
    expect(jest.getTimerCount()).toBe(0);
  });
});
