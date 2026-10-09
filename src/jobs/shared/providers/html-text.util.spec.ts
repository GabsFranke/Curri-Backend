import { htmlToText } from './html-text.util';

describe('htmlToText', () => {
  it('puts paragraphs and headings on lines of their own, a blank line apart', () => {
    expect(
      htmlToText(
        '<h3>Job Title</h3>Software Developer<h3>About</h3><p>We build <b>tools</b>.</p><p>Join us.</p>',
      ),
    ).toBe(
      'Job Title\n\nSoftware Developer\n\nAbout\n\nWe build tools.\n\nJoin us.',
    );
  });

  it('puts each list item on its own line, keeping paragraphs inside items', () => {
    expect(
      htmlToText(
        '<p>Requirements:</p><ul>\n<li><p><b>Go</b> and SQL</p></li>\n<li>Kubernetes</li><li></li></ul><p>Apply now</p>',
      ),
    ).toBe('Requirements:\n\n- Go and SQL\n- Kubernetes\n\nApply now');
  });

  it('starts nested lists on new lines', () => {
    expect(
      htmlToText('<ul><li>Backend<ul><li>Go</li><li>Rust</li></ul></li></ul>'),
    ).toBe('- Backend\n- Go\n- Rust');
  });

  it('decodes entities and collapses whitespace', () => {
    expect(
      htmlToText(
        '<p>R&amp;D&nbsp;team &#39;core&#39;  &lt;3\n\t &quot;x&quot;</p>',
      ),
    ).toBe('R&D team \'core\' <3 "x"');
  });

  it('puts each table row on a line, its cells apart by a space', () => {
    expect(
      htmlToText(
        '<table><tr><th>Role</th><th>Level</th></tr><tr><td>a</td><td>b</td></tr></table><p>After</p>',
      ),
    ).toBe('Role Level\na b\n\nAfter');
  });

  it('ends a line at <br>', () => {
    expect(htmlToText('Line one<br>Line two<br/>Line three')).toBe(
      'Line one\nLine two\nLine three',
    );
  });

  it('drops script and style content', () => {
    expect(
      htmlToText(
        '<style>p{color:red}</style><p>Visible</p><script>alert(1)</script>',
      ),
    ).toBe('Visible');
  });

  it('returns plain text unchanged and blank input as empty', () => {
    expect(htmlToText('Just text')).toBe('Just text');
    expect(htmlToText('')).toBe('');
    expect(htmlToText('   ')).toBe('');
    expect(htmlToText(undefined as unknown as string)).toBe('');
  });
});
