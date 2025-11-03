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

export const the_executiveData = {
  seed_key: 'the-executive',
  name: 'The Executive',
  description: 'A sophisticated template that balances corporate professionalism with creative flair.',
  styleIds: [
  "creative",
  "corporate"
],
  html_template: templateHtml,
  style_variables: styleVariables,
  base_css: stylesCss,
  is_public: false,
};
