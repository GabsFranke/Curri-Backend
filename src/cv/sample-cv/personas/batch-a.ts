import type { SamplePersona } from '../sample-persona';

export const PERSONAS_A: SamplePersona[] = [
  // 1. Maya Chen: Senior Product Designer, San Francisco (US English)
  {
    id: 'maya-chen',
    portrait:
      'a Chinese-American woman in her early 30s with shoulder-length black hair tucked behind one ear, wearing an unstructured oatmeal blazer over a sage-green knit top, with a warm, relaxed smile',
    cv: {
      about_me: {
        full_name: 'Maya Chen',
        target_job_title: 'Senior Product Designer',
        email: 'maya.chen@email.com',
        phone: '+1 (415) 555-0142',
        address: 'San Francisco, CA',
        links: [
          { key: 'Portfolio', value: 'https://mayachen.design' },
          { key: 'LinkedIn', value: 'https://linkedin.com/in/maya-chen-3a91' },
        ],
      },
      summary:
        "Senior product designer with over ten years of experience turning complicated healthcare and travel workflows into products people can use on the first try. I pair hands-on research with careful interaction design, and I've built and run a design system across four product squads. Currently leading patient-facing design at a virtual primary-care company in San Francisco.",
      experience: [
        {
          id: 'exp-1',
          job_title: 'Senior Product Designer',
          company_name: 'Lumen Health',
          location: 'San Francisco, CA',
          start_date: '2022-04-01',
          end_date: 'Present',
          description:
            'Lead designer for the patient app and care-team dashboard at a virtual primary-care company serving 400,000 members.',
          highlights: [
            'Redesigned appointment booking, lifting completed bookings by 23% and cutting related support tickets by a third',
            'Built the Tidepool design system in Figma: 140 components now used by four product squads',
            "Ran 60+ moderated usability sessions with patients over 65, shaping the app's accessibility roadmap",
            'Mentor two mid-level designers and co-run the weekly design critique',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Product Designer',
          company_name: 'Fernway',
          location: 'San Francisco, CA',
          start_date: '2018-09-04',
          end_date: '2022-03-25',
          description:
            'Owned end-to-end design of the mobile itinerary and trip-sharing features of a consumer travel app.',
          highlights: [
            'Shipped trip sharing, which drove 18% of new sign-ups within six months of launch',
            'Set up lightweight A/B testing with the growth team and ran 30+ experiments in a year',
            'Cut iOS onboarding from seven screens to three with no drop in activation',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'UX Designer',
          company_name: 'Brightline Digital',
          location: 'Oakland, CA',
          start_date: '2015-07-06',
          end_date: '2017-07-28',
          description:
            'Designed websites and mobile apps for nonprofit and retail clients at a 25-person agency.',
          highlights: [
            'Delivered 12 client projects from discovery workshops through developer handoff',
            "Wrote the agency's first accessibility checklist, now part of every project kickoff",
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Carnegie Mellon University',
          degree_name: "Master's Degree",
          field_of_study: 'Human-Computer Interaction',
          start_date: '2017-08-28',
          end_date: '2018-08-10',
          description:
            'Capstone: designed a medication-tracking service for a regional hospital network with a team of five.',
        },
        {
          id: 'edu-2',
          institution_name: 'University of California, Berkeley',
          degree_name: 'Bachelor of Arts',
          field_of_study: 'Cognitive Science',
          start_date: '2011-08-24',
          end_date: '2015-05-15',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Readable Rx Labels',
          role: 'Lead Designer',
          project_url: 'https://mayachen.design/rx-labels',
          start_date: '2023-02-01',
          end_date: '2023-09-30',
          description:
            'A volunteer redesign of pharmacy prescription labels that makes dosing instructions readable for older adults.',
          technologies_used: [
            'Figma',
            'Maze',
            'Dovetail',
            'Comprehension Testing',
            'Typography',
          ],
          highlights: [
            'Tested three layouts with 48 older adults; the winner halved misread doses',
            'Released the templates for free; two independent Oakland pharmacies now print them',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Contrast Buddy (Figma Plugin)',
          role: 'Designer and Developer',
          project_url: 'https://mayachen.design/contrast-buddy',
          start_date: '2021-01-11',
          end_date: '2021-04-30',
          description:
            'A Figma plugin that checks text and icon contrast as you design and suggests the nearest passing color.',
          technologies_used: [
            'Figma Plugin API',
            'TypeScript',
            'WCAG 2.2',
            'APCA Contrast',
          ],
          highlights: [
            'Installed by 9,000+ designers, with a 4.8 out of 5 rating in the Figma Community',
            'Flags failing color pairs across a whole page in under a second',
          ],
        },
      ],
      skills: {
        summary_text:
          'Product designer who moves comfortably between research, interaction design and design systems, with a focus on accessible healthcare products.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Design',
            skill_list: [
              'Interaction Design',
              'Visual Design',
              'Prototyping',
              'Design Systems',
              'Information Architecture',
              'Accessibility (WCAG)',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Research',
            skill_list: [
              'Usability Testing',
              'User Interviews',
              'Journey Mapping',
              'Survey Design',
              'A/B Testing',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Tools',
            skill_list: [
              'Figma',
              'FigJam',
              'Maze',
              'Dovetail',
              'Framer',
              'Amplitude',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Working with Engineering',
            skill_list: ['HTML & CSS', 'Design Tokens', 'Storybook', 'Jira'],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Certified Professional in Accessibility Core Competencies (CPACC)',
          issuing_organization:
            'International Association of Accessibility Professionals',
          date_obtained: '2021-10-12',
        },
        {
          id: 'cert-2',
          name: 'UX Certification, Interaction Design Specialty',
          issuing_organization: 'Nielsen Norman Group',
          date_obtained: '2020-06-05',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'Mandarin Chinese',
          proficiency: 'Conversational',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Designing Health Apps for Patients Over 65',
          publisher_or_conference: 'Interface West 2024',
          publication_date: '2024-10-17',
          description:
            'Talk on what 60 usability sessions with older patients taught our team about type, touch targets and trust.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Patient Impact Award',
          awarding_body: 'Lumen Health',
          date_awarded: '2023-12-08',
          description:
            'Given for the booking redesign, which reduced missed appointments across the member base.',
        },
        {
          id: 'award-2',
          name: 'Best Travel App Experience',
          awarding_body: 'Pacific Interaction Design Awards',
          date_awarded: '2021-06-03',
          description:
            "Awarded to Fernway's trip-sharing feature, for which I was lead designer.",
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Design Forward Mentorship',
          role: 'Portfolio Mentor',
          cause: 'Career access in design',
          start_date: '2020-01-15',
          end_date: 'Present',
          description:
            'Review portfolios and run mock interviews for career changers and first-generation designers.',
          highlights: [
            'Mentored 25 career changers, 17 of whom have landed their first design roles',
            'Host a quarterly portfolio teardown session that draws 40 to 60 attendees',
          ],
        },
      ],
    },
  },

  // 2. Daniel Okafor: Data Scientist, London (British English)
  {
    id: 'daniel-okafor',
    portrait:
      'a Nigerian-British man in his early 30s with a short, neat fade and a trimmed beard, wearing a navy crew-neck sweater over a white collared shirt, with a friendly, easy smile',
    cv: {
      about_me: {
        full_name: 'Daniel Okafor',
        target_job_title: 'Data Scientist',
        email: 'daniel.okafor@email.com',
        phone: '+44 7700 900418',
        address: 'London, UK',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/daniel-okafor-7c2e',
          },
          { key: 'GitHub', value: 'https://github.com/dokafor-data' },
        ],
      },
      summary:
        "Data scientist with nine years' experience building forecasting, pricing and risk models that end up in production rather than in slide decks. Currently at an online grocer, where my demand models drive daily ordering for six depots. I'm happiest translating between operations teams and engineers, and I care about models people can question.",
      experience: [
        {
          id: 'exp-1',
          job_title: 'Data Scientist',
          company_name: 'Greengage Grocery',
          location: 'London, UK',
          start_date: '2022-01-10',
          end_date: 'Present',
          description:
            'Build forecasting and pricing models for an online grocer delivering 120,000 orders a week across the South East.',
          highlights: [
            'Rebuilt demand forecasting with LightGBM, cutting fresh-produce waste by 14% across six depots',
            'Designed a markdown pricing model that recovers £1.2m a year on short-dated stock',
            "Set up the team's experimentation framework; around 45 A/B tests now run each quarter",
            'Present monthly model reviews to the operations board and supervise two graduate analysts',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Junior Data Scientist',
          company_name: 'Kestrel Mutual',
          location: 'London, UK',
          start_date: '2019-06-03',
          end_date: '2021-12-24',
          description:
            'Worked on claims and retention analytics for a mid-sized motor and home insurer.',
          highlights: [
            'Built a churn model to target renewal offers, saving an estimated 9,000 policies a year',
            "Moved the team's reporting from spreadsheets to dbt and Looker, saving 20 analyst hours a week",
            "Flagged suspicious claims with a gradient-boosted model, tripling the fraud team's hit rate",
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Graduate Analyst',
          company_name: 'Thameside Analytics',
          location: 'London, UK',
          start_date: '2017-10-02',
          end_date: '2019-05-31',
          description:
            'Rotated through retail and public-sector analytics projects at a boutique consultancy.',
          highlights: [
            "Analysed footfall data for a high-street retailer's review of 40 underperforming stores",
            'Automated a weekly client report in Python, cutting turnaround from two days to two hours',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'University College London',
          degree_name: 'Master of Science',
          field_of_study: 'Data Science',
          start_date: '2016-09-26',
          end_date: '2017-09-15',
          gpa: 'Distinction',
          description:
            'Dissertation on Bayesian models of hospital bed occupancy, written with an NHS trust.',
        },
        {
          id: 'edu-2',
          institution_name: 'University of Manchester',
          degree_name: 'Bachelor of Science',
          field_of_study: 'Mathematics',
          start_date: '2013-09-23',
          end_date: '2016-06-30',
          gpa: 'First-Class Honours',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'London Cycle Hire Demand Map',
          role: 'Personal Project',
          repository_url: 'https://github.com/dokafor-data/cycle-demand',
          start_date: '2021-03-01',
          end_date: '2021-08-31',
          description:
            "An open-data model that predicts docking-station shortages across London's cycle hire network an hour ahead.",
          technologies_used: [
            'Python',
            'scikit-learn',
            'GeoPandas',
            'Streamlit',
            'TfL Open Data',
          ],
          highlights: [
            'Predicts empty or full docking stations an hour ahead with 87% accuracy',
            'Used by a Hackney cycling group to make the case for three new docking stations',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Forecast Explainer',
          role: 'Project Lead',
          start_date: '2023-05-01',
          end_date: '2023-11-30',
          description:
            'An internal dashboard that tells depot managers, in plain language, why the forecast changed.',
          technologies_used: [
            'Python',
            'SHAP',
            'FastAPI',
            'BigQuery',
            'Looker',
          ],
          highlights: [
            'Adopted by all six depot managers within a month of launch',
            'Manual forecast overrides fell by 40%, improving availability on promoted lines',
          ],
        },
      ],
      skills: {
        summary_text:
          'Applied statistician comfortable across the whole model lifecycle, from messy source data to production pipelines and boardroom explanations.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Languages & Data',
            skill_list: ['Python', 'SQL', 'R', 'dbt', 'BigQuery', 'Spark'],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Modelling',
            skill_list: [
              'Time-Series Forecasting',
              'Gradient Boosting',
              'Bayesian Inference',
              'Causal Inference',
              'Experiment Design',
              'Price Elasticity',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Tooling',
            skill_list: [
              'scikit-learn',
              'LightGBM',
              'PyMC',
              'Airflow',
              'MLflow',
              'Docker',
              'Git',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Communication',
            skill_list: [
              'Looker',
              'Streamlit',
              'Stakeholder Workshops',
              'Technical Writing',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Professional Machine Learning Engineer',
          issuing_organization: 'Google Cloud',
          date_obtained: '2025-04-10',
          expiration_date: '2027-04-10',
        },
        {
          id: 'cert-2',
          name: 'Graduate Statistician (GradStat)',
          issuing_organization: 'Royal Statistical Society',
          date_obtained: '2018-03-01',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'Igbo', proficiency: 'Conversational' },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Forecasting Fresh: What Two Years of Waste Data Taught Us',
          publisher_or_conference: 'Thames Data Summit 2024',
          publication_date: '2024-06-13',
          description:
            'Talk on forecasting perishable demand when the cost of being wrong ends up in a skip.',
        },
        {
          id: 'pub-2',
          title: 'Why Your Markdown Model Needs a Holdout',
          publisher_or_conference: 'Greengage Engineering Blog',
          publication_date: '2023-07-12',
          description:
            "How we measured the real uplift of dynamic markdowns instead of trusting the model's own estimate.",
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Data Team Impact Award',
          awarding_body: 'Greengage Grocery',
          date_awarded: '2023-12-12',
          description:
            'Recognised for the forecasting rebuild and its effect on fresh-produce waste.',
        },
        {
          id: 'award-2',
          name: 'Best Applied Analytics Project',
          awarding_body: 'UK Retail Analytics Awards',
          date_awarded: '2024-06-20',
          description:
            'Won the category from 60 entries with the markdown pricing model.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Southwark Data Collective',
          role: 'Volunteer Data Analyst',
          cause: 'Charity analytics',
          start_date: '2020-02-01',
          end_date: 'Present',
          description:
            'Help small London charities make sense of the data they already collect about their services.',
          highlights: [
            'Built a referral dashboard for a food bank network serving 3,000 households',
            'Run free quarterly SQL workshops for charity staff',
          ],
        },
      ],
    },
  },

  // 3. Sofía Martínez: Marketing Manager, Madrid (British English)
  {
    id: 'sofia-martinez',
    portrait:
      'a Spanish woman in her late 30s with long, wavy dark-brown hair worn loose, wearing a camel blazer over a black fine-knit top and small gold hoop earrings, with a confident, open smile',
    cv: {
      about_me: {
        full_name: 'Sofía Martínez',
        target_job_title: 'Marketing Manager, Brand & Growth',
        email: 'sofia.martinez@email.com',
        phone: '+34 612 487 395',
        address: 'Madrid, Spain',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/sofia-martinez-b4d8',
          },
        ],
      },
      summary:
        "Brand and growth marketer with 14 years in consumer brands, agencies and retail, now running marketing for a plant-based drinks company in Madrid. I've built a loyalty programme to 420,000 members, led a full brand relaunch and nearly tripled direct-to-consumer sales. I manage budgets and agencies tightly, and I like campaigns that people remember and finance teams can justify.",
      experience: [
        {
          id: 'exp-1',
          job_title: 'Marketing Manager, Brand & Growth',
          company_name: 'Huerta Clara',
          location: 'Madrid, Spain',
          start_date: '2021-02-01',
          end_date: 'Present',
          description:
            'Run brand and performance marketing for a plant-based drinks brand sold in 4,000 shops across Spain and Portugal.',
          highlights: [
            'Grew direct-to-consumer revenue from €1.8m to €5.1m in three years at a stable acquisition cost',
            'Relaunched the brand identity and packaging, lifting prompted awareness from 21% to 38%',
            'Manage a team of five and a €3.4m budget across paid media, CRM and retail activation',
            'Opened the Portuguese market with a local agency, reaching break-even in 11 months',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Senior Brand Manager',
          company_name: 'Casa Lumbre',
          location: 'Madrid, Spain',
          start_date: '2016-09-01',
          end_date: '2021-01-29',
          description:
            'Owned the brand calendar and seasonal campaigns for a home-goods retailer with 60 stores.',
          highlights: [
            "Created the 'Hogar Lento' autumn campaign, the retailer's best season on record (+17% LFL)",
            'Built the loyalty programme from scratch to 420,000 members in two years',
            'Moved 40% of print spend into social and influencer work with no loss of footfall',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Marketing Executive',
          company_name: 'Agencia Nómada',
          location: 'Madrid, Spain',
          start_date: '2012-09-03',
          end_date: '2016-08-31',
          description:
            'Planned and ran digital campaigns for FMCG and travel clients at an independent agency.',
          highlights: [
            'Managed paid social for nine clients with combined monthly budgets of €250k',
            "Co-wrote the pitch that won the agency's first travel account",
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'ESIC Business & Marketing School',
          degree_name: "Master's Degree",
          field_of_study: 'Digital Marketing',
          start_date: '2011-10-03',
          end_date: '2012-07-13',
        },
        {
          id: 'edu-2',
          institution_name: 'Universidad Complutense de Madrid',
          degree_name: "Bachelor's Degree",
          field_of_study: 'Advertising and Public Relations',
          start_date: '2006-09-25',
          end_date: '2011-06-24',
          description: 'Erasmus year at the University of Bologna.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Huerta Clara Brand Relaunch',
          role: 'Project Lead',
          start_date: '2022-01-10',
          end_date: '2022-09-30',
          description:
            "A full refresh of the brand's positioning, visual identity and packaging, run with an external design studio.",
          technologies_used: [
            'Brand Tracking',
            'Conjoint Analysis',
            'Focus Groups',
            'Shelf Testing',
            'Retail Panel Data',
          ],
          highlights: [
            'Tested four packaging routes with 1,200 shoppers before choosing the final design',
            'Rate of sale rose 12% in the first quarter after the relaunch',
          ],
        },
        {
          id: 'proj-2',
          project_name: "'Invita y Brinda' Referral Programme",
          role: 'Owner',
          start_date: '2023-03-01',
          end_date: '2023-12-15',
          description:
            'A double-sided referral scheme for subscription customers, built with the CRM and e-commerce teams.',
          technologies_used: [
            'Braze',
            'Shopify Plus',
            'Google Analytics 4',
            'Looker Studio',
          ],
          highlights: [
            'Referrals now bring in 22% of new subscribers',
            'Cost per acquired subscriber is 60% below paid social',
          ],
        },
      ],
      skills: {
        summary_text:
          "A brand builder's instincts with a performance marketer's habit of checking the numbers.",
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Brand',
            skill_list: [
              'Brand Positioning',
              'Campaign Planning',
              'Packaging Development',
              'Agency Management',
              'Brand Tracking',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Growth & Performance',
            skill_list: [
              'Paid Social',
              'Paid Search',
              'CRM & Lifecycle',
              'Referral Marketing',
              'Conversion Optimisation',
              'Marketing Mix Modelling',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Tools',
            skill_list: [
              'Meta Ads Manager',
              'Google Ads',
              'Google Analytics 4',
              'Braze',
              'Shopify Plus',
              'Looker Studio',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Leadership',
            skill_list: [
              'Budget Ownership',
              'Team Management',
              'Retail Partnerships',
              'Pitching',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Google Ads Search Certification',
          issuing_organization: 'Google',
          date_obtained: '2026-02-10',
          expiration_date: '2027-02-10',
        },
        {
          id: 'cert-2',
          name: 'Meta Certified Media Buying Professional',
          issuing_organization: 'Meta',
          date_obtained: '2024-06-18',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'Spanish', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'English', proficiency: 'Fluent (C1)' },
        {
          id: 'lang-3',
          language_name: 'Portuguese',
          proficiency: 'Intermediate (B1)',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Small Brands Should Stop Buying Reach',
          publisher_or_conference: 'Marca & Mercado',
          publication_date: '2024-04-15',
          description:
            'Opinion piece on why challenger brands get more from loyal buyers than from broad awareness campaigns.',
        },
        {
          id: 'pub-2',
          title: 'From Shelf to Subscription',
          publisher_or_conference: 'Madrid Growth Forum 2025',
          publication_date: '2025-05-22',
          description:
            'Talk on building a direct-to-consumer channel without upsetting retail partners.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Gold, Best Brand Relaunch',
          awarding_body: 'Premios Brandia',
          date_awarded: '2023-06-15',
          description:
            'Awarded for the Huerta Clara repositioning and packaging redesign.',
        },
        {
          id: 'award-2',
          name: 'Best Loyalty Programme, Retail',
          awarding_body: 'Spanish Retail Marketing Awards',
          date_awarded: '2019-11-20',
          description: 'Recognised the Casa Lumbre loyalty programme launch.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Fundación Mesa Común',
          role: 'Pro Bono Marketing Adviser',
          cause: 'Food poverty',
          start_date: '2019-01-14',
          end_date: 'Present',
          description:
            'Advise a Madrid food bank network on fundraising campaigns and volunteer recruitment.',
          highlights: [
            'Planned the 2024 Christmas collection campaign, which raised 310 tonnes of food',
            'Rebuilt the volunteer sign-up journey, doubling weekend shift cover',
          ],
        },
      ],
    },
  },

  // 4. Arjun Mehta: Senior Backend Software Engineer, Bengaluru (British/Indian English)
  {
    id: 'arjun-mehta',
    portrait:
      'an Indian man in his early 30s with short, slightly tousled black hair and a neatly trimmed beard, wearing a dark olive overshirt over a plain grey T-shirt, with a calm, approachable smile',
    cv: {
      about_me: {
        full_name: 'Arjun Mehta',
        target_job_title: 'Senior Backend Software Engineer',
        email: 'arjun.mehta@email.com',
        phone: '+91 98450 31726',
        address: 'Bengaluru, India',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/arjun-mehta-5e19',
          },
          { key: 'GitHub', value: 'https://github.com/arjunmehta-dev' },
        ],
      },
      summary:
        'Senior backend engineer with ten years of experience building payment, ordering and logistics systems that stay up under heavy load. I currently work on the payments core at a Bengaluru fintech handling nine million transactions a day. I care about boring, correct systems, clear runbooks and code reviews that teach rather than block.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Senior Software Engineer, Backend',
          company_name: 'Paysetu',
          location: 'Bengaluru, India',
          start_date: '2022-03-14',
          end_date: 'Present',
          description:
            'Work on the payments core of a UPI and card payments platform processing nine million transactions a day.',
          highlights: [
            'Designed idempotency keys and retry handling that ended duplicate debits during bank-side timeouts',
            'Brought p99 latency of the payment-authorisation API down from 840 ms to 210 ms',
            'Led the move from a shared Postgres instance to per-service databases with zero downtime',
            'Interview for the platform team and mentor four engineers on the SDE-2 promotion track',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Software Engineer II',
          company_name: 'Kirana Cart',
          location: 'Bengaluru, India',
          start_date: '2018-08-01',
          end_date: '2022-03-04',
          description:
            'Built order, inventory and delivery-slot services for a grocery delivery app operating in 14 cities.',
          highlights: [
            'Wrote the slot-allocation service that absorbed the 2020 lockdown surge of 6x normal orders',
            'Replaced nightly batch jobs with Kafka-based event streams for order state',
            'Cut AWS spend on the inventory cluster by ₹38 lakh a year through right-sizing and caching',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Software Engineer',
          company_name: 'Tessaract Systems',
          location: 'Pune, India',
          start_date: '2016-07-11',
          end_date: '2018-07-27',
          description:
            "Developed Java microservices for a logistics client's shipment-tracking platform.",
          highlights: [
            'Built the REST APIs behind a tracking portal used by 300 corporate customers',
            'Raised unit-test coverage on the tracking module from 35% to 80%',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name:
            'National Institute of Technology Karnataka, Surathkal',
          degree_name: 'Bachelor of Technology',
          field_of_study: 'Computer Science and Engineering',
          start_date: '2012-07-23',
          end_date: '2016-05-20',
          gpa: '8.6/10 CGPA',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'pgshift',
          role: 'Creator and Maintainer',
          repository_url: 'https://github.com/arjunmehta-dev/pgshift',
          start_date: '2023-01-15',
          end_date: 'Present',
          description:
            'An open-source CLI that applies Postgres schema changes in small, reversible steps without locking busy tables.',
          technologies_used: [
            'Go',
            'PostgreSQL',
            'Cobra',
            'Docker',
            'GitHub Actions',
          ],
          highlights: [
            '1,400+ GitHub stars and running in production at more than a dozen companies',
            'Merged 60+ pull requests from 25 outside contributors',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Payments Ledger Rewrite',
          role: 'Tech Lead',
          start_date: '2023-04-03',
          end_date: '2024-02-29',
          description:
            'Replaced a ten-year-old monolithic ledger with a double-entry service built for exactly-once processing.',
          technologies_used: [
            'Go',
            'PostgreSQL',
            'Kafka',
            'gRPC',
            'Temporal',
            'Kubernetes',
          ],
          highlights: [
            'Migrated 2.1 billion historical entries using shadow writes and automated verification',
            'Daily finance reconciliation now finishes in 20 minutes instead of four hours',
          ],
        },
      ],
      skills: {
        summary_text:
          'Backend engineer focused on correctness and performance in high-volume transactional systems.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Languages',
            skill_list: ['Go', 'Java', 'Python', 'SQL', 'Bash'],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Systems & Data',
            skill_list: [
              'PostgreSQL',
              'Kafka',
              'Redis',
              'gRPC',
              'Temporal',
              'Elasticsearch',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Infrastructure',
            skill_list: [
              'AWS',
              'Kubernetes',
              'Terraform',
              'Docker',
              'Prometheus',
              'Grafana',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Practices',
            skill_list: [
              'Distributed Systems Design',
              'Event Sourcing',
              'Incident Response',
              'Load Testing',
              'Code Review',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'AWS Certified Solutions Architect – Associate',
          issuing_organization: 'Amazon Web Services',
          credential_id: 'R7KQ2M1D3F4EQ9XJ',
          date_obtained: '2024-09-12',
          expiration_date: '2027-09-12',
        },
        {
          id: 'cert-2',
          name: 'Certified Kubernetes Application Developer (CKAD)',
          issuing_organization: 'The Linux Foundation',
          credential_id: 'LF-8X3KQ2V7MP',
          date_obtained: '2025-01-20',
          expiration_date: '2027-01-20',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'Hindi', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'English',
          proficiency: 'Full Professional',
        },
        {
          id: 'lang-3',
          language_name: 'Kannada',
          proficiency: 'Conversational',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Exactly-Once Is a Lie: Building an Honest Ledger',
          publisher_or_conference: 'Bengaluru Backend Summit 2024',
          publication_date: '2024-08-17',
          description:
            'Talk on idempotency, reconciliation and what to do when the bank and your database disagree.',
        },
        {
          id: 'pub-2',
          title: 'Zero-Downtime Migrations on a 4 TB Postgres',
          publisher_or_conference: 'Paysetu Engineering Blog',
          publication_date: '2023-11-02',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Engineering Excellence Award',
          awarding_body: 'Paysetu',
          date_awarded: '2024-03-28',
          description:
            'Given for the ledger rewrite, delivered without a single reconciliation incident.',
        },
        {
          id: 'award-2',
          name: 'HackDay Winner',
          awarding_body: 'Kirana Cart',
          date_awarded: '2019-10-12',
          description:
            'Built a substitution-suggestion service for out-of-stock items that shipped two months later.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Code Saathi',
          role: 'Volunteer Instructor',
          cause: 'Computer science education',
          start_date: '2019-06-08',
          end_date: 'Present',
          description:
            'Teach weekend coding classes to students at government schools in Bengaluru.',
          highlights: [
            'Taught Python basics to 120 students across three government schools',
            'Wrote a 12-week bilingual Kannada and English curriculum used by other instructors',
          ],
        },
      ],
    },
  },

  // 5. Emily Johansson: Financial Analyst, Stockholm (British English)
  {
    id: 'emily-johansson',
    portrait:
      'a Swedish woman in her late 20s with straight, shoulder-length blonde hair, wearing a light-grey tailored blazer over a white silk blouse, with a composed, friendly smile',
    cv: {
      about_me: {
        full_name: 'Emily Johansson',
        target_job_title: 'Financial Analyst',
        email: 'emily.johansson@email.com',
        phone: '+46 70 412 38 65',
        address: 'Stockholm, Sweden',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/emily-johansson-9f3c',
          },
        ],
      },
      summary:
        'Financial analyst with four years in corporate finance and renewable energy, currently forecasting and modelling investments for a Nordic wind and solar developer. I build clear, well-documented models and like explaining what the numbers mean for the business. Working towards the CFA charter, with Level II passed in 2025.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Financial Analyst',
          company_name: 'Nordvik Energi',
          location: 'Stockholm, Sweden',
          start_date: '2024-03-01',
          end_date: 'Present',
          description:
            'Support planning and investment decisions at a renewable energy developer with 1.2 GW of wind and solar assets.',
          highlights: [
            'Own the rolling 18-month forecast for the wind portfolio, consistently within 3% of actuals',
            'Built the investment model for a SEK 2.4bn onshore wind project, approved by the board',
            'Automated the monthly reporting pack in Power BI, freeing four days of team time a month',
            'Present quarterly variance reviews to asset managers and the CFO',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Junior Analyst, Corporate Finance',
          company_name: 'Lindqvist Corporate Finance',
          location: 'Stockholm, Sweden',
          start_date: '2022-08-15',
          end_date: '2024-02-29',
          description:
            'Worked on M&A and capital-raising mandates for Nordic mid-market companies.',
          highlights: [
            'Built DCF and LBO models for 11 transactions with enterprise values of SEK 200m–3bn',
            'Drafted information memoranda and management presentations for sell-side processes',
            'Ran comparable-company screens that shaped pricing on two closed deals',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Summer Intern, Group Finance',
          company_name: 'Bergmark Industrier',
          location: 'Gothenburg, Sweden',
          start_date: '2021-06-07',
          end_date: '2021-08-20',
          description:
            'Ten-week internship in the group controlling team of an industrial manufacturer.',
          highlights: [
            'Reconciled intercompany balances across eight subsidiaries ahead of the half-year report',
            'Built a working-capital dashboard the treasury team still uses',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Stockholm School of Economics',
          degree_name: 'Master of Science',
          field_of_study: 'Finance',
          start_date: '2020-08-24',
          end_date: '2022-06-10',
          description:
            'Thesis on how Nordic utilities price climate-transition risk into their cost of capital.',
        },
        {
          id: 'edu-2',
          institution_name: 'Stockholm School of Economics',
          degree_name: 'Bachelor of Science',
          field_of_study: 'Business and Economics',
          start_date: '2017-08-21',
          end_date: '2020-06-05',
          description: 'Exchange semester at Bocconi University, Milan.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Power Price Scenario Model',
          role: 'Model Owner',
          start_date: '2025-01-13',
          end_date: '2025-06-27',
          description:
            'A scenario model that links Nordic power-price forecasts to project cash flows, now used in every new investment case.',
          technologies_used: [
            'Excel',
            'Python',
            'pandas',
            'Monte Carlo Simulation',
            'Power BI',
          ],
          highlights: [
            'Replaced three inconsistent spreadsheets with one audited model and an assumptions book',
            'Cut the time to rerun an investment case from two days to under an hour',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'ERP Migration, Finance Workstream',
          role: 'Finance Lead',
          start_date: '2024-09-02',
          end_date: '2025-03-31',
          description:
            'The finance side of moving the company from a legacy ledger and spreadsheets to Microsoft Dynamics 365.',
          technologies_used: [
            'Microsoft Dynamics 365',
            'Power Query',
            'Excel',
            'Process Mapping',
          ],
          highlights: [
            "Mapped 640 legacy accounts to a new chart of accounts with the auditors' sign-off",
            'Month-end close dropped from nine working days to six',
          ],
        },
      ],
      skills: {
        summary_text:
          'Corporate-finance background, careful modelling habits and a growing specialism in energy-transition economics.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Financial Modelling',
            skill_list: [
              'Three-Statement Models',
              'DCF Valuation',
              'LBO Models',
              'Scenario Analysis',
              'Project Finance',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Planning & Reporting',
            skill_list: [
              'Budgeting & Forecasting',
              'Variance Analysis',
              'Month-End Close',
              'IFRS',
              'Board Reporting',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Tools',
            skill_list: [
              'Excel',
              'Power BI',
              'Python (pandas)',
              'SQL',
              'Microsoft Dynamics 365',
              'Capital IQ',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'CFA Program, Level II (passed)',
          issuing_organization: 'CFA Institute',
          date_obtained: '2025-08-19',
        },
        {
          id: 'cert-2',
          name: 'Financial Modeling & Valuation Analyst (FMVA)',
          issuing_organization: 'Corporate Finance Institute',
          date_obtained: '2022-12-05',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'Swedish', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'English', proficiency: 'Fluent (C2)' },
        {
          id: 'lang-3',
          language_name: 'German',
          proficiency: 'Intermediate (B1)',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Why Wind Projects Need Better Price Scenarios',
          publisher_or_conference: 'Nordic Energy Finance Review',
          publication_date: '2025-10-14',
          description:
            'Article on the gap between single-line price forecasts and the cash-flow risk investors actually carry.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Rising Talent Award',
          awarding_body: 'Nordvik Energi',
          date_awarded: '2025-12-11',
          description:
            'Given to one early-career employee each year; awarded for the price scenario model.',
        },
        {
          id: 'award-2',
          name: 'Winner, Nordic Student Valuation Challenge',
          awarding_body: 'Nordic Student Valuation Challenge',
          date_awarded: '2021-04-16',
          description:
            'First place among 34 university teams for a valuation of a listed Nordic utility.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Ung Ekonomi',
          role: 'Volunteer Workshop Leader',
          cause: 'Financial literacy',
          start_date: '2022-09-01',
          end_date: 'Present',
          description:
            'Lead budgeting and saving workshops for upper-secondary students in the Stockholm suburbs.',
          highlights: [
            'Reached 900 students across 14 schools in the 2024/25 school year',
            'Rewrote the pensions module so it fits a single 45-minute lesson',
          ],
        },
      ],
    },
  },

  // 6. Marcus Reed: Regional Sales Director, Chicago (US English)
  {
    id: 'marcus-reed',
    portrait:
      'an African-American man in his mid-40s with a close-cropped haircut and a short salt-and-pepper beard, wearing a charcoal suit jacket over a light-blue open-collar shirt, with a confident, warm smile',
    cv: {
      about_me: {
        full_name: 'Marcus Reed',
        target_job_title: 'Regional Sales Director',
        email: 'marcus.reed@email.com',
        phone: '+1 (312) 555-0187',
        address: 'Chicago, IL',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/marcus-reed-2d6b',
          },
        ],
      },
      summary:
        'Regional sales director with over 20 years in B2B software, the last ten leading teams that sell to finance and operations leaders. I took a Central US region from $18M to $41M ARR in four years by hiring well, coaching hard and fixing the forecast first. Known for developing people: 11 of my former reps now run teams of their own.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Regional Sales Director, Central US',
          company_name: 'Ledgerline',
          location: 'Chicago, IL',
          start_date: '2021-05-03',
          end_date: 'Present',
          description:
            'Run the 14-state Central region for an accounts-payable automation platform sold to mid-market and enterprise finance teams.',
          highlights: [
            'Grew regional ARR from $18M to $41M in four years, finishing above plan every year',
            'Hired and manage a team of 22: three sales managers, 14 AEs and five SDRs',
            "Closed the company's largest deal to date, a $3.2M three-year contract with a national distributor",
            'Shortened the average sales cycle from 147 to 102 days with MEDDICC and mutual action plans',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Sales Manager, Mid-Market',
          company_name: 'Fieldstack',
          location: 'Chicago, IL',
          start_date: '2016-02-01',
          end_date: '2021-04-23',
          description:
            'Managed a mid-market account executive team selling field-service software to contractors and facilities companies.',
          highlights: [
            'Took a team of eight from 71% to 112% average quota attainment within 18 months',
            'Promoted four AEs into enterprise or management roles',
            'Wrote the discovery playbook later rolled out across all North American sales teams',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Senior Account Executive',
          company_name: 'Corvane Systems',
          location: 'Chicago, IL',
          start_date: '2011-06-01',
          end_date: '2016-01-29',
          description:
            'Sold HR and payroll software to Midwest companies with 200 to 2,000 employees.',
          highlights: [
            "President's Club three years running, 2013 to 2015",
            'Ranked first of 40 account executives nationally for new-logo bookings in 2014',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name:
            'Northwestern University, Kellogg School of Management',
          degree_name: 'Master of Business Administration',
          field_of_study: 'Strategy and Marketing (Evening & Weekend Program)',
          start_date: '2011-09-19',
          end_date: '2014-06-20',
        },
        {
          id: 'edu-2',
          institution_name: 'University of Illinois Urbana-Champaign',
          degree_name: 'Bachelor of Science',
          field_of_study: 'Marketing',
          start_date: '1999-08-23',
          end_date: '2003-05-17',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Central Region Partner Channel',
          role: 'Executive Sponsor',
          start_date: '2023-01-09',
          end_date: '2023-12-15',
          description:
            'Built a referral and resale channel with regional accounting firms and ERP consultancies.',
          technologies_used: [
            'Salesforce',
            'PartnerStack',
            'Joint Account Planning',
            'Co-selling Playbooks',
          ],
          highlights: [
            'Signed 19 partners in the first year; partner-sourced pipeline reached $9M',
            'Partner-sourced deals closed 30% faster than direct deals',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Forecasting Overhaul',
          role: 'Project Lead',
          start_date: '2022-03-01',
          end_date: '2022-08-31',
          description:
            'Replaced spreadsheet roll-ups with a weekly, deal-level forecast process in Salesforce and Clari.',
          technologies_used: ['Salesforce', 'Clari', 'Gong', 'MEDDICC'],
          highlights: [
            'Quarterly forecast accuracy improved from ±22% to ±6%',
            'Adopted as the forecasting standard for all three US regions',
          ],
        },
      ],
      skills: {
        summary_text:
          'Sales leader who builds teams, process and pipeline in that order, with deep experience selling to CFOs and finance operations.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Sales Leadership',
            skill_list: [
              'Hiring & Team Building',
              'Territory & Quota Planning',
              'Forecasting',
              'Coaching',
              'Compensation Design',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Selling',
            skill_list: [
              'Enterprise Deal Strategy',
              'MEDDICC',
              'Challenger Sale',
              'Negotiation',
              'Executive Relationships',
              'Channel Partnerships',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Tools',
            skill_list: [
              'Salesforce',
              'Clari',
              'Gong',
              'Outreach',
              'LinkedIn Sales Navigator',
              'Tableau',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Strategic Selling with Perspective',
          issuing_organization: 'Korn Ferry',
          date_obtained: '2017-05-12',
        },
        {
          id: 'cert-2',
          name: 'Certified Professional Sales Person (CPSP)',
          issuing_organization: 'National Association of Sales Professionals',
          date_obtained: '2019-09-20',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'Spanish',
          proficiency: 'Conversational',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Your Forecast Is a Coaching Tool, Not a Report',
          publisher_or_conference: 'SaaS Revenue Quarterly',
          publication_date: '2024-02-06',
          description:
            'Article on using weekly deal reviews to develop reps instead of just reporting numbers upward.',
        },
        {
          id: 'pub-2',
          title: 'Selling to the CFO When Budgets Are Frozen',
          publisher_or_conference: 'Midwest Revenue Summit 2023',
          publication_date: '2023-09-28',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Regional Leader of the Year',
          awarding_body: 'Ledgerline',
          date_awarded: '2024-02-08',
          description:
            'Top-performing region by net new ARR and rep retention in fiscal 2023.',
        },
        {
          id: 'award-2',
          name: 'Top Sales Leader, Midwest',
          awarding_body: 'Great Lakes Sales Leadership Awards',
          date_awarded: '2022-11-03',
          description:
            'Peer-nominated award for sales leaders who build lasting teams.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Southside Career Bridge',
          role: 'Board Member and Mentor',
          cause: 'Workforce development',
          start_date: '2018-01-08',
          end_date: 'Present',
          description:
            "Help young adults from Chicago's South Side start careers in sales and customer success.",
          highlights: [
            'Co-designed a 10-week sales bootcamp; 64 graduates hired into tech sales roles so far',
            'Recruited six Chicago software companies as hiring partners',
          ],
        },
      ],
    },
  },

  // 7. Hana Sato: Senior Project Manager, Tokyo (US English)
  {
    id: 'hana-sato',
    portrait:
      'a Japanese woman in her late 30s with a sleek, chin-length black bob, wearing a navy tailored jacket over a white blouse, with a calm, professional smile',
    cv: {
      about_me: {
        full_name: 'Hana Sato',
        target_job_title: 'Senior Project Manager, PMP',
        email: 'hana.sato@email.com',
        phone: '+81 90-4127-3856',
        address: 'Tokyo, Japan',
        links: [
          { key: 'LinkedIn', value: 'https://linkedin.com/in/hana-sato-8a4e' },
        ],
      },
      summary:
        'PMP-certified senior project manager with 15 years in IT and logistics, currently running warehouse and retail system programs for a Tokyo systems integrator. I specialize in large, multi-vendor projects with teams split across Japan and Vietnam, and my projects tend to land on time because risks get raised early.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Senior Project Manager',
          company_name: 'Hoshizora Digital',
          location: 'Tokyo, Japan',
          start_date: '2020-10-01',
          end_date: 'Present',
          description:
            'Manage large digital transformation programs for retail and logistics clients at a systems integrator.',
          highlights: [
            'Delivered a ¥1.8 billion warehouse system rollout across 23 sites, on schedule and 4% under budget',
            'Run a program office of five PMs, coordinating up to 120 staff in Japan and Vietnam',
            'Introduced a hybrid agile-waterfall governance model, now the company standard for fixed-price work',
            'Took over a POS replacement running three months late and shipped it within the revised baseline',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Project Manager',
          company_name: 'Tsubame Logistics',
          location: 'Tokyo, Japan',
          start_date: '2015-04-01',
          end_date: '2020-09-30',
          description:
            'Ran internal IT and process-improvement projects for a nationwide third-party logistics provider.',
          highlights: [
            'Rolled out handheld scanning to 40 distribution centers, cutting picking errors by 62%',
            'Managed vendor selection for a ¥450 million transport management system',
            "Set up the company's first PMO reporting, giving executives a weekly view of 30 projects",
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Systems Engineer',
          company_name: 'Aoba Information Systems',
          location: 'Yokohama, Japan',
          start_date: '2011-04-01',
          end_date: '2015-03-31',
          description:
            'Designed and tested order-management systems for manufacturing clients.',
          highlights: [
            'Wrote functional specifications and test plans for three ERP integration projects',
            'Coordinated user acceptance testing with 50 client staff across two factories',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'GLOBIS University Graduate School of Management',
          degree_name: 'Master of Business Administration',
          field_of_study: 'Management (Part-time Program)',
          start_date: '2017-04-01',
          end_date: '2019-03-31',
        },
        {
          id: 'edu-2',
          institution_name: 'Waseda University',
          degree_name: 'Bachelor of Engineering',
          field_of_study: 'Industrial and Management Systems Engineering',
          start_date: '2007-04-01',
          end_date: '2011-03-25',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Nationwide Warehouse System Rollout',
          role: 'Program Manager',
          start_date: '2022-04-01',
          end_date: '2024-03-31',
          description:
            "Phased replacement of a retail client's warehouse management system across 23 distribution centers.",
          technologies_used: [
            'PMBOK',
            'MS Project',
            'Jira',
            'Risk Register',
            'Earned Value Management',
          ],
          highlights: [
            'Planned five rollout waves around peak seasons, with no missed store deliveries at cutover',
            'Kept change costs within 3% of budget through a weekly change-control board',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Offshore Delivery Playbook',
          role: 'Author and Lead',
          start_date: '2021-06-01',
          end_date: '2021-12-24',
          description:
            'A standard way of working for joint Japan–Vietnam delivery teams, covering handoffs, reviews and escalation.',
          technologies_used: ['Confluence', 'Backlog', 'Scrum', 'RACI'],
          highlights: [
            'Used on 14 projects since launch; defects reaching UAT fell by 35%',
            'Bilingual templates cut onboarding for new offshore engineers from three weeks to one',
          ],
        },
      ],
      skills: {
        summary_text:
          'Keeps large, multi-vendor programs predictable through careful planning, honest reporting and steady stakeholder management.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Project Management',
            skill_list: [
              'Program Governance',
              'Scheduling & Budgeting',
              'Risk Management',
              'Change Control',
              'Earned Value Management',
              'Vendor Management',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Methods',
            skill_list: [
              'PMBOK',
              'Scrum',
              'Hybrid Delivery',
              'Lean',
              'Requirements Definition',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Tools',
            skill_list: [
              'MS Project',
              'Jira',
              'Confluence',
              'Backlog',
              'Excel',
              'Power BI',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Leadership',
            skill_list: [
              'Stakeholder Management',
              'Cross-cultural Teams',
              'Executive Reporting',
              'Mentoring PMs',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Project Management Professional (PMP)',
          issuing_organization: 'Project Management Institute',
          credential_id: '1987654',
          date_obtained: '2016-11-14',
          expiration_date: '2028-11-13',
        },
        {
          id: 'cert-2',
          name: 'Project Manager Examination',
          issuing_organization:
            'Information-technology Promotion Agency, Japan (IPA)',
          date_obtained: '2018-12-21',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'Japanese', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'English',
          proficiency: 'Business level (TOEIC 945)',
        },
        { id: 'lang-3', language_name: 'Vietnamese', proficiency: 'Basic' },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Making Hybrid Delivery Work on Fixed-Price Contracts',
          publisher_or_conference: 'Tokyo Project Management Symposium 2024',
          publication_date: '2024-07-19',
          description:
            'Case study of the governance model now used on all fixed-price projects at Hoshizora Digital.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: "President's Award for Project Excellence",
          awarding_body: 'Hoshizora Digital',
          date_awarded: '2024-04-05',
          description:
            'Given for the warehouse system rollout, the largest fixed-price project in company history.',
        },
        {
          id: 'award-2',
          name: 'Project of the Year, Logistics',
          awarding_body: 'Japan Digital Logistics Awards',
          date_awarded: '2024-11-21',
          description:
            'Industry award for the same rollout, recognizing zero disruption to store deliveries.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Tokyo Women in PM Circle',
          role: 'Mentor and Study Group Organizer',
          cause: 'Women in project management',
          start_date: '2019-04-01',
          end_date: 'Present',
          description:
            'Run a study group that helps women in tech prepare for the PMP and IPA exams.',
          highlights: [
            '38 study group members have passed the PMP exam since 2019',
            'Organize evening sessions twice a month in Japanese and English',
          ],
        },
      ],
    },
  },

  // 8. Lucas Oliveira: Cloud / DevOps Engineer, São Paulo (US English)
  {
    id: 'lucas-oliveira',
    portrait:
      'a Brazilian man in his late 20s with short, curly dark-brown hair and light stubble, wearing a charcoal quarter-zip pullover over a white T-shirt, with a relaxed, friendly smile',
    cv: {
      about_me: {
        full_name: 'Lucas Oliveira',
        target_job_title: 'Cloud / DevOps Engineer',
        email: 'lucas.oliveira@email.com',
        phone: '+55 11 98472-3165',
        address: 'São Paulo, Brazil',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/lucas-oliveira-c71f',
          },
          { key: 'GitHub', value: 'https://github.com/lucas-oliveira-ops' },
        ],
      },
      summary:
        "DevOps engineer with six years in cloud infrastructure, now running AWS and Kubernetes platforms for a digital bank in São Paulo. I've moved 140 services onto EKS, cut cloud spend by almost a third and built templates that let teams ship a new service in a day. Equally comfortable in an incident channel or a design review.",
      experience: [
        {
          id: 'exp-1',
          job_title: 'DevOps Engineer',
          company_name: 'Conta Clara',
          location: 'São Paulo, Brazil',
          start_date: '2023-01-09',
          end_date: 'Present',
          description:
            'Run AWS infrastructure and deployment pipelines for a digital bank serving six million customers.',
          highlights: [
            'Migrated 140 services from EC2 to EKS with Terraform and Argo CD, with no customer-facing outage',
            'Cut monthly AWS spend by 31% (about US$95k) using Karpenter, Spot capacity and rightsizing',
            'Built golden-path templates so new services reach production in a day instead of two weeks',
            'Rewrote alerting and runbooks, bringing median incident recovery time from 48 to 17 minutes',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Junior DevOps Engineer',
          company_name: 'Lojix',
          location: 'São Paulo, Brazil',
          start_date: '2021-02-01',
          end_date: '2022-12-23',
          description:
            'Supported CI/CD and cloud infrastructure for an e-commerce platform hosting 2,000 online stores.',
          highlights: [
            'Moved 60 repositories from Jenkins to GitHub Actions, halving average build times',
            'Wrote Terraform modules for VPCs, RDS and ElastiCache that every squad now reuses',
            'Kept checkout at 99.95% availability through two Black Friday peaks',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'DevOps Intern',
          company_name: 'Nuvem Norte Consultoria',
          location: 'São Paulo, Brazil',
          start_date: '2019-07-01',
          end_date: '2020-12-18',
          description:
            "Internship in a cloud consultancy's managed-services team while finishing my degree.",
          highlights: [
            'Automated OS patching for 300 client VMs with Ansible',
            'Built Grafana monitoring dashboards for six managed-service customers',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Universidade de São Paulo (USP)',
          degree_name: "Bachelor's Degree",
          field_of_study: 'Computer Engineering',
          start_date: '2016-02-22',
          end_date: '2020-12-18',
          description:
            'Final project on autoscaling strategies for containerized workloads under bursty traffic.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'kube-cost-report',
          role: 'Creator and Maintainer',
          repository_url:
            'https://github.com/lucas-oliveira-ops/kube-cost-report',
          start_date: '2024-03-01',
          end_date: 'Present',
          description:
            'A small Go tool that posts weekly per-team Kubernetes cost reports to Slack from Prometheus and AWS billing data.',
          technologies_used: [
            'Go',
            'Kubernetes',
            'Prometheus',
            'AWS Cost Explorer API',
            'Helm',
          ],
          highlights: [
            'Around 700 GitHub stars; installs with a single Helm command',
            'Gave each squad a visible weekly bill, which drove most of the 31% saving',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Disaster Recovery Game Days',
          role: 'Lead Engineer',
          start_date: '2024-06-03',
          end_date: '2024-12-13',
          description:
            "A quarterly drill program that tests failover of the bank's core services to a second AWS region.",
          technologies_used: [
            'AWS',
            'Terraform',
            'Route 53',
            'Aurora Global Database',
            'Chaos Mesh',
          ],
          highlights: [
            'Core banking APIs failed over in under 15 minutes in all four drills',
            'Drills surfaced 23 fixes, including two that would have blocked a real failover',
          ],
        },
      ],
      skills: {
        summary_text:
          'Platform-minded DevOps engineer focused on making infrastructure reliable, cheap to run and easy for product teams to use.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Cloud',
            skill_list: [
              'AWS',
              'EKS',
              'Aurora',
              'IAM',
              'VPC Networking',
              'Google Cloud (basics)',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Infrastructure as Code & Delivery',
            skill_list: [
              'Terraform',
              'Argo CD',
              'Helm',
              'GitHub Actions',
              'Ansible',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Observability & Reliability',
            skill_list: [
              'Prometheus',
              'Grafana',
              'Datadog',
              'OpenTelemetry',
              'SLOs',
              'Incident Management',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Languages',
            skill_list: ['Go', 'Python', 'Bash', 'HCL'],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'AWS Certified DevOps Engineer – Professional',
          issuing_organization: 'Amazon Web Services',
          credential_id: 'W2PL9XK4TB1QGZ7M',
          date_obtained: '2024-05-22',
          expiration_date: '2027-05-22',
        },
        {
          id: 'cert-2',
          name: 'Certified Kubernetes Administrator (CKA)',
          issuing_organization: 'The Linux Foundation',
          credential_id: 'LF-4N7RW2QJ9C',
          date_obtained: '2025-02-14',
          expiration_date: '2027-02-14',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'Portuguese', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'English', proficiency: 'Fluent' },
        {
          id: 'lang-3',
          language_name: 'Spanish',
          proficiency: 'Intermediate',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'How We Cut Our AWS Bill by a Third Without a Spending Freeze',
          publisher_or_conference: 'São Paulo Cloud Native Meetup',
          publication_date: '2025-04-24',
          description:
            'Talk on making cloud costs visible per team instead of policing them centrally.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Engineering Impact Award',
          awarding_body: 'Conta Clara',
          date_awarded: '2024-12-10',
          description:
            'Recognized for the EKS migration and the cost-reduction program.',
        },
        {
          id: 'award-2',
          name: 'First Place, Hack Week 2022',
          awarding_body: 'Lojix',
          date_awarded: '2022-08-19',
          description:
            'Built preview environments for every pull request, later adopted by all squads.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Código na Quebrada',
          role: 'Volunteer Instructor',
          cause: 'Tech education in low-income communities',
          start_date: '2021-08-07',
          end_date: 'Present',
          description:
            'Teach Linux and cloud fundamentals on Saturday mornings in the east side of São Paulo.',
          highlights: [
            'Teach classes of about 25 young adults per cohort, two cohorts a year',
            'Helped 12 former students land their first infrastructure or support jobs',
          ],
        },
      ],
    },
  },

  // 9. Priya Nair: HR Business Partner, Toronto (Canadian English)
  {
    id: 'priya-nair',
    portrait:
      'an Indian-Canadian woman in her early 40s with long dark hair pulled back into a low ponytail, wearing a burgundy blazer over a black shell top, with a warm, assured smile',
    cv: {
      about_me: {
        full_name: 'Priya Nair',
        target_job_title: 'HR Business Partner',
        email: 'priya.nair@email.com',
        phone: '+1 (416) 555-0163',
        address: 'Toronto, ON',
        links: [
          { key: 'LinkedIn', value: 'https://linkedin.com/in/priya-nair-6b0d' },
        ],
      },
      summary:
        "HR business partner with 16 years in financial services, retail and manufacturing, currently supporting technology and operations leaders at a Toronto financial group. I've led reorganizations, bargained collective agreements and rebuilt performance management, always with an eye on what managers will actually use. CHRL-designated and Prosci-certified.",
      experience: [
        {
          id: 'exp-1',
          job_title: 'Senior HR Business Partner',
          company_name: 'Northbay Financial Group',
          location: 'Toronto, ON',
          start_date: '2020-06-01',
          end_date: 'Present',
          description:
            'Partner with the technology and operations leadership teams, covering about 1,100 employees in Toronto and Halifax.',
          highlights: [
            'Redesigned the performance review process; completion rose from 68% to 97% in one cycle',
            'Guided a 400-person reorganization of IT operations while keeping voluntary turnover under 8%',
            'Worked with talent acquisition to cut time-to-fill for technology roles from 71 to 44 days',
            'Coach 14 directors on workforce planning, employee relations cases and succession',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'HR Business Partner',
          company_name: 'Harbourfront Home Co.',
          location: 'Toronto, ON',
          start_date: '2014-03-03',
          end_date: '2020-05-29',
          description:
            'HR partner to store operations and distribution at a national home-goods retailer with 2,400 employees.',
          highlights: [
            'Sat on the bargaining team for two collective agreements, both ratified on the first vote',
            'Launched a store-manager development program that filled 70% of openings internally',
            'Reduced first-year turnover in distribution by 22% through onboarding and scheduling changes',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'HR Generalist',
          company_name: 'Brightwater Manufacturing',
          location: 'Mississauga, ON',
          start_date: '2010-06-01',
          end_date: '2014-02-28',
          description:
            'Covered recruitment, employee relations and payroll questions for a 600-person manufacturing plant.',
          highlights: [
            "Rolled out the plant's first HRIS, moving 600 employee files off paper",
            'Handled 40+ employee relations investigations a year with no adverse tribunal outcomes',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'University of Toronto',
          degree_name: 'Master of Industrial Relations and Human Resources',
          field_of_study: 'Industrial Relations and Human Resources',
          start_date: '2008-09-02',
          end_date: '2010-05-31',
        },
        {
          id: 'edu-2',
          institution_name: 'York University',
          degree_name: 'Bachelor of Human Resources Management',
          field_of_study: 'Human Resources Management',
          start_date: '2002-09-03',
          end_date: '2006-04-28',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Hybrid Work Policy',
          role: 'Project Lead',
          start_date: '2021-09-07',
          end_date: '2022-03-31',
          description:
            "Designed and launched Northbay's hybrid work policy after consulting 900 employees and every senior leader.",
          technologies_used: [
            'Employee Surveys',
            'Focus Groups',
            'Workday',
            'Prosci ADKAR',
          ],
          highlights: [
            'Engagement scores on flexibility rose 19 points in the following survey',
            'Freed two floors of office space, saving $1.6M a year in lease costs',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Pay Equity Review',
          role: 'HR Lead',
          start_date: '2023-01-16',
          end_date: '2023-10-31',
          description:
            'A pay equity analysis of 1,100 positions, run with the compensation team and external employment counsel.',
          technologies_used: [
            'Workday',
            'Excel',
            'Job Evaluation',
            'Regression Analysis',
          ],
          highlights: [
            'Identified and closed pay gaps for 86 employees within a $410K budget',
            'Posted the pay equity plan to employees ahead of the legislated deadline',
          ],
        },
      ],
      skills: {
        summary_text:
          'Sound employee relations judgment, a practical approach to change, and the data skills to back up people decisions.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'HR Partnership',
            skill_list: [
              'Organizational Design',
              'Workforce Planning',
              'Succession Planning',
              'Performance Management',
              'Leadership Coaching',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Employee & Labour Relations',
            skill_list: [
              'Workplace Investigations',
              'Collective Bargaining',
              'Ontario Employment Standards',
              'Accommodation & Return to Work',
              'Conflict Resolution',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Reward & Analytics',
            skill_list: [
              'Compensation Benchmarking',
              'Pay Equity',
              'People Analytics',
              'Engagement Surveys',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Systems',
            skill_list: [
              'Workday',
              'SAP SuccessFactors',
              'Culture Amp',
              'Power BI',
              'Excel',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Certified Human Resources Leader (CHRL)',
          issuing_organization:
            'Human Resources Professionals Association (HRPA)',
          date_obtained: '2013-06-20',
        },
        {
          id: 'cert-2',
          name: 'Prosci Certified Change Practitioner',
          issuing_organization: 'Prosci',
          date_obtained: '2021-05-28',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'Malayalam',
          proficiency: 'Conversational',
        },
        { id: 'lang-3', language_name: 'French', proficiency: 'Intermediate' },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'What Hybrid Work Policies Get Wrong About Managers',
          publisher_or_conference: 'Canadian HR Practice Review',
          publication_date: '2023-05-09',
          description:
            'Article arguing that hybrid policies fail when managers get rules but no support for running distributed teams.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'People Leader of the Year',
          awarding_body: 'Northbay Financial Group',
          date_awarded: '2022-12-07',
          description:
            'Awarded for the hybrid work rollout and the IT operations reorganization.',
        },
        {
          id: 'award-2',
          name: 'HR Initiative of the Year, Flexible Work',
          awarding_body: 'Canadian Workplace Excellence Awards',
          date_awarded: '2022-10-20',
          description:
            "Recognized Northbay's hybrid work policy among entries from 80 employers.",
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Newcomer Career Connect',
          role: 'Volunteer Career Mentor',
          cause: 'Newcomer employment',
          start_date: '2016-01-11',
          end_date: 'Present',
          description:
            'Help internationally trained professionals find their footing in the Canadian job market.',
          highlights: [
            'Mentored 45 newcomers, most of whom found work in their field within six months',
            'Run monthly résumé and interview workshops at a Scarborough library branch',
          ],
        },
      ],
    },
  },

  // 10. Thomas Weber: Mechanical Engineer (automotive), Munich (British English)
  {
    id: 'thomas-weber',
    portrait:
      'a German man in his mid-30s with short, light-brown hair neatly side-parted and a clean-shaven face, wearing a dark-grey softshell jacket over a light-blue button-down shirt, with a friendly, steady expression',
    cv: {
      about_me: {
        full_name: 'Thomas Weber',
        target_job_title: 'Mechanical Engineer, Automotive',
        email: 'thomas.weber@email.com',
        phone: '+49 151 28473961',
        address: 'Munich, Germany',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/thomas-weber-e52a',
          },
        ],
      },
      summary:
        'Mechanical engineer with nine years in automotive development, from chassis components to high-voltage battery housings for electric vehicles. At a Munich Tier 1 supplier I take parts from concept through validation to start of production, working closely with OEM customers and our plant in Hungary. Strong in CAD, crash and durability simulation, and lightweight design.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Development Engineer, Battery Housings',
          company_name: 'Alpenwerk Automotive',
          location: 'Munich, Germany',
          start_date: '2021-04-01',
          end_date: 'Present',
          description:
            'Responsible for the mechanical design of high-voltage battery housings for electric vehicle platforms at a Tier 1 supplier.',
          highlights: [
            "Took an aluminium battery housing from concept to SOP for a premium OEM's 800 V platform",
            'Reduced housing mass by 11% (6.4 kg) through topology optimisation while passing all crash load cases',
            'Own the DFMEA and design verification plan for three housing variants',
            "Work daily with the customer's engineers and our Hungarian plant on tooling and tolerance issues",
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Design Engineer, Chassis Components',
          company_name: 'Brenner Fahrwerktechnik',
          location: 'Ingolstadt, Germany',
          start_date: '2017-05-02',
          end_date: '2021-03-31',
          description:
            'Designed suspension and subframe components for passenger-car programmes at a chassis supplier.',
          highlights: [
            'Designed a forged rear knuckle that cut part cost by €3.20 on 250,000 units a year',
            'Ran Abaqus durability checks and coordinated rig testing with the validation team',
            'Released 120+ drawings in Teamcenter with GD&T to ISO GPS standards',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Working Student, Powertrain Testing',
          company_name: 'Isar Motorentechnik',
          location: 'Munich, Germany',
          start_date: '2015-04-01',
          end_date: '2017-03-31',
          description:
            "Part-time role alongside my master's degree, supporting engine test-bench campaigns.",
          highlights: [
            'Wrote MATLAB scripts that halved post-processing time for test-bench data',
            'Supported 30+ durability runs on turbocharged petrol engines',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Technical University of Munich',
          degree_name: 'Master of Science',
          field_of_study: 'Mechanical Engineering (Automotive Engineering)',
          start_date: '2014-10-01',
          end_date: '2017-03-31',
          gpa: '1.4 (German scale)',
          description:
            'Thesis on thermal management of high-voltage battery modules, written with an automotive supplier.',
        },
        {
          id: 'edu-2',
          institution_name: 'University of Stuttgart',
          degree_name: 'Bachelor of Science',
          field_of_study: 'Mechanical Engineering',
          start_date: '2010-10-01',
          end_date: '2014-03-31',
          gpa: '1.9 (German scale)',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Lightweight Battery Housing Study',
          role: 'Lead Engineer',
          start_date: '2022-02-01',
          end_date: '2022-11-30',
          description:
            'A pre-development study comparing extruded aluminium, die-cast and steel-hybrid concepts for a next-generation battery housing.',
          technologies_used: [
            'CATIA V5',
            'Altair OptiStruct',
            'LS-DYNA',
            'Cost Modelling',
            'DFMEA',
          ],
          highlights: [
            'Recommended a hybrid concept 9% lighter and 14% cheaper than the baseline design',
            "The concept became the basis of our quotation for the customer's 2027 platform",
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Formula Student Electric Race Car',
          role: 'Chassis Lead',
          start_date: '2014-10-01',
          end_date: '2016-08-31',
          description:
            "Designed the steel spaceframe chassis and suspension mounts for the university team's electric race car.",
          technologies_used: [
            'SolidWorks',
            'ANSYS Mechanical',
            'Suspension Kinematics',
            'TIG Welding',
          ],
          highlights: [
            'Raised frame torsional stiffness by 35% over the previous car while saving 2 kg',
            'The car completed every dynamic event at Formula Student Germany 2016',
          ],
        },
      ],
      skills: {
        summary_text:
          'Mechanical design engineer with a strong simulation background and hands-on experience bringing EV components into series production.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Design & CAD',
            skill_list: [
              'CATIA V5',
              'Siemens NX',
              'SolidWorks',
              'GD&T (ISO GPS)',
              'Tolerance Stack-ups',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Simulation',
            skill_list: [
              'Abaqus',
              'LS-DYNA',
              'Altair OptiStruct',
              'ANSYS Mechanical',
              'MATLAB',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Development Process',
            skill_list: [
              'DFMEA',
              'DVP&R',
              'APQP',
              'PPAP',
              'Teamcenter PLM',
              'VDA 6.3',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Materials & Manufacturing',
            skill_list: [
              'Aluminium Extrusion',
              'High-Pressure Die Casting',
              'Joining Technologies',
              'Design for Manufacture',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'VDA 6.3 Process Auditor',
          issuing_organization: 'VDA QMC',
          date_obtained: '2025-05-16',
          expiration_date: '2028-05-16',
        },
        {
          id: 'cert-2',
          name: 'Six Sigma Green Belt',
          issuing_organization: 'TÜV SÜD Akademie',
          date_obtained: '2019-11-08',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'German', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'English', proficiency: 'Fluent (C1)' },
        { id: 'lang-3', language_name: 'Hungarian', proficiency: 'Basic (A2)' },
      ],
      publications: [
        {
          id: 'pub-1',
          title:
            'Topology Optimisation of Cast Aluminium Battery Housings Under Crash Loads',
          publisher_or_conference:
            'International Conference on Lightweight Vehicle Structures 2023',
          publication_date: '2023-10-12',
          description:
            'Co-authored paper comparing optimisation strategies for mass reduction under side-pole impact loads.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Innovation Award, Lightweight Design',
          awarding_body: 'Alpenwerk Automotive',
          date_awarded: '2023-03-17',
          description:
            'Awarded for the battery housing mass reduction, now applied to two further programmes.',
        },
        {
          id: 'award-2',
          name: 'Best Young Engineer Paper',
          awarding_body: 'Lightweight Vehicle Structures Conference',
          date_awarded: '2023-10-13',
          description: 'Given to the best paper with a lead author under 35.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Reparaturtreff Au-Haidhausen',
          role: 'Volunteer Repairer',
          cause: 'Repair and sustainability',
          start_date: '2019-03-09',
          end_date: 'Present',
          description:
            'Fix household appliances and bicycles with neighbours at a monthly community repair café.',
          highlights: [
            'Help repair around 25 items a month, from coffee machines to bicycle gears',
            'Set up an electronics and soldering corner and trained six new volunteers',
          ],
        },
      ],
    },
  },
];
