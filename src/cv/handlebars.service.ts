import { Injectable } from '@nestjs/common';
import * as Handlebars from 'handlebars';
import { LoggerService } from '../logger/logger.service';
import { CvPreviewContentType } from '../agent/schemas/cv-preview-content.schema';

interface SkillCategory {
  category_name: string;
  skill_list: string[];
}

@Injectable()
export class HandlebarsService {
  private readonly logger = new LoggerService();

  constructor() {
    this.logger.setPath('cv');
    this.registerHandlebarsHelpers();
  }

  private registerHandlebarsHelpers() {
    Handlebars.registerHelper('formatDate', (dateString, endDateString) => {
      if (typeof dateString !== 'string' || !dateString) {
        return '';
      }

      const formatDatePart = (datePart: string): string => {
        if (!datePart) return '';
        try {
          const dateObj = new Date(datePart);
          if (isNaN(dateObj.getTime())) {
            if (/^\d{4}$/.test(datePart)) {
              const yearDateObj = new Date(`${datePart}-01-02`);
              return yearDateObj.toLocaleDateString('en-US', {
                year: 'numeric',
              });
            }
            return datePart;
          }

          if (/^\d{4}$/.test(datePart)) {
            return dateObj.toLocaleDateString('en-US', { year: 'numeric' });
          }

          return dateObj.toLocaleDateString('en-US', {
            month: 'long',
            year: 'numeric',
          });
        } catch (e) {
          this.logger.warn(
            `Handlebars 'formatDate' helper caught an error: ${
              e instanceof Error ? e.message : String(e)
            }`,
          );
          return datePart;
        }
      };

      let output = formatDatePart(dateString);

      if (typeof endDateString === 'string' && endDateString) {
        if (endDateString.toLowerCase() === 'present') {
          output += ' – Present';
        } else {
          output += ' – ' + formatDatePart(endDateString);
        }
      }

      return output;
    });

    Handlebars.registerHelper('eq', (a, b) => {
      return a === b;
    });

    Handlebars.registerHelper('or', (...args) => {
      const options = args.pop();
      return args.some(Boolean);
    });

    Handlebars.registerHelper('not', (arg) => {
      return !arg;
    });

    Handlebars.registerHelper('and', (...args) => {
      const options = args.pop();
      return args.every(Boolean);
    });

    Handlebars.registerHelper('toLowerCase', (str) => {
      return typeof str === 'string' ? str.toLowerCase() : '';
    });
    Handlebars.registerHelper('joinArray', (array, separator) => {
      if (!Array.isArray(array)) return '';
      return array.join(typeof separator === 'string' ? separator : ', ');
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
            category.category_name.toLowerCase() !== 'soft skills' &&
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

        if (isVisible) {
          return options.fn(this);
        } else {
          return options.inverse(this);
        }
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
    this.logger.log('Handlebars helpers registered.');
  }

  compile(template: string, data: unknown): string {
    const compiledTemplate = Handlebars.compile(template);
    return compiledTemplate(data);
  }
}
