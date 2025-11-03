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

export const classic_harmonyData = {
  seed_key: 'classic-harmony',
  name: 'Classic Harmony',
  description: 'A two-column CV template with a classic and elegant design, featuring a prominent header and distinct sections for professional and personal details. Inspired by the provided image.',
  styleIds: [
  "classic",
  "elegant"
],
  html_template: templateHtml,
  style_variables: styleVariables,
  base_css: stylesCss,
  is_public: false,
};
