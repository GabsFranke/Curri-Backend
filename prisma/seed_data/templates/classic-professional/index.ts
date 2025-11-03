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

export const classic_professionalData = {
  seed_key: 'classic-professional',
  name: 'Classic Professional',
  description: 'A clean and professional CV template with a classic, single-column layout, with corrected comma logic.',
  styleIds: [
  "classic",
  "simple",
  "professional"
],
  html_template: templateHtml,
  style_variables: styleVariables,
  base_css: stylesCss,
  is_public: false,
};
