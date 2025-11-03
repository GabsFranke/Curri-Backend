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

export const elegant_corporate_executiveData = {
  seed_key: 'elegant-corporate-executive',
  name: 'Elegant Corporate Executive',
  description: 'A sophisticated template that combines elegant design principles with corporate professionalism. Features premium typography, refined spacing, and strategic use of color to project leadership qualities and refined taste. Perfect for executives, senior professionals, and those seeking positions in prestigious corporate environments.',
  styleIds: [
  "elegant",
  "corporate"
],
  html_template: templateHtml,
  style_variables: styleVariables,
  base_css: stylesCss,
  is_public: false,
};
