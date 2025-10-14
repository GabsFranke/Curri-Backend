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

export const modernProfessionalV1Data = {
  seed_key: 'modern-professional-v1',
  name: 'Modern Professional V1',
  description:
    'A clean, modern template suitable for professionals in any field.',
  styleIds: ['modern'],
  html_template: templateHtml,
  style_variables: styleVariables,
  base_css: stylesCss,
  is_public: true,
};
