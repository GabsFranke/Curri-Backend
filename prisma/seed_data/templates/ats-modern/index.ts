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

export const ats_modernData = {
  seed_key: 'ats-modern',
  name: 'ATS Modern',
  description: 'A clean, modern template optimized for Applicant Tracking Systems (ATS), ensuring readability for both humans and machines.',
  styleIds: [
  "modern",
  "ats"
],
  html_template: templateHtml,
  style_variables: styleVariables,
  base_css: stylesCss,
  is_public: false,
};
