import { Observable, ReplaySubject, Subject } from 'rxjs';

/** One event of a task with its sequence id (the SSE `id`). */
export interface SequencedEvent {
  id: number;
  data: string;
}

/**
 * The events of one task. Every event gets the next id here, in the order it
 * is emitted, and is kept for the task's lifetime so a client that reconnects
 * can be sent only what it has not seen.
 */
export class TaskEventStream extends ReplaySubject<string> {
  private readonly log: SequencedEvent[] = [];
  private readonly live = new Subject<SequencedEvent>();
  private ended: { error?: unknown; failed: boolean } | undefined;

  constructor() {
    // The log below is the replay buffer
    super(1);
  }

  override next(data: string): void {
    if (this.ended) {
      return;
    }
    const event = { id: this.log.length + 1, data };
    this.log.push(event);
    super.next(data);
    this.live.next(event);
  }

  override complete(): void {
    if (!this.ended) {
      this.ended = { failed: false };
      this.live.complete();
    }
    super.complete();
  }

  override error(error: unknown): void {
    if (!this.ended) {
      this.ended = { error, failed: true };
      this.live.error(error);
    }
    super.error(error);
  }

  /** The id of the last event, 0 before the first. */
  get lastId(): number {
    return this.log.length;
  }

  get hasEnded(): boolean {
    return this.ended !== undefined;
  }

  /** The data of the events with ids `first` to `last`. */
  dataBetween(first: number, last: number): string[] {
    return this.log.slice(first - 1, last).map((event) => event.data);
  }

  /** The events with an id above `after`, then the live ones, until the task ends. */
  events(after = 0): Observable<SequencedEvent> {
    return new Observable<SequencedEvent>((subscriber) => {
      // Replay and subscribe in one synchronous step, so no event falls between
      for (const event of this.log) {
        if (event.id > after) {
          subscriber.next(event);
        }
      }
      if (this.ended) {
        if (this.ended.failed) {
          subscriber.error(this.ended.error);
        } else {
          subscriber.complete();
        }
        return undefined;
      }
      return this.live.subscribe(subscriber);
    });
  }
}
