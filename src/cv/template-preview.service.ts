import { Injectable, InternalServerErrorException } from '@nestjs/common';
import * as puppeteer from 'puppeteer';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../logger/logger.service';
import {
  StyleGenerationService,
  StyleVariables,
} from './style-generation.service';
import { TemplatesService } from './templates.service';
import { HandlebarsService } from './handlebars.service';

export const DEFAULT_PLACEHOLDER_DATA = {
  // About me section (matches PersonalDetails interface and {{#with about_me}} in templates)
  about_me: {
    full_name: 'Alexandra Rivera',
    target_job_title: 'Senior Full Stack Developer',
    email: 'alexandra.rivera@email.com',
    phone: '+1 (555) 234-5678',
    address: '2847 Oak Avenue, Seattle, WA 98101',
    linkedin_url: 'https://linkedin.com/in/alexandra-rivera',
    github_url: 'https://github.com/alexrivera',
    portfolio_url: 'https://alexrivera.dev',
    website_url: 'https://alexrivera.dev',
    // Links array for template compatibility (transforms URLs to template format)
    links: [
      { value: 'https://alexrivera.dev' },
      { value: 'https://linkedin.com/in/alexandra-rivera' },
      { value: 'https://github.com/alexrivera' },
    ],
  },

  // Professional summary
  summary:
    'Innovative and results-driven Full Stack Developer with 6+ years of experience designing and implementing scalable web applications. Expertise in modern JavaScript frameworks, cloud architecture, and agile development practices. Proven track record of leading cross-functional teams and delivering high-impact solutions that drive business growth and enhance user experience.',

  // Work experience (matches ExperienceItem interface)
  experience: [
    {
      id: 'exp-1',
      job_title: 'Senior Full Stack Developer',
      company_name: 'InnovateTech Solutions',
      location: 'Seattle, WA',
      start_date: '2021-03-01',
      end_date: 'Present',
      description:
        'Lead development of enterprise-level web applications serving 500K+ active users. Architect scalable microservices and implement modern DevOps practices.',
      highlights: [
        'Designed and implemented microservices architecture handling 2M+ daily API requests',
        'Led a team of 5 developers and established comprehensive code review processes',
        'Reduced application load times by 40% through performance optimization and caching strategies',
        'Implemented CI/CD pipelines reducing deployment time from 2 hours to 15 minutes',
        'Mentored 3 junior developers, contributing to their promotion to mid-level positions',
      ],
    },
    {
      id: 'exp-2',
      job_title: 'Full Stack Developer',
      company_name: 'CloudFirst Technologies',
      location: 'Portland, OR',
      start_date: '2019-06-01',
      end_date: '2021-02-28',
      description:
        'Developed and maintained multiple client-facing applications using React, Node.js, and cloud services. Collaborated with UX/UI teams to deliver exceptional user experiences.',
      highlights: [
        'Built responsive web applications serving 100K+ monthly active users',
        'Integrated third-party APIs and payment systems with 99.9% uptime',
        'Optimized database queries resulting in 50% faster page load times',
        'Implemented automated testing suites achieving 90% code coverage',
      ],
    },
    {
      id: 'exp-3',
      job_title: 'Frontend Developer',
      company_name: 'StartupHub Inc.',
      location: 'San Francisco, CA',
      start_date: '2018-01-01',
      end_date: '2019-05-31',
      description:
        'Focused on creating intuitive user interfaces and enhancing user experience for early-stage startup products. Worked closely with product managers and designers.',
      highlights: [
        'Developed pixel-perfect responsive interfaces using React and CSS3',
        'Implemented real-time features using WebSockets and Socket.io',
        'Collaborated with designers to create and maintain design system components',
      ],
    },
  ],

  // Projects (matches ProjectItem interface)
  projects: [
    {
      id: 'proj-1',
      project_name: 'EcoCommerce Platform',
      role: 'Technical Lead',
      project_url: 'https://ecocommerce-demo.com',
      repository_url: 'https://github.com/alexrivera/ecocommerce',
      start_date: '2022-01-01',
      end_date: '2022-08-31',
      description:
        'Built a sustainable e-commerce platform focusing on eco-friendly products with advanced filtering, real-time inventory management, and carbon footprint tracking.',
      technologies_used: [
        'React',
        'TypeScript',
        'Node.js',
        'PostgreSQL',
        'Redis',
        'AWS',
        'Stripe API',
      ],
      highlights: [
        'Implemented advanced product search and filtering with Elasticsearch',
        'Integrated carbon footprint calculator for all products',
        'Built real-time inventory synchronization across multiple warehouses',
        'Achieved 98% customer satisfaction rating',
      ],
    },
    {
      id: 'proj-2',
      project_name: 'DevTeam Collaboration Suite',
      role: 'Full Stack Developer',
      project_url: 'https://devteam-suite.com',
      repository_url: 'https://github.com/alexrivera/devteam-suite',
      start_date: '2021-05-01',
      end_date: '2021-11-30',
      description:
        'Comprehensive project management and collaboration tool designed specifically for software development teams, featuring real-time communication, code review workflows, and sprint planning.',
      technologies_used: [
        'Vue.js',
        'Express.js',
        'MongoDB',
        'Socket.io',
        'Docker',
        'GitHub API',
      ],
      highlights: [
        'Built real-time collaboration features supporting 50+ concurrent users',
        'Integrated with multiple version control systems (GitHub, GitLab, Bitbucket)',
        'Implemented automated sprint reporting and burndown charts',
      ],
    },
    {
      id: 'proj-3',
      project_name: 'Smart Home IoT Dashboard',
      role: 'Frontend Developer',
      repository_url: 'https://github.com/alexrivera/smart-home-dashboard',
      start_date: '2020-09-01',
      end_date: '2020-12-15',
      description:
        'Interactive dashboard for managing IoT devices in smart homes, featuring real-time monitoring, automated scheduling, and energy consumption analytics.',
      technologies_used: [
        'React Native',
        'Python',
        'Flask',
        'MQTT',
        'InfluxDB',
        'Grafana',
      ],
      highlights: [
        'Created responsive dashboard supporting 20+ IoT device types',
        'Implemented real-time data visualization with 1-second update intervals',
        'Built mobile companion app with offline capabilities',
      ],
    },
  ],

  // Education (matches EducationItem interface)
  education: [
    {
      id: 'edu-1',
      institution_name: 'University of Washington',
      degree_name: 'Master of Science',
      field_of_study: 'Computer Science',
      start_date: '2016-09-01',
      end_date: '2018-06-30',
      gpa: '3.85',
      description:
        "Specialized in Software Engineering and Machine Learning. Completed thesis on 'Optimizing Web Application Performance through Predictive Caching Algorithms'.",
    },
    {
      id: 'edu-2',
      institution_name: 'Oregon State University',
      degree_name: 'Bachelor of Science',
      field_of_study: 'Computer Science',
      start_date: '2012-09-01',
      end_date: '2016-06-15',
      gpa: '3.7',
      description:
        'Summa Cum Laude. Relevant coursework: Data Structures & Algorithms, Database Systems, Software Engineering, Web Development, Computer Networks.',
    },
  ],

  // Skills (matches Skills interface with categorized structure)
  skills: {
    summary_text:
      'Comprehensive technical expertise spanning full-stack development, cloud architecture, and modern DevOps practices.',
    categorized: [
      {
        id: 'skill-cat-1',
        category_name: 'Programming Languages',
        skill_list: [
          'JavaScript',
          'TypeScript',
          'Python',
          'Java',
          'Go',
          'C#',
          'SQL',
        ],
      },
      {
        id: 'skill-cat-2',
        category_name: 'Frontend Technologies',
        skill_list: [
          'React',
          'Vue.js',
          'Angular',
          'Next.js',
          'HTML5',
          'CSS3',
          'SASS',
          'Tailwind CSS',
        ],
      },
      {
        id: 'skill-cat-3',
        category_name: 'Backend Technologies',
        skill_list: [
          'Node.js',
          'Express.js',
          'Django',
          'Flask',
          'Spring Boot',
          '.NET Core',
        ],
      },
      {
        id: 'skill-cat-4',
        category_name: 'Databases',
        skill_list: [
          'PostgreSQL',
          'MongoDB',
          'MySQL',
          'Redis',
          'Elasticsearch',
          'InfluxDB',
        ],
      },
      {
        id: 'skill-cat-5',
        category_name: 'Cloud & DevOps',
        skill_list: [
          'AWS',
          'Azure',
          'Docker',
          'Kubernetes',
          'Jenkins',
          'GitLab CI',
          'Terraform',
        ],
      },
      {
        id: 'skill-cat-6',
        category_name: 'Tools & Methodologies',
        skill_list: [
          'Git',
          'Agile/Scrum',
          'TDD',
          'REST APIs',
          'GraphQL',
          'Microservices',
        ],
      },
      {
        id: 'skill-cat-7',
        category_name: 'Soft Skills',
        skill_list: [
          'Team Leadership',
          'Project Management',
          'Technical Mentoring',
          'Cross-functional Collaboration',
          'Problem Solving',
          'Communication',
        ],
      },
    ],
  },

  // Certifications (matches CertificationItem interface)
  certifications: [
    {
      id: 'cert-1',
      name: 'AWS Certified Solutions Architect – Professional',
      issuing_organization: 'Amazon Web Services',
      credential_id: 'AWS-SAP-2021-001234',
      credential_url: 'https://aws.amazon.com/verification',
      date_obtained: '2021-08-15',
      expiration_date: '2024-08-15',
    },
    {
      id: 'cert-2',
      name: 'Certified Kubernetes Administrator (CKA)',
      issuing_organization: 'Cloud Native Computing Foundation',
      credential_id: 'CKA-2021-567890',
      credential_url: 'https://cncf.io/certification/verify',
      date_obtained: '2021-04-22',
      expiration_date: '2024-04-22',
    },
    {
      id: 'cert-3',
      name: 'Professional Scrum Master I (PSM I)',
      issuing_organization: 'Scrum.org',
      credential_id: 'PSM-2020-112233',
      credential_url: 'https://scrum.org/certificates',
      date_obtained: '2020-03-10',
    },
    {
      id: 'cert-4',
      name: 'Google Cloud Professional Developer',
      issuing_organization: 'Google Cloud',
      credential_id: 'GCP-PD-2022-445566',
      credential_url: 'https://cloud.google.com/certification',
      date_obtained: '2022-11-18',
      expiration_date: '2025-11-18',
    },
  ],

  // Languages (matches LanguageItem interface)
  languages: [
    {
      id: 'lang-1',
      language_name: 'English',
      proficiency: 'Native',
    },
    {
      id: 'lang-2',
      language_name: 'Spanish',
      proficiency: 'Professional Working Proficiency',
    },
    {
      id: 'lang-3',
      language_name: 'French',
      proficiency: 'Limited Working Proficiency',
    },
    {
      id: 'lang-4',
      language_name: 'Mandarin Chinese',
      proficiency: 'Elementary Proficiency',
    },
  ],

  // Publications (matches PublicationItem interface)
  publications: [
    {
      id: 'pub-1',
      title:
        'Microservices Architecture Patterns for Scalable Web Applications',
      publisher_or_conference: 'IEEE Software Engineering Journal',
      publication_date: '2022-09-15',
      url: 'https://ieeexplore.ieee.org/document/12345678',
      description:
        'Comprehensive analysis of microservices patterns and their implementation challenges in large-scale web applications.',
    },
    {
      id: 'pub-2',
      title: 'Modern Frontend Performance Optimization Techniques',
      publisher_or_conference: 'Web Development Conference 2022',
      publication_date: '2022-05-20',
      url: 'https://webdevconf.com/papers/2022/frontend-optimization',
      description:
        'Research paper presenting innovative approaches to frontend performance optimization in single-page applications.',
    },
    {
      id: 'pub-3',
      title: 'Building Resilient Cloud-Native Applications',
      publisher_or_conference: 'Cloud Computing Today Magazine',
      publication_date: '2021-11-30',
      url: 'https://cloudcomputing.today/articles/resilient-applications',
      description:
        'Article exploring best practices for developing fault-tolerant applications in cloud environments.',
    },
  ],

  // Awards (matches AwardItem interface)
  awards: [
    {
      id: 'award-1',
      name: 'Technical Excellence Award',
      awarding_body: 'InnovateTech Solutions',
      date_awarded: '2023-01-15',
      description:
        'Recognized for outstanding technical leadership and innovative solutions that significantly improved system performance and user experience.',
    },
    {
      id: 'award-2',
      name: 'Best Paper Award',
      awarding_body: 'Web Development Conference 2022',
      date_awarded: '2022-05-22',
      description:
        'Awarded for exceptional research contribution in frontend performance optimization techniques.',
    },
    {
      id: 'award-3',
      name: 'Employee of the Year',
      awarding_body: 'CloudFirst Technologies',
      date_awarded: '2020-12-10',
      description:
        'Honored for exceptional performance, leadership, and contribution to team success and client satisfaction.',
    },
    {
      id: 'award-4',
      name: "Dean's List",
      awarding_body: 'University of Washington',
      date_awarded: '2018-06-15',
      description:
        "Achieved Dean's List recognition for academic excellence during graduate studies.",
    },
  ],

  // Volunteer experience (matches VolunteerExperienceItem interface)
  volunteer_experience: [
    {
      id: 'vol-1',
      organization_name: 'Code for Good',
      role: 'Senior Technical Mentor',
      cause: 'Digital Literacy and Education',
      start_date: '2020-01-01',
      end_date: 'Present',
      description:
        'Lead coding bootcamps and mentorship programs for underrepresented communities in technology, focusing on full-stack web development skills.',
      highlights: [
        'Mentored 50+ students in web development fundamentals and career planning',
        'Developed curriculum for React and Node.js bootcamp programs',
        'Organized hackathons and coding workshops for local high schools',
        'Contributed to 85% job placement rate among program graduates',
      ],
    },
    {
      id: 'vol-2',
      organization_name: 'TechBridge Foundation',
      role: 'Pro Bono Software Developer',
      cause: 'Non-profit Technology Solutions',
      start_date: '2019-06-01',
      end_date: '2021-12-31',
      description:
        'Provided technical expertise to help non-profit organizations build and maintain their digital presence and operational systems.',
      highlights: [
        'Built donation management system for animal rescue organization',
        'Created volunteer coordination platform used by 5+ local non-profits',
        'Optimized websites resulting in 200% increase in online donations',
      ],
    },
    {
      id: 'vol-3',
      organization_name: 'Girls Who Code',
      role: 'Workshop Facilitator',
      cause: 'Women in Technology',
      start_date: '2018-09-01',
      end_date: '2019-05-31',
      description:
        'Facilitated coding workshops and career development sessions for young women interested in pursuing careers in technology.',
      highlights: [
        'Led monthly JavaScript and Python workshops for 20+ participants',
        'Provided career guidance and technical interview preparation',
        'Helped establish ongoing mentorship program',
      ],
    },
  ],

  // Section visibility (for template rendering)
  section_visibility: {
    summary: true,
    experience: true,
    projects: true,
    education: true,
    skills: true,
    certifications: true,
    languages: true,
    publications: true,
    awards: true,
    volunteer_experience: true,
  },
};
import { DetailedTemplateDto } from './dto/template.dto';

