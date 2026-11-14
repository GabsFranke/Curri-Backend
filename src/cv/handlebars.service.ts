import { Injectable } from '@nestjs/common';
import * as Handlebars from 'handlebars';
import { LoggerService } from '../logger/logger.service';
import { CvPreviewContentType } from '../agent/schemas/cv-preview-content.schema';
import { sanitizeRenderedHtml } from './template-safety';
import { cvDateLocale, cvWord, isCvWordKey } from './cv-language';

interface SkillCategory {
  category_name: string;
  skill_list: string[];
}

// Sections that keep their place in a template run whatever the CV's
// section_order says (the header stays where the template puts it).
const PINNED_SECTIONS = ['about_me'];

// What one render may do. Handlebars runs on the server's only thread, so a
// template that loops without end would hold every other request. These sit
// far above a real CV on every seed (a long one reaches 218 iterations and
// 210 KB of counted output) and low enough to stop in tens of milliseconds.
export const MAX_RENDER_ITERATIONS = 5000;
/** Each value counts as it is escaped, and a loop's output once for each loop it sits in. */
export const MAX_RENDER_COUNTED_OUTPUT = 4 * 1024 * 1024;
/** The page before it is sanitized. */
export const MAX_RENDER_OUTPUT = 1024 * 1024;

export class RenderLimitError extends Error {
  constructor() {
    super(
      'This page does too much work to render: its loops run too many times or produce too much HTML. Simplify the template or shorten the content.',
    );
    this.name = 'RenderLimitError';
  }
}

// The built-in is kept once, so a second HandlebarsService never wraps our own.
const builtinEach = Handlebars.helpers.each;

// The language of the CV being rendered, from the root of its data
function cvLanguageOf(options?: Handlebars.HelperOptions): string | null {
  const data = options?.data as
    { root?: { cv_language?: unknown } } | undefined;
  const language = data?.root?.cv_language;
  return typeof language === 'string' ? language : null;
}

// Set only while compile() runs, which is synchronous, so one render can not
// see another's count. Other users of Handlebars (emails) get the plain built-in.
let budget: { iterations: number; output: number } | null = null;

function limitedEach(
  this: unknown,
  context: unknown,
  options?: Handlebars.HelperOptions,
): unknown {
  if (!budget || !options?.fn) {
    return builtinEach.call(this, context, options) as unknown;
  }
  const used = budget;
  const fn = options.fn;
  const counted = function (
    item: unknown,
    itemOptions?: Handlebars.RuntimeOptions,
  ) {
    if (++used.iterations > MAX_RENDER_ITERATIONS) throw new RenderLimitError();
    const html: string = fn(item, itemOptions);
    used.output += html.length;
    if (used.output > MAX_RENDER_COUNTED_OUTPUT) throw new RenderLimitError();
    return html;
  };
  Object.assign(counted, fn);
  return builtinEach.call(this, context, {
    ...options,
    fn: counted,
  }) as unknown;
}

// Escaping a value allocates a new string, so 500 plain {{value}} over one huge
// string took 3.6 s and 1.1 GB with no loop to count them. Every expression
// escapes through this one function, which the runtime reads from Utils when a
// template starts. Handlebars offers no hook for it: a test in
// render-limits.spec.ts fails if an upgrade stops this taking effect.
const handlebarsUtils = Handlebars.Utils as unknown as {
  escapeExpression: (value: unknown) => string;
};
const builtinEscape = handlebarsUtils.escapeExpression;
handlebarsUtils.escapeExpression = (value) => {
  const escaped = builtinEscape(value);
  if (budget) {
    budget.output += escaped.length;
    if (budget.output > MAX_RENDER_COUNTED_OUTPUT) throw new RenderLimitError();
  }
  return escaped;
};

// Parsing is the slow part of a render and the same sources come back on every
// edit, so compiled functions are kept (least recently used).
const MAX_COMPILED = 200;
const compiled = new Map<string, HandlebarsTemplateDelegate>();

@Injectable()
export class HandlebarsService {
  private readonly logger = new LoggerService();

  constructor() {
    this.registerHandlebarsHelpers();
  }

