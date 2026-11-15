/** Where a post's image is served: the frontend rewrites this path to the image redirect. */
export function blogImageUrl(slug: string, file: string): string {
  return `/blog/images/${slug}/${file}`;
}

/** The page of a post on the frontend. */
export function blogPostUrl(slug: string): string {
  return `/blog/${slug}`;
}

/** A translation's page on the site, in the language's prefix. */
export function blogTranslationUrl(slug: string, language: string): string {
  return `https://curri-ai.com/${language}/blog/${slug}`;
}

const IMAGE_FILE = '[a-z0-9][a-z0-9._-]*\\.(?:png|jpe?g|webp)';

/** A fenced block or a code span: matched first, so code is left as written. */
const CODE = '(```[\\s\\S]*?```|~~~[\\s\\S]*?~~~|`[^`\\n]+`)';

/**
 * Code, then the target of an inline link or image (`](images/a.png` or
 * `](<images/a.png>`) and of a reference definition (`[id]: images/a.png`).
 */
const CODE_OR_IMAGE_TARGET = new RegExp(
  [
    CODE,
    `(\\]\\(\\s*<?)images\\/(${IMAGE_FILE})(?=>?(?:\\s|\\)))`,
    `(^ {0,3}\\[[^\\]\\n]+\\]:[ \\t]*<?)images\\/(${IMAGE_FILE})(?=>?(?:\\s|$))`,
  ].join('|'),
  'gm',
);

/**
 * Code, then a link, image or reference definition target that starts
 * with `images/` or `./images/`: after the rewrite, one it could not serve
 * (`./images/a.png`, `images/a.png?v=1`, `images/A.png`).
 */
const CODE_OR_LOCAL_TARGET = new RegExp(
  [
    CODE,
    '\\]\\(\\s*<?((?:\\.\\/)?images\\/[^\\s)>]*)',
    '^ {0,3}\\[[^\\]\\n]+\\]:[ \\t]*<?((?:\\.\\/)?images\\/[^\\s>]*)',
  ].join('|'),
  'gm',
);

/**
 * Points the `images/<file>` targets of a post's links and images at
 * {@link blogImageUrl}. Text that only mentions such a path, and code, is
 * not changed. Returns the files referenced, so the caller can check each
 * one was uploaded, and the `images/` or `./images/` targets it could not
 * rewrite (`unresolved`), so the caller can refuse a post that would show
 * a broken image.
 */
export function rewriteBlogImageRefs(
  markdown: string,
  slug: string,
): { markdown: string; files: string[]; unresolved: string[] } {
  const files = new Set<string>();
  const rewritten = markdown.replace(
    CODE_OR_IMAGE_TARGET,
    (
      match: string,
      code: string | undefined,
      inlinePrefix: string | undefined,
      inlineFile: string | undefined,
      definitionPrefix: string | undefined,
      definitionFile: string | undefined,
    ) => {
      const file = inlineFile ?? definitionFile;
      if (code !== undefined || file === undefined) {
        return match;
      }
      files.add(file);
      return `${inlinePrefix ?? definitionPrefix ?? ''}${blogImageUrl(slug, file)}`;
    },
  );
  const unresolved = [...rewritten.matchAll(CODE_OR_LOCAL_TARGET)].flatMap(
    (match) => match[2] ?? match[3] ?? [],
  );
  return { markdown: rewritten, files: [...files], unresolved };
}

/**
 * Code, then the target of a link, image or reference definition that
 * points at `/blog/images/<slug>/<file>`.
 */
const CODE_OR_SERVED_IMAGE_TARGET = new RegExp(
  [
    CODE,
    '\\]\\(\\s*<?/blog/images/([^/\\s)>]+)/([^\\s)>]*)',
    '^ {0,3}\\[[^\\]\\n]+\\]:[ \\t]*<?/blog/images/([^/\\s>]+)/([^\\s>]*)',
  ].join('|'),
  'gm',
);

/**
 * The `/blog/images/<slug>/<file>` targets of a post's links and images
 * (not those in code), so a translation's body can be checked against the
 * images of the post it translates.
 */
export function servedBlogImageRefs(
  markdown: string,
): { slug: string; file: string }[] {
  return [...markdown.matchAll(CODE_OR_SERVED_IMAGE_TARGET)].flatMap(
    (match) => {
      const slug = match[2] ?? match[4];
      const file = match[3] ?? match[5];
      return slug === undefined || file === undefined ? [] : [{ slug, file }];
    },
  );
}