@Injectable()
export class TemplatePreviewService {
  private readonly logger = new LoggerService();

  constructor(
    private readonly configService: ConfigService,
    private readonly styleGenerationService: StyleGenerationService,
    private readonly templatesService: TemplatesService,
    private readonly handlebarsService: HandlebarsService,
  ) {
    this.logger.setPath('cv');
  }

  /**
   * Generates a preview image for a template
   * @param template The template to generate a preview for
   * @returns Base64 encoded PNG image
   */
  async generateTemplatePreview(
    template: DetailedTemplateDto,
  ): Promise<string> {
    let browser: puppeteer.Browser | null = null;
    try {
      // Create sample data for the preview
      const sampleData = DEFAULT_PLACEHOLDER_DATA;

      // Process the HTML template with sample data
      const processedHtml = this.handlebarsService.compile(
        template.html_template,
        sampleData,
      );

      this.logger.log('Launching Puppeteer browser...');
      const launchOptions: puppeteer.LaunchOptions = {
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--no-first-run',
          '--no-zygote',
          '--disable-gpu',
          '--font-render-hinting=none', // Improve font rendering
        ],
      };

      const executablePath = this.configService.get<string>(
        'PUPPETEER_EXECUTABLE_PATH',
      );
      if (executablePath) {
        launchOptions.executablePath = executablePath;
        this.logger.log(`Using Puppeteer executable path: ${executablePath}`);
      }

      browser = await puppeteer.launch(launchOptions);
      const page = await browser.newPage();

      // Set viewport for consistent preview
      await page.setViewport({ width: 800, height: 1000 });

      this.logger.log('Generating CSS and setting page content...');
      let finalCssString = '';
      try {
        const variablesCss =
          this.styleGenerationService.generateCssFromVariables(
            template.style_variables as unknown as StyleVariables,
          );
        finalCssString = `${variablesCss}\n${template.base_css}`;
      } catch (error) {
        const errorMessage =
          'Failed to generate CSS string from StyleVariables.';
        this.logger.error(
          errorMessage,
          error instanceof Error ? error.stack : undefined,
        );
        finalCssString = template.base_css; // Fallback to just the base CSS
      }

      // Construct the full HTML document with embedded styles
      const fullHtml = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>Template Preview</title>
          <style>
            /* Preview rendering optimizations */
            * {
              -webkit-font-smoothing: antialiased;
              -moz-osx-font-smoothing: grayscale;
              text-rendering: optimizeLegibility;
            }
            
            ${finalCssString}
          </style>
        </head>
        <body>
          ${processedHtml}
        </body>
        </html>
      `;

      await page.setContent(fullHtml, { waitUntil: 'networkidle0' });

      // Wait a bit for all rendering to complete
      await new Promise((resolve) => setTimeout(resolve, 1000));

      this.logger.log('Generating preview screenshot...');
      // Capture screenshot
      const screenshotBuffer = await page.screenshot({
        type: 'png',
        fullPage: false,
        clip: {
          x: 0,
          y: 0,
          width: 800,
          height: 1000,
        },
      });

      this.logger.log('Preview generated successfully.');

      // Convert to base64 for returning
      return (screenshotBuffer as Buffer).toString('base64');
    } catch (error) {
      let errorMessage = 'Failed to generate template preview with Puppeteer';
      let errorStack: string | undefined = undefined;
      if (error instanceof Error) {
        errorMessage = `Failed to generate template preview: ${error.message}`;
        errorStack = error.stack;
      }
      this.logger.error(errorMessage, errorStack);
      throw new InternalServerErrorException(
        `Could not generate template preview: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    } finally {
      if (browser) {
        this.logger.log('Closing Puppeteer browser...');
        await browser.close();
      }
    }
  }

  /**
   * Generates a preview image for a template by ID
   * @param templateId The ID of the template to generate a preview for
   * @returns Base64 encoded PNG image
   */
  async generateTemplatePreviewById(templateId: string): Promise<string> {
    const template = await this.templatesService.getTemplateById(templateId);
    return this.generateTemplatePreview(template);
  }
}
