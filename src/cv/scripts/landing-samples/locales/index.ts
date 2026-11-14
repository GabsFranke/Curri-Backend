import type { LandingLocaleText } from '../samples';
import { DE } from './de';
import { ES } from './es';
import { FR } from './fr';
import { IT } from './it';
import { PT } from './pt';

/** The text of the sample for each language but English, by locale and then persona id. */
export const LANDING_LOCALE_TEXT: Record<
  string,
  Record<string, LandingLocaleText>
> = { es: ES, pt: PT, fr: FR, de: DE, it: IT };
