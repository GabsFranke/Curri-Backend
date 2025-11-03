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

export const ats_corporateData = {
  seed_key: 'ats-corporate',
  name: 'ATS Corporate',
  description: 'A professional and clean template optimized for Applicant Tracking Systems (ATS) while maintaining a strong corporate aesthetic. It features a clear, single-column layout, standard fonts, and distinct sections for excellent readability by both machines and humans.',
  styleIds: [
  "corporate",
  "ats"
],
  html_template: templateHtml,
  style_variables: styleVariables,
  base_css: stylesCss,
  is_public: false,
};
