import * as fs from 'fs';
import * as path from 'path';

const styleVariables = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'style-variables.json'), 'utf-8'),
);
const stylesCss = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf-8');
const templateHtml = fs.readFileSync(
  path.join(__dirname, 'template.html'),
  'utf-8',
);

export const modern_professionalData = {
  seed_key: 'modern-professional',
  name: 'Modern Professional',
  description: 'A modern, professional, and ATS-friendly template that uses a subtle navy blue color theme and a clean, single-column layout for excellent readability and parsing.',
  styleIds: [
  "clean",
  "modern",
  "ats"
],
  html_template: templateHtml,
  style_variables: styleVariables,
  base_css: stylesCss,
  is_public: false,
};
