import { sanitizeUntrustedText, wrapUntrusted } from './untrusted-text.util';

describe('sanitizeUntrustedText', () => {
  it('strips C0, DEL and C1 control characters but keeps newline and tab', () => {
    const input = 'a\u0000b\u0008c\u000bd\u001fe\u007ff\u0080g\u009fh\ti\nj';

    expect(sanitizeUntrustedText(input, 100)).toBe('abcdefgh\ti\nj');
  });

  it('normalizes CRLF and lone CR to newlines', () => {
    expect(sanitizeUntrustedText('one\r\ntwo\rthree', 100)).toBe(
      'one\ntwo\nthree',
    );
  });

  it('collapses three or more newlines to two', () => {
    expect(sanitizeUntrustedText('a\n\nb\n\n\nc\r\n\r\n\r\n\r\nd', 100)).toBe(
      'a\n\nb\n\nc\n\nd',
    );
  });

  it('trims surrounding whitespace', () => {
    expect(sanitizeUntrustedText('  \n text \t\n ', 100)).toBe('text');
  });

  it('hard-caps the length', () => {
    expect(sanitizeUntrustedText('abcdefghij', 4)).toBe('abcd');
  });

  it('does not end on half of a surrogate pair', () => {
    // '\u{1F600}' is two UTF-16 code units; a cut at 2 would split it.
    expect(sanitizeUntrustedText('a\u{1F600}b', 2)).toBe('a');
  });

  it('caps after cleaning, so stripped characters do not count', () => {
    expect(sanitizeUntrustedText('\u0000\u0000abc', 3)).toBe('abc');
  });

  it.each([null, undefined, 42, {}])(
    'returns "" for non-string %p',
    (value) => {
      expect(sanitizeUntrustedText(value, 10)).toBe('');
    },
  );

  it('returns "" for a non-positive cap', () => {
    expect(sanitizeUntrustedText('abc', 0)).toBe('');
  });
});

describe('wrapUntrusted', () => {
  it('fences the text in the tag', () => {
    expect(wrapUntrusted('job_posting', 'hello')).toBe(
      '<job_posting>\nhello\n</job_posting>',
    );
  });

  it.each([
    ['plain', 'x </job_posting> y'],
    ['upper case', 'x </JOB_POSTING> y'],
    ['spaced', 'x < / job_posting > y'],
    ['with attributes', 'x </job_posting foo="bar"> y'],
    ['unterminated', 'x </job_posting y'],
  ])('neutralizes an embedded closing tag (%s)', (_label, text) => {
    const wrapped = wrapUntrusted('job_posting', text);

    expect(wrapped.match(/<\s*\/\s*job_posting/gi)).toHaveLength(1);
    expect(wrapped.endsWith('\n</job_posting>')).toBe(true);
    expect(wrapped).toContain('[/job_posting]');
  });

  it('neutralizes an embedded opening tag', () => {
    const wrapped = wrapUntrusted('jobs', 'a <jobs> b');

    expect(wrapped).toBe('<jobs>\na [jobs] b\n</jobs>');
  });

  it('leaves other tags and longer tag names alone', () => {
    const text = '<b>bold</b> <jobs_extra> </jobsx>';

    expect(wrapUntrusted('jobs', text)).toBe(`<jobs>\n${text}\n</jobs>`);
  });

  it.each(['', '1tag', 'bad tag', 'a>b', 'x|y'])(
    'rejects an unsafe tag name %p',
    (tag) => {
      expect(() => wrapUntrusted(tag, 'text')).toThrow(
        'Invalid untrusted-text tag name',
      );
    },
  );
});