  private registerHandlebarsHelpers() {
    // One date: "2023" gives "2023", "2023-06" gives "June 2023", "present"
    // gives "Present". Two dates give a range, "January 2020 - Present". The
    // zone is UTC so a date never shifts with the server's timezone. The
    // language is the CV's (cv_language in the data): "2023-06" in Spanish
    // gives "junio de 2023" and "present" gives "Actualidad". No language, or
    // English, keeps the en-US format.
    const formatDatePart = (
      dateString: string,
      language: string | null,
    ): string => {
      try {
        // Handle special cases first
        if (dateString.toLowerCase() === 'present') {
          return cvWord(language, 'present');
        }
        const locale = cvDateLocale(language) ?? 'en-US';

        // Handle year-only strings (e.g., "2023")
        if (/^\d{4}$/.test(dateString)) {
          const yearDateObj = new Date(`${dateString}-01-02`);
          if (isNaN(yearDateObj.getTime())) {
            return dateString; // Return original if it's not a valid year
          }
          return yearDateObj.toLocaleDateString(locale, {
            year: 'numeric',
            timeZone: 'UTC',
          });
        }

        // Handle full date strings (e.g., "2023-01-15", "2023-06")
        const dateObj = new Date(dateString);
        if (isNaN(dateObj.getTime())) {
          return dateString; // Return original if it's not a valid date
        }

        return dateObj.toLocaleDateString(locale, {
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC',
        });
      } catch (e) {
        this.logger.warn(
          `Handlebars 'formatDate' helper caught an error: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
        return dateString;
      }
    };

    // Handlebars passes the options object last: what comes before it is the
    // start date and, when there is one, the end date.
    Handlebars.registerHelper('formatDate', (...args: unknown[]) => {
      const options = args.pop() as Handlebars.HelperOptions | undefined;
      const [dateString, endDateString] = args;
      if (typeof dateString !== 'string' || !dateString) {
        return '';
      }
      const language = cvLanguageOf(options);
      const start = formatDatePart(dateString, language);
      if (typeof endDateString === 'string' && endDateString) {
        return `${start} - ${formatDatePart(endDateString, language)}`;
      }
      return start;
    });

    // One word a template prints, in the CV's language: {{cvText "to"}}. A key
    // it does not have prints nothing.
    Handlebars.registerHelper(
      'cvText',
      (key: unknown, options?: Handlebars.HelperOptions) => {
        if (!isCvWordKey(key)) return '';
        return cvWord(cvLanguageOf(options), key);
      },
    );

    Handlebars.registerHelper('each', limitedEach);

    Handlebars.registerHelper('eq', (a, b) => {
      return a === b;
    });

    Handlebars.registerHelper('or', (...args) => {
      args.pop(); // Remove options if present
      return args.some(Boolean);
    });

    Handlebars.registerHelper('not', (arg) => {
      return !arg;
    });

    Handlebars.registerHelper('and', (...args) => {
      args.pop(); // Remove options if present
      return args.every(Boolean);
    });

    Handlebars.registerHelper('toLowerCase', (str) => {
      return typeof str === 'string' ? str.toLowerCase() : '';
    });
    Handlebars.registerHelper(
      'ifHasTechnicalSkills',
      function (
        this: CvPreviewContentType,
        categorizedSkills: SkillCategory[],
        options: Handlebars.HelperOptions,
      ) {
        if (!Array.isArray(categorizedSkills)) {
          return options.inverse(this);
        }
        const hasTechSkills = categorizedSkills.some(
          (category) =>
            category &&
            typeof category.category_name === 'string' &&
            category.category_name.toLowerCase() !== 'soft skills' &&
            Array.isArray(category.skill_list) &&
            category.skill_list.length > 0,
        );
        if (hasTechSkills) {
          return options.fn(this);
        } else {
          return options.inverse(this);
        }
      },
    );
    Handlebars.registerHelper(
      'render_section',
      function (
        this: { section_visibility?: Record<string, boolean> },
        sectionKey: string,
        options: Handlebars.HelperOptions,
      ) {
        const sectionVisibility = this.section_visibility;
        const isVisible = sectionVisibility
          ? sectionVisibility[sectionKey] === true
          : false;

        if (!isVisible) {
          return options.inverse(this);
        }

        // Check if section has content
        const context = this as Record<string, unknown>;
        let sectionData = context[sectionKey];
        // A photo alone is not content: an empty about_me stays hidden
        if (
          sectionKey === 'about_me' &&
          typeof sectionData === 'object' &&
          sectionData !== null &&
          !Array.isArray(sectionData)
        ) {
          sectionData = Object.fromEntries(
            Object.entries(sectionData).filter(([key]) => key !== 'photo'),
          );
        }

        const hasContent = (data: unknown): boolean => {
          if (data == null) return false;
          if (typeof data === 'string') return data.trim().length > 0;
          if (typeof data === 'number' || typeof data === 'boolean')
            return true;
          if (Array.isArray(data)) {
            return data.length > 0 && data.some((item) => hasContent(item));
          }
          if (typeof data === 'object') {
            return Object.values(data).some((value) => hasContent(value));
          }
          return false;
        };

        if (hasContent(sectionData)) {
          return options.fn(this);
        } else {
          return options.inverse(this);
        }
      },
    );
    // A run of sections in a template column, in the CV's section_order:
    // the listed sections first, in that order, then the others in the
    // template's order. Each item names the inline partial composition made
    // for that section (TemplateCompositionService): suffixed with the run's
    // index when the call passes one, so two runs never share a partial.
    Handlebars.registerHelper(
      'ordered_sections',
      (keys: string, ...rest: unknown[]) => {
        const options = rest[rest.length - 1] as Handlebars.HelperOptions;
        const suffix = rest.length > 1 ? `_${String(rest[0])}` : '';
        const run = String(keys).split(',');
        const root = (options.data as { root?: { section_order?: unknown } })
          ?.root;
        const order = Array.isArray(root?.section_order)
          ? (root.section_order as unknown[])
          : [];
        const movable = run.filter((key) => !PINNED_SECTIONS.includes(key));
        const movableSet = new Set(movable);
        const listed = new Set<string>();
        for (const key of order) {
          if (typeof key === 'string' && movableSet.has(key)) listed.add(key);
        }
        const ordered = [
          ...listed,
          ...movable.filter((key) => !listed.has(key)),
        ];
        // Pinned sections keep their place in the run, the others fill the rest.
        return run
          .map((key) =>
            PINNED_SECTIONS.includes(key) ? key : (ordered.shift() as string),
          )
          .map((key) => ({ key, partial: `cv_section_${key}${suffix}` }));
      },
    );
    Handlebars.registerHelper(
      'findByProperty',
      function (
        array: unknown[],
        propertyName: string,
        valueToMatch: string,
      ): unknown {
        if (
          !Array.isArray(array) ||
          typeof propertyName !== 'string' ||
          typeof valueToMatch !== 'string'
        ) {
          return undefined;
        }

        // Find the first element that matches the property value (case-insensitive)
        for (let i = 0; i < array.length; i++) {
          const item = array[i];
          if (item && typeof item === 'object' && propertyName in item) {
            const propertyValue = (item as Record<string, unknown>)[
              propertyName
            ];
            if (
              typeof propertyValue === 'string' &&
              propertyValue.toLowerCase() === valueToMatch.toLowerCase()
            ) {
              return item;
            }
          }
        }

        return undefined;
      },
    );
    Handlebars.registerHelper(
      'joinArray',
      (
        array: unknown[],
        tagName: string,
        classNames: string,
        separator: string,
        basePath: string,
      ): Handlebars.SafeString => {
        if (!Array.isArray(array) || array.length === 0) {
          return new Handlebars.SafeString('');
        }

        if (typeof tagName !== 'string' || !tagName) {
          throw new Error('joinArray: tagName must be a non-empty string');
        }

        if (typeof classNames !== 'string') {
          throw new Error('joinArray: classNames must be a string');
        }

        if (typeof separator !== 'string') {
          throw new Error('joinArray: separator must be a string');
        }

        if (typeof basePath !== 'string') {
          throw new Error('joinArray: basePath must be a string');
        }

        const result = array
          .map((item, index) => {
            const isPrimitive =
              typeof item === 'string' ||
              typeof item === 'number' ||
              typeof item === 'boolean';
            const content =
              item != null
                ? isPrimitive
                  ? String(item)
                  : JSON.stringify(item)
                : '';
            const escapedContent = Handlebars.escapeExpression(content);
            const classAttr = classNames ? ` class="${classNames}"` : '';
            const dataPath = `${basePath}.${index}`;

            return `<${tagName}${classAttr} data-editable data-path="${dataPath}">${escapedContent}</${tagName}>${separator}`;
          })
          .join('');

        // Remove final separator if it exists
        const finalResult = separator
          ? result.slice(0, -separator.length)
          : result;

        return new Handlebars.SafeString(finalResult);
      },
    );
    this.logger.log('Handlebars helpers registered.');
  }

  // Every server render goes through here, so the output is sanitized here
  compile(template: string, data: unknown): string {
    let compiledTemplate = compiled.get(template);
    if (compiledTemplate) {
      compiled.delete(template);
    } else {
      compiledTemplate = Handlebars.compile(template);
      if (compiled.size >= MAX_COMPILED) {
        compiled.delete(compiled.keys().next().value as string);
      }
    }
    compiled.set(template, compiledTemplate);
    budget = { iterations: 0, output: 0 };
    let raw: string;
    try {
      raw = compiledTemplate(data);
    } finally {
      budget = null;
    }
    if (raw.length > MAX_RENDER_OUTPUT) throw new RenderLimitError();
    return sanitizeRenderedHtml(raw);
  }
}
