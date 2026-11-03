import { serializePerKey } from './serialize-per-key.util';

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('serializePerKey', () => {
  it('runs same-key calls one after the other, in call order', async () => {
    const events: string[] = [];
    const job = (name: string) => async () => {
      events.push(`${name}:start`);
      await tick();
      events.push(`${name}:end`);
      return name;
    };

    const results = await Promise.all([
      serializePerKey('u1', job('a')),
      serializePerKey('u1', job('b')),
    ]);

    expect(results).toEqual(['a', 'b']);
    expect(events).toEqual(['a:start', 'a:end', 'b:start', 'b:end']);
  });

  it('does not make different keys wait for each other', async () => {
    const events: string[] = [];
    const job = (name: string) => async () => {
      events.push(`${name}:start`);
      await tick();
      events.push(`${name}:end`);
    };

    await Promise.all([
      serializePerKey('u1', job('a')),
      serializePerKey('u2', job('b')),
    ]);

    expect(events.slice(0, 2)).toEqual(['a:start', 'b:start']);
  });

  it('keeps going after a call fails and still reports that failure', async () => {
    const failing = serializePerKey('u1', () => Promise.reject(new Error('x')));
    const next = serializePerKey('u1', () => Promise.resolve('ok'));

    await expect(failing).rejects.toThrow('x');
    await expect(next).resolves.toBe('ok');
  });
});
