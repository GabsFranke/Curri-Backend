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
  name: 'Modern Professional V1',
  description:
    'A clean, modern template suitable for professionals in any field.',
  category_id: 'clxth9q8b0000123456789abc', // Example category ID
  html_template: templateHtml,
  style_variables: styleVariables,
  base_css: stylesCss,
  is_public: true,
  required_tier: 'FREE',
};
