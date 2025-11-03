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

export const classic_columnarData = {
  seed_key: 'classic-columnar',
  name: 'Classic Columnar',
  description: 'A professional CV template with a classic two-column layout, featuring a prominent header for the name and title, and a clear vertical separation between section titles and content. Inspired by the user\'s provided image.',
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
