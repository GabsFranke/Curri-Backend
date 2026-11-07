import type { SamplePersona } from '../sample-persona';

export const PERSONAS_C: SamplePersona[] = [
  // 1. Chloé Dubois: Junior Data Analyst, Lyon (recent graduate)
  {
    id: 'chloe-dubois',
    portrait:
      'a French woman in her early 20s with long, wavy chestnut-brown hair, wearing a navy knit cardigan over a white collared shirt, with a friendly, slightly shy smile',
    cv: {
      about_me: {
        full_name: 'Chloé Dubois',
        target_job_title: 'Junior Data Analyst',
        email: 'chloe.dubois@email.com',
        phone: '+33 6 47 21 38 95',
        address: 'Lyon, France',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/chloe-dubois-a7f3',
          },
          { key: 'GitHub', value: 'https://github.com/chloedubois' },
        ],
      },
      summary:
        "Junior data analyst with a Master's in applied statistics and a year of hands-on work in retail and energy analytics. Comfortable across the whole chain, from SQL extraction and cleaning to Power BI dashboards and Python forecasting. Keen to grow towards analytics engineering in a team that takes data quality seriously.",
      experience: [
        {
          id: 'exp-1',
          job_title: 'Junior Data Analyst',
          company_name: 'Altitude Équipement',
          location: 'Lyon, France',
          start_date: '2025-10-01',
          end_date: 'Present',
          description:
            'Turn sales, stock and loyalty data from 38 outdoor-gear stores and the online shop into reports and dashboards for the commercial and supply teams.',
          highlights: [
            'Rebuilt the weekly sales report in Power BI, cutting preparation time from a full day to 40 minutes',
            'Wrote dbt models for 14 core tables, now the single source for store KPIs',
            'Spotted a pricing error on 230 products through a margin anomaly check, recovering about €18k a month',
            'Analysed an A/B test on loyalty emails that lifted repeat purchases by 6% among lapsed members',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Data Analyst Intern',
          company_name: 'Énergies Saône-Rhône',
          location: 'Lyon, France',
          start_date: '2025-02-03',
          end_date: '2025-08-29',
          description:
            'Six-month end-of-studies internship in the customer analytics team of a regional energy supplier.',
          highlights: [
            'Built a churn model in Python scoring 120,000 residential contracts each month, with an AUC of 0.81',
            'Cleaned and merged three years of call-centre logs to rank the main causes of complaints',
            'Presented findings to the customer director, leading to a retention offer piloted in the Ain and Drôme',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Université Claude Bernard Lyon 1',
          degree_name: "Master's Degree",
          field_of_study: 'Applied Mathematics and Statistics',
          start_date: '2023-09-01',
          end_date: '2025-09-30',
          gpa: '16.2/20 (Mention Bien)',
          description:
            'Data science track; thesis on forecasting urban air pollution from traffic and weather data, graded 18/20.',
        },
        {
          id: 'edu-2',
          institution_name: 'Université Lumière Lyon 2',
          degree_name: "Bachelor's Degree (Licence)",
          field_of_study:
            'Mathematics and Computer Science for Social Sciences',
          start_date: '2020-09-01',
          end_date: '2023-06-30',
          gpa: '14.8/20',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Lyon Air Quality Forecasting',
          role: "Master's Thesis",
          repository_url: 'https://github.com/chloedubois/lyon-air-forecast',
          start_date: '2024-10-01',
          end_date: '2025-06-30',
          description:
            'Forecasts next-day NO2 and PM2.5 levels across Lyon from traffic counts, weather and monitoring-station data.',
          technologies_used: [
            'Python',
            'pandas',
            'scikit-learn',
            'LightGBM',
            'PostgreSQL',
          ],
          highlights: [
            'Reached a mean absolute error of 4.1 µg/m³ on next-day NO2, 27% better than the baseline',
            'Published the cleaned dataset and a reproducible pipeline so every result can be rerun end to end',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Bike-Share Demand Dashboard',
          role: 'Team Lead',
          project_url: 'https://lyon-bike-demand.streamlit.app',
          repository_url: 'https://github.com/chloedubois/bike-share-demand',
          start_date: '2024-03-15',
          end_date: '2024-04-30',
          description:
            "An interactive dashboard of hourly bike-share demand by station, built from the Lyon metropolitan area's open-data portal.",
          technologies_used: ['SQL', 'Python', 'Streamlit', 'Plotly'],
          highlights: [
            'Modelled 2.1 million trips to show which stations run empty during the morning rush',
            'Won second prize out of 26 teams at the Lyon Open Data Hackathon',
          ],
        },
      ],
      skills: {
        summary_text:
          'Analyst at ease from the database to the slide deck, with a statistics background and a habit of checking the numbers twice.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Analysis & Statistics',
            skill_list: [
              'Regression',
              'Hypothesis Testing',
              'A/B Testing',
              'Time-Series Forecasting',
              'Clustering',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Languages',
            skill_list: [
              'SQL',
              'Python (pandas, scikit-learn)',
              'R (tidyverse)',
              'DAX',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Tools',
            skill_list: [
              'Power BI',
              'dbt',
              'BigQuery',
              'Git',
              'Excel (Power Query)',
              'Streamlit',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Communication',
            skill_list: [
              'Data Storytelling',
              'Dashboard Design',
              'Technical Documentation',
              'Presenting to Non-Specialists',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Microsoft Certified: Power BI Data Analyst Associate (PL-300)',
          issuing_organization: 'Microsoft',
          credential_id: '3F8A2C91D4E7B605',
          date_obtained: '2025-12-10',
          expiration_date: '2026-12-10',
        },
        {
          id: 'cert-2',
          name: 'Google Data Analytics Professional Certificate',
          issuing_organization: 'Google',
          credential_id: 'K7QW3ZP2M9LT',
          date_obtained: '2023-08-21',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'French', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'English', proficiency: 'Fluent (C1)' },
        {
          id: 'lang-3',
          language_name: 'Spanish',
          proficiency: 'Intermediate (B1)',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: "What Bike-Share Data Says About Lyon's Morning Rush",
          publisher_or_conference: 'Lyon Data Science Meetup',
          publication_date: '2024-06-13',
          description:
            'Lightning talk on the hackathon dashboard and what station-level demand reveals about commuting across the city.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Second Prize, Lyon Open Data Hackathon',
          awarding_body: 'Lyon Open Data Collective',
          date_awarded: '2024-03-17',
          description:
            'For a bike-share demand dashboard built in 48 hours with three classmates.',
        },
        {
          id: 'award-2',
          name: "Best Master's Thesis in Applied Statistics",
          awarding_body:
            'Department of Mathematics, Université Claude Bernard Lyon 1',
          date_awarded: '2025-11-20',
          description:
            'Given to the top thesis of the 2025 cohort, for the air-quality forecasting project.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Les Données Solidaires',
          role: 'Volunteer Data Analyst',
          cause: 'Food Insecurity',
          start_date: '2024-01-01',
          end_date: 'Present',
          description:
            'Help a network of food banks around Lyon use their distribution data to plan stock and volunteer rotas.',
          highlights: [
            'Built a stock dashboard that 12 food bank sites use to plan weekly collections',
            'Forecast December demand to within 8%, helping the network line up extra donations in time',
          ],
        },
      ],
    },
  },

  // 2. Ahmed Hassan: Supply Chain Manager, Rotterdam (British English)
  {
    id: 'ahmed-hassan',
    portrait:
      'an Egyptian man in his early 40s with short black hair greying slightly at the temples and a neatly trimmed beard, wearing a navy blazer over a light blue open-collar shirt, with a calm, approachable smile',
    cv: {
      about_me: {
        full_name: 'Ahmed Hassan',
        target_job_title: 'Supply Chain Manager',
        email: 'ahmed.hassan@email.com',
        phone: '+31 6 4182 7350',
        address: 'Rotterdam, Netherlands',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/ahmed-hassan-scm',
          },
        ],
      },
      summary:
        'Supply chain manager with 19 years in planning and logistics, first in beverage distribution in Cairo and for the past twelve years in Dutch manufacturing. I run S&OP, inventory and freight for a food-ingredients exporter shipping to 40 countries, and I focus on turning planning data into decisions that free up cash and take lorries off the road.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Supply Chain Manager',
          company_name: 'Nordhaven Ingredients B.V.',
          location: 'Rotterdam, Netherlands',
          start_date: '2020-03-01',
          end_date: 'Present',
          description:
            'Head of planning, inbound logistics and warehousing for a food-ingredients producer with a plant in Rotterdam and a distribution centre in Venlo.',
          highlights: [
            'Introduced a monthly S&OP cycle across sales, production and finance, raising forecast accuracy from 64% to 81%',
            'Released €6.2M of working capital from inventory while keeping on-time-in-full above 96%',
            'Shifted 35% of hinterland container moves from road to barge, cutting CO2 by 2,100 tonnes a year',
            'Manage 14 planners, buyers and logistics coordinators across the Rotterdam and Venlo sites',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Senior Supply Planner',
          company_name: 'Van Daalen Coatings',
          location: 'Dordrecht, Netherlands',
          start_date: '2014-10-01',
          end_date: '2020-02-29',
          description:
            'Planned production and European distribution for a paint and coatings manufacturer with plants in the Netherlands, Poland and Turkey.',
          highlights: [
            'Rolled out SAP IBP demand planning to three plants, replacing more than 40 spreadsheet models',
            'Set safety-stock rules by ABC/XYZ segment, lifting service level from 91% to 97%',
            'Halved obsolete-stock write-offs with a monthly ageing review run jointly with sales',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Logistics Planning Engineer',
          company_name: 'Delta Nile Beverages',
          location: 'Cairo, Egypt',
          start_date: '2007-09-01',
          end_date: '2013-07-31',
          description:
            'Planned secondary distribution for a soft-drinks bottler delivering to 60,000 retail outlets across Greater Cairo.',
          highlights: [
            'Redesigned delivery routes for a fleet of 380 trucks, cutting fuel use by 12%',
            'Set up the first warehouse KPI dashboard covering four distribution centres',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name:
            'Rotterdam School of Management, Erasmus University',
          degree_name: 'Master of Science',
          field_of_study: 'Supply Chain Management',
          start_date: '2013-09-01',
          end_date: '2014-08-31',
          description:
            'Thesis on port-hinterland transport choices for refrigerated containers.',
        },
        {
          id: 'edu-2',
          institution_name: 'Cairo University',
          degree_name: 'Bachelor of Science',
          field_of_study: 'Mechanical Engineering (Production)',
          start_date: '2002-09-01',
          end_date: '2007-06-30',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Inbound Container Control Tower',
          role: 'Project Sponsor',
          start_date: '2021-04-01',
          end_date: '2022-01-31',
          description:
            'Combined carrier, terminal and customs data into one view so planners can follow every inbound container to the plant.',
          technologies_used: [
            'SAP S/4HANA',
            'Portbase',
            'Power BI',
            'Azure Data Factory',
          ],
          highlights: [
            'Cut demurrage and detention charges by 58% in the first full year',
            'Gave 25 planners and customer service staff a live ETA for 9,000 containers a year',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'European Distribution Network Study',
          role: 'Project Lead',
          start_date: '2022-02-01',
          end_date: '2022-09-30',
          description:
            'Modelled the European network to decide whether, and where, to open a dedicated distribution centre.',
          technologies_used: [
            'anyLogistix',
            'Network Optimisation',
            'Total Landed Cost Analysis',
            'Excel',
          ],
          highlights: [
            'Recommended a 22,000 m² site in Venlo, approved by the board in late 2022',
            'Cut average lead time to German customers from 3.1 to 1.6 days once it opened',
          ],
        },
      ],
      skills: {
        summary_text:
          'Supply chain generalist with deep planning roots, equally at home in an S&OP meeting, a freight tender or on the warehouse floor.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Planning & Inventory',
            skill_list: [
              'S&OP',
              'Demand Forecasting',
              'Safety-Stock Optimisation',
              'MRP',
              'ABC/XYZ Segmentation',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Logistics & Trade',
            skill_list: [
              'Freight Tendering',
              'Incoterms 2020',
              'Customs and AEO',
              'Barge and Rail Intermodal',
              'Warehouse Design',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Systems',
            skill_list: [
              'SAP S/4HANA',
              'SAP IBP',
              'Power BI',
              'Advanced Excel',
              'Portbase',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Leadership',
            skill_list: [
              'Team Development',
              'Supplier Negotiation',
              'Cross-Functional Workshops',
              'Change Management',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Certified Supply Chain Professional (CSCP)',
          issuing_organization: 'ASCM (APICS)',
          credential_id: 'CSCP-48217',
          date_obtained: '2016-11-14',
        },
        {
          id: 'cert-2',
          name: 'Lean Six Sigma Green Belt',
          issuing_organization: 'IASSC',
          date_obtained: '2018-05-22',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'Arabic', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'English', proficiency: 'Fluent' },
        {
          id: 'lang-3',
          language_name: 'Dutch',
          proficiency: 'Professional Working Proficiency (B2)',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Barge First: Taking Food Containers Off Dutch Roads',
          publisher_or_conference: 'North Sea Logistics Forum 2024',
          publication_date: '2024-10-09',
          description:
            'Talk on the road-to-barge shift at Nordhaven: the contracts, the terminal slots and what went wrong in the first year.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Green Corridor Award',
          awarding_body: 'Rotterdam Sustainable Freight Network',
          date_awarded: '2024-11-28',
          description:
            'For moving more than a third of hinterland container volume from road to inland barge.',
        },
        {
          id: 'award-2',
          name: 'Supply Chain Team of the Year',
          awarding_body: 'Benelux Supply Chain Excellence Awards',
          date_awarded: '2023-06-15',
          description:
            'Shared with the Nordhaven planning team for the S&OP programme.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'NewBridge Mentoring Rotterdam',
          role: 'Volunteer Mentor',
          cause: 'Employment for Newcomers',
          start_date: '2017-01-01',
          end_date: 'Present',
          description:
            'Mentor refugees and recent arrivals with a logistics or engineering background into Dutch jobs.',
          highlights: [
            'Mentored 11 newcomers, eight of whom found logistics jobs within six months',
            'Run Saturday workshops on Dutch CVs, interviews and VCA safety certificates',
          ],
        },
      ],
    },
  },

  // 3. Rachel Goldberg: Clinical Psychologist (PsyD), Boston (US English)
  {
    id: 'rachel-goldberg',
    portrait:
      'a white woman in her late 40s with shoulder-length wavy auburn hair and thin tortoiseshell glasses, wearing a soft grey cardigan over a burgundy blouse, with a warm, attentive smile',
    cv: {
      about_me: {
        full_name: 'Rachel Goldberg',
        target_job_title: 'Clinical Psychologist',
        email: 'rachel.goldberg@email.com',
        phone: '+1 (617) 555-0186',
        address: 'Boston, MA',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/rachel-goldberg-psyd',
          },
        ],
      },
      summary:
        'Licensed clinical psychologist with 17 years of experience treating adults with PTSD, OCD and anxiety disorders. Board certified in cognitive and behavioral psychology, I combine CPT, prolonged exposure and ERP with routine outcome measurement, and I supervise doctoral trainees. I am looking to bring this mix of direct care and program building to a hospital-based trauma service.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Senior Clinical Psychologist',
          company_name: 'Harborline Anxiety & Trauma Associates',
          location: 'Boston, MA',
          start_date: '2015-07-01',
          end_date: 'Present',
          description:
            'Assess and treat adults with PTSD, OCD and anxiety disorders, and supervise doctoral trainees, in a 30-clinician outpatient group practice.',
          highlights: [
            'Carry a weekly caseload of 22 adults using CPT, prolonged exposure and ERP',
            "Supervise four doctoral interns a year and chair the practice's training committee",
            'Take complex referrals from three local hospitals, including first responders and assault survivors',
            'Created a two-week intensive prolonged exposure format for first responders, with 90% completion',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Staff Psychologist',
          company_name: 'Quinsigamond Regional Hospital',
          location: 'Worcester, MA',
          start_date: '2009-09-01',
          end_date: '2015-06-30',
          description:
            'Provided inpatient and outpatient psychological care on a hospital psychiatry service, focusing on trauma and co-occurring substance use.',
          highlights: [
            'Completed 150+ psychological assessments a year, including diagnostic, risk and capacity evaluations',
            'Co-developed trauma-informed care training completed by 300 nursing and medical staff',
            'Helped bring C-SSRS suicide screening to all psychiatric units as a member of the prevention committee',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Postdoctoral Fellow in Clinical Psychology',
          company_name: 'Fenwick Institute for Trauma Recovery',
          location: 'Boston, MA',
          start_date: '2007-09-01',
          end_date: '2009-08-31',
          description:
            'Two-year postdoctoral fellowship in trauma-focused treatment and clinical research.',
          highlights: [
            'Completed 2,000 supervised postdoctoral hours toward Massachusetts licensure',
            'Co-authored a clinic study on early dropout from prolonged exposure therapy',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name:
            'Rutgers University, Graduate School of Applied and Professional Psychology',
          degree_name: 'Doctor of Psychology (PsyD)',
          field_of_study: 'Clinical Psychology',
          start_date: '2002-09-01',
          end_date: '2007-08-31',
          description:
            'APA-accredited program; dissertation on emotional avoidance and dropout in PTSD treatment.',
        },
        {
          id: 'edu-2',
          institution_name: 'Brandeis University',
          degree_name: 'Bachelor of Arts',
          field_of_study: 'Psychology',
          start_date: '1996-09-01',
          end_date: '2000-05-31',
          description: 'Magna cum laude; minor in Sociology.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Group Cognitive Processing Therapy Track',
          role: 'Program Designer and Lead Clinician',
          start_date: '2019-01-07',
          end_date: '2020-12-18',
          description:
            'A 12-week group CPT program that lets patients with PTSD start treatment without waiting for an individual slot.',
          technologies_used: [
            'Cognitive Processing Therapy',
            'PCL-5',
            'PHQ-9',
            'Group Facilitation',
            'Telehealth',
          ],
          highlights: [
            'Enrolled 96 patients in two years, with 74% completing all 12 sessions',
            'Average PCL-5 scores fell 19 points by session 12, and the waitlist dropped from 14 to 5 weeks',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Measurement-Based Care Rollout',
          role: 'Clinical Lead',
          start_date: '2021-03-01',
          end_date: '2022-06-30',
          description:
            "Brought brief outcome measures into every session across the practice's adult services.",
          technologies_used: [
            'PCL-5',
            'OCI-R',
            'GAD-7',
            'EHR-Integrated Forms',
            'Clinician Feedback Reports',
          ],
          highlights: [
            'Raised measure completion from 30% to 88% of sessions within nine months',
            'Set up a monthly report flagging patients who are not improving, for review in supervision',
          ],
        },
      ],
      skills: {
        summary_text:
          'Clinician and supervisor specializing in evidence-based treatment of trauma, OCD and anxiety in adults.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Therapies',
            skill_list: [
              'Cognitive Processing Therapy (CPT)',
              'Prolonged Exposure (PE)',
              'Exposure and Response Prevention (ERP)',
              'CBT',
              'DBT Skills',
              'ACT',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Assessment',
            skill_list: [
              'CAPS-5',
              'SCID-5',
              'MMPI-3',
              'WAIS-IV',
              'Suicide Risk Assessment (C-SSRS)',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Clinical Leadership',
            skill_list: [
              'Doctoral Supervision',
              'Case Consultation',
              'Program Development',
              'Outcome Measurement',
              'Staff Training',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Licensed Psychologist, Health Service Provider',
          issuing_organization:
            'Massachusetts Board of Registration of Psychologists',
          credential_id: 'PSY 10482',
          date_obtained: '2009-11-02',
        },
        {
          id: 'cert-2',
          name: 'Board Certification in Cognitive and Behavioral Psychology',
          issuing_organization:
            'American Board of Professional Psychology (ABPP)',
          date_obtained: '2017-05-19',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'Spanish', proficiency: 'Intermediate' },
        { id: 'lang-3', language_name: 'Hebrew', proficiency: 'Basic' },
      ],
      publications: [
        {
          id: 'pub-1',
          title:
            'Who Leaves Prolonged Exposure Early? Dropout in an Outpatient Trauma Clinic',
          publisher_or_conference: 'Journal of Outpatient Trauma Care',
          publication_date: '2009-04-15',
          description:
            'Study of 210 clinic patients that identified early avoidance as the strongest predictor of dropout.',
        },
        {
          id: 'pub-2',
          title: 'Group CPT in Private Practice: Two Years of Outcomes',
          publisher_or_conference: 'ISTSS Annual Meeting',
          publication_date: '2021-11-04',
          description:
            'Poster on the group CPT track, its completion rates and symptom change.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Clinical Supervisor of the Year',
          awarding_body: 'Harborline Anxiety & Trauma Associates',
          date_awarded: '2022-06-10',
          description:
            'Voted by doctoral interns across three training cohorts.',
        },
        {
          id: 'award-2',
          name: 'Clinical Innovation Award',
          awarding_body: 'New England Trauma Practice Network',
          date_awarded: '2020-10-22',
          description:
            'For the group CPT track that shortened waits for trauma treatment.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Lantern Crisis Line',
          role: 'Volunteer Clinical Supervisor',
          cause: 'Suicide Prevention',
          start_date: '2012-01-01',
          end_date: 'Present',
          description:
            'Provide clinical supervision and training for volunteer counselors on a regional 24-hour crisis line.',
          highlights: [
            'Run monthly case consultation for 40 volunteer crisis counselors',
            'Rewrote the safety-planning training module now used for every new volunteer cohort',
          ],
        },
      ],
    },
  },

  // 4. Mateo Silva: Customer Success Manager (SaaS), Buenos Aires (US English)
  {
    id: 'mateo-silva',
    portrait:
      'an Argentine man in his early 30s with short dark-brown hair, light stubble and a warm olive complexion, wearing a navy quarter-zip sweater over a white collared shirt, with a relaxed, open smile',
    cv: {
      about_me: {
        full_name: 'Mateo Silva',
        target_job_title: 'Customer Success Manager',
        email: 'mateo.silva@email.com',
        phone: '+54 9 11 4387 2916',
        address: 'Buenos Aires, Argentina',
        links: [
          { key: 'LinkedIn', value: 'https://linkedin.com/in/mateo-silva-cs' },
        ],
      },
      summary:
        'Customer success manager with seven years in B2B SaaS, looking after mid-market accounts in the US and Latin America from Buenos Aires. I keep renewals predictable with usage data and honest conversations, and I built the onboarding and health-score processes my teams run on. Fluent in Spanish, English and Portuguese.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Customer Success Manager',
          company_name: 'Convoya',
          location: 'Buenos Aires, Argentina (Remote)',
          start_date: '2022-04-04',
          end_date: 'Present',
          description:
            'Own a book of 45 mid-market accounts worth US$3.2M in ARR across the US, Mexico and Colombia for a fleet-management software company.',
          highlights: [
            'Held gross revenue retention at 94% and net revenue retention at 112% across my book in 2025',
            'Sourced US$410k in expansion revenue from telematics add-ons, closed together with account executives',
            "Saved 7 of 9 at-risk accounts in 2024 with recovery plans agreed with each customer's leadership",
            'Run 150+ business reviews a year with fleet directors and CFOs, in English and Spanish',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Customer Success Specialist',
          company_name: 'Cobre Pagos',
          location: 'Buenos Aires, Argentina',
          start_date: '2019-06-03',
          end_date: '2022-03-31',
          description:
            'Onboarded and supported small and mid-sized merchants on a payments and invoicing platform in Argentina and Brazil.',
          highlights: [
            'Onboarded 300+ merchants, cutting average time to first payment from 21 days to 9',
            'Wrote 60 help-center articles in Spanish and Portuguese that reduced repeat tickets by 18%',
            'Promoted from support agent to customer success specialist within ten months',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Bilingual Customer Support Representative',
          company_name: 'Austral Contact Center',
          location: 'Buenos Aires, Argentina',
          start_date: '2016-02-01',
          end_date: '2019-05-31',
          description:
            'Handled phone and chat support for a US internet provider while completing a degree part-time.',
          highlights: [
            'Took around 60 calls a day with a 92% customer satisfaction score',
            'Coached 15 new hires on the floor as a team buddy in my final year',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Universidad de Buenos Aires',
          degree_name: "Bachelor's Degree (Licenciatura)",
          field_of_study: 'Business Administration',
          start_date: '2012-03-01',
          end_date: '2018-12-14',
          description:
            'Final paper on what drives churn in Argentine subscription businesses.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Customer Health Score Redesign',
          role: 'Project Lead',
          start_date: '2023-02-01',
          end_date: '2023-07-31',
          description:
            'Rebuilt the account health score so CSMs can see churn risk in product usage rather than relying on gut feel.',
          technologies_used: ['Gainsight', 'Salesforce', 'Looker', 'Pendo'],
          highlights: [
            'Back-tested on two years of renewals: the new score flagged 81% of accounts that later churned',
            'Rolled out to all 12 CSMs and built into every quarterly business review',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Spanish-Language Customer Academy',
          role: 'Program Owner',
          start_date: '2024-03-01',
          end_date: '2024-09-30',
          description:
            'A self-serve training academy in Spanish for fleet managers at Latin American customers.',
          technologies_used: [
            'Skilljar',
            'Loom',
            'Zendesk Guide',
            'Google Analytics',
          ],
          highlights: [
            '1,400 users finished at least one course in the first six months',
            'Cut onboarding calls per new account from five to three',
          ],
        },
      ],
      skills: {
        summary_text:
          'Customer success manager who pairs relationship work with data, from health scores to renewal forecasts.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Customer Success',
            skill_list: [
              'Onboarding',
              'Business Reviews (QBRs)',
              'Renewal Forecasting',
              'Churn Analysis',
              'Expansion Planning',
              'Escalation Management',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Tools',
            skill_list: [
              'Gainsight',
              'Salesforce',
              'HubSpot',
              'Zendesk',
              'Looker',
              'Pendo',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Data & Reporting',
            skill_list: [
              'SQL (Basic)',
              'Google Sheets',
              'Cohort Analysis',
              'NPS and CSAT Programs',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Certified Customer Success Manager (CCSM), Level 2',
          issuing_organization: 'SuccessCOACHING',
          date_obtained: '2021-09-14',
        },
        {
          id: 'cert-2',
          name: 'Salesforce Certified Administrator',
          issuing_organization: 'Salesforce',
          date_obtained: '2023-05-30',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'Spanish', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'English', proficiency: 'Fluent (C1)' },
        {
          id: 'lang-3',
          language_name: 'Portuguese',
          proficiency: 'Professional Working Proficiency',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Back-Test Your Health Score Before You Trust It',
          publisher_or_conference: 'Customer Success Meetup Buenos Aires',
          publication_date: '2024-09-19',
          description:
            'Talk on checking a health score against past renewals, with the queries and pitfalls from the Convoya rebuild.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'CSM of the Year',
          awarding_body: 'Convoya',
          date_awarded: '2024-12-12',
          description:
            'Top retention and expansion results among 12 CSMs in 2024.',
        },
        {
          id: 'award-2',
          name: 'Customer Hero Award',
          awarding_body: 'Cobre Pagos',
          date_awarded: '2021-07-08',
          description:
            'Nominated by merchants for onboarding support during the switch to electronic invoicing.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Fundación Puentes Digitales',
          role: 'Volunteer Instructor',
          cause: 'Digital Inclusion',
          start_date: '2020-08-01',
          end_date: 'Present',
          description:
            'Teach online selling basics to small shop owners in Greater Buenos Aires.',
          highlights: [
            'Taught a six-week online sales course to 80 neighborhood shop owners',
            'Helped 25 of them set up online payments and their first social media shop',
          ],
        },
      ],
    },
  },

  // 5. Aisha Bello: Senior Accountant (CPA), Atlanta (US English)
  {
    id: 'aisha-bello',
    portrait:
      'an African-American woman in her mid 30s with shoulder-length natural curly black hair, wearing a tailored navy blazer over a white silk blouse and small gold earrings, with a confident, friendly smile',
    cv: {
      about_me: {
        full_name: 'Aisha Bello',
        target_job_title: 'Senior Accountant',
        email: 'aisha.bello@email.com',
        phone: '+1 (404) 555-0178',
        address: 'Atlanta, GA',
        links: [
          { key: 'LinkedIn', value: 'https://linkedin.com/in/aisha-bello-cpa' },
        ],
      },
      summary:
        'CPA with 12 years in public accounting and corporate finance, currently owning the month-end close for three entities of a $480M medical-supply distributor. I have shortened the close by four days, led ASC 842 adoption and integrated an acquisition, all with clean audits. Ready to step up to an assistant controller role.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Senior Accountant',
          company_name: 'Calder Medical Supply',
          location: 'Atlanta, GA',
          start_date: '2021-02-01',
          end_date: 'Present',
          description:
            'Own the month-end close for three US entities of a $480M medical-supply distributor, reporting to the corporate controller.',
          highlights: [
            'Shortened month-end close from 10 to 6 business days by redesigning the checklist and reconciliations',
            'Automated 40 balance sheet reconciliations in BlackLine, freeing about 25 hours a month',
            'Cut unreconciled cash items from $450k to under $20k within two quarters',
            'Act as main contact for the external audit, with no material weaknesses three years running',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Staff Accountant',
          company_name: 'Redclay Properties',
          location: 'Atlanta, GA',
          start_date: '2018-03-05',
          end_date: '2021-01-29',
          description:
            'Handled general ledger, fixed assets and intercompany accounting for a real estate investment firm with 40 properties.',
          highlights: [
            'Reconciled intercompany balances across 22 entities, clearing a $1.2M backlog of unmatched items',
            'Rebuilt the fixed-asset register in NetSuite for 3,100 assets ahead of a lender audit',
            'Prepared quarterly investor reporting packages for 12 property funds',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Audit Senior',
          company_name: 'Hartwell & Pierce LLP',
          location: 'Atlanta, GA',
          start_date: '2014-09-02',
          end_date: '2018-02-28',
          description:
            'Audited manufacturing and healthcare clients for a regional public accounting firm, promoted from associate in 2016.',
          highlights: [
            'Ran fieldwork on audits of clients with $50M to $600M in revenue, supervising two associates',
            'Passed all four sections of the CPA exam in 14 months while working full time',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name:
            'Georgia State University, J. Mack Robinson College of Business',
          degree_name: 'Master of Professional Accountancy',
          field_of_study: 'Audit and Assurance',
          start_date: '2013-08-19',
          end_date: '2014-07-31',
        },
        {
          id: 'edu-2',
          institution_name: 'Clark Atlanta University',
          degree_name: 'Bachelor of Business Administration',
          field_of_study: 'Accounting',
          start_date: '2009-08-17',
          end_date: '2013-05-18',
          description: 'Graduated cum laude; treasurer of the Accounting Club.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Acquisition Accounting Integration',
          role: 'Accounting Lead',
          start_date: '2023-04-03',
          end_date: '2023-07-31',
          description:
            'Moved the books of an acquired $60M regional distributor onto the group ledger within one quarter of closing.',
          technologies_used: [
            'NetSuite',
            'BlackLine',
            'Purchase Price Allocation',
            'Excel',
          ],
          highlights: [
            'Mapped 1,800 legacy accounts to the group chart of accounts and closed on NetSuite in 75 days',
            'Prepared opening balance sheet support that auditors accepted with no findings',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'ASC 842 Lease Accounting Adoption',
          role: 'Project Lead',
          start_date: '2021-06-01',
          end_date: '2022-03-31',
          description:
            "Brought the company's real estate and equipment leases onto the balance sheet under the new lease standard.",
          technologies_used: ['ASC 842', 'LeaseQuery', 'NetSuite', 'Excel'],
          highlights: [
            'Abstracted 64 leases and booked a $38M right-of-use asset and lease liability on adoption',
            'Wrote the lease accounting policy memo, accepted by auditors with no adjustments',
          ],
        },
      ],
      skills: {
        summary_text:
          'Hands-on senior accountant with a firm grip on US GAAP and a habit of making the close faster and easier to audit.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Accounting & Reporting',
            skill_list: [
              'US GAAP',
              'Month-End Close',
              'Account Reconciliations',
              'ASC 606',
              'ASC 842',
              'Consolidations',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Systems',
            skill_list: [
              'NetSuite',
              'BlackLine',
              'LeaseQuery',
              'Excel (Power Query, XLOOKUP)',
              'Power BI',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Controls & Compliance',
            skill_list: [
              'Internal Controls',
              'Audit Coordination',
              'Sales and Use Tax',
              '1099 Reporting',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Certified Public Accountant (CPA)',
          issuing_organization: 'Georgia State Board of Accountancy',
          credential_id: 'CPA047215',
          date_obtained: '2016-04-11',
        },
        {
          id: 'cert-2',
          name: 'Certified Management Accountant (CMA)',
          issuing_organization: 'Institute of Management Accountants (IMA)',
          date_obtained: '2020-09-24',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'Spanish',
          proficiency: 'Limited Working Proficiency',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Five Changes That Took Four Days Off Our Month-End Close',
          publisher_or_conference: 'Peachtree Finance Forum',
          publication_date: '2024-04-17',
          description:
            'Talk for controllers and close teams on checklists, reconciliation tiers and when automation is worth it.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Excellence in Finance Award',
          awarding_body: 'Calder Medical Supply',
          date_awarded: '2023-12-08',
          description:
            'For the close redesign and the acquisition integration in the same year.',
        },
        {
          id: 'award-2',
          name: 'Audit Associate of the Year',
          awarding_body: 'Hartwell & Pierce LLP',
          date_awarded: '2016-06-30',
          description: 'Chosen from 40 associates in the Atlanta office.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Westside Community Tax Clinic',
          role: 'Volunteer Tax Preparer and Site Reviewer',
          cause: 'Financial Inclusion',
          start_date: '2015-01-10',
          end_date: 'Present',
          description:
            'Prepare and review free tax returns for low-income families through the IRS VITA program.',
          highlights: [
            'Prepare or review 60+ returns each filing season',
            'Helped clients claim about $95,000 in Earned Income Tax Credits in 2025',
          ],
        },
      ],
    },
  },

  // 6. Liam O'Connor: Electrical Site Supervisor, Dublin (Irish English)
  {
    id: 'liam-oconnor',
    portrait:
      'an Irish man in his late 30s with short, slightly tousled light-brown hair, a short reddish-brown beard and fair skin, wearing a hi-vis orange jacket over a navy work polo shirt, with a steady, friendly half-smile',
    cv: {
      about_me: {
        full_name: "Liam O'Connor",
        target_job_title: 'Electrical Site Supervisor',
        email: 'liam.oconnor@email.com',
        phone: '+353 87 214 6630',
        address: 'Dublin, Ireland',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/liam-oconnor-elec',
          },
        ],
      },
      summary:
        'Qualified electrician with 16 years on the tools and on site, the last five supervising electrical packages on data-centre and commercial projects around Dublin. I plan labour and materials, keep crews safe and coordinated with the other trades, and hand over jobs with short snag lists. Spent four years working in Western Australia before coming home.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Electrical Site Supervisor',
          company_name: 'Kilbride Mechanical & Electrical Ltd',
          location: 'Dublin, Ireland',
          start_date: '2021-04-12',
          end_date: 'Present',
          description:
            'Run the electrical package on data-centre and commercial projects for a Dublin M&E contractor, reporting to the project manager.',
          highlights: [
            'Plan weekly labour and materials for crews of up to 45, keeping the electrical package on programme',
            'Reached 410,000 hours without a lost-time injury across three sites',
            'Brought in tablet-based snagging, cutting snag close-out at handover from six weeks to three',
            'Mentor eight apprentices a year; every one has passed their SOLAS phase assessments first time',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Electrical Foreman',
          company_name: 'Liffey Electrical Contractors',
          location: 'Dublin, Ireland',
          start_date: '2015-02-02',
          end_date: '2021-04-02',
          description:
            'Led electrical crews on hospital, school and apartment projects for a mid-sized Dublin contractor.',
          highlights: [
            'Ran a crew of 12 on a 200-bed hospital extension, including fire alarm and emergency lighting',
            'Tested and certified 300+ apartment units to I.S. 10101, the National Wiring Rules',
            'Cut cable waste by about 15% through better take-offs and drum tracking',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Electrician',
          company_name: 'Swan Coast Electrical',
          location: 'Perth, Australia',
          start_date: '2011-03-07',
          end_date: '2015-01-16',
          description:
            'Licensed electrician on mining-camp and commercial projects across Western Australia.',
          highlights: [
            'Installed power and lighting for a 1,200-room accommodation camp in the Pilbara on a fly-in fly-out roster',
            'Got a Western Australian electrical licence within three months and worked to AS/NZS 3000',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Technological University Dublin',
          degree_name: 'Special Purpose Award (Level 7)',
          field_of_study: 'Construction Site Management',
          start_date: '2019-09-02',
          end_date: '2020-06-19',
          description:
            'Part-time evening course covering programming, cost control and health and safety law.',
        },
        {
          id: 'edu-2',
          institution_name: 'SOLAS (formerly FÁS)',
          degree_name: 'Advanced Craft Certificate (QQI Level 6)',
          field_of_study: 'Electrical Apprenticeship',
          start_date: '2006-09-04',
          end_date: '2010-09-30',
          description:
            'Four-year apprenticeship with a Dublin electrical contractor.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Data Hall Electrical Fit-Out, West Dublin',
          role: 'Electrical Site Supervisor',
          start_date: '2023-01-09',
          end_date: '2024-06-28',
          description:
            'Electrical fit-out of a 24MW data hall, from LV switchgear and busbar to UPS, generators and integrated systems testing.',
          technologies_used: [
            'LV Switchgear',
            'Busbar Trunking',
            'UPS Systems',
            'Standby Generators',
            'Integrated Systems Testing',
          ],
          highlights: [
            'Coordinated 45 electricians over two shifts alongside mechanical and controls trades',
            'Passed level 5 integrated systems testing first time and handed over two weeks early',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Office Campus Solar PV and EV Charging Retrofit',
          role: 'Site Supervisor',
          start_date: '2022-03-07',
          end_date: '2022-10-21',
          description:
            'Added 380 kWp of rooftop solar and 60 EV charge points to an office campus that stayed open throughout.',
          technologies_used: [
            'Rooftop Solar PV',
            'EV Charge Points',
            'Dynamic Load Management',
            'Out-of-Hours Shutdown Planning',
          ],
          highlights: [
            'Did all switchover work across four weekends with no unplanned outages for tenants',
            "Cut the campus's grid import by about 28% in its first year",
          ],
        },
      ],
      skills: {
        summary_text:
          'Qualified electrician turned site supervisor, as comfortable reading a single-line diagram as giving a toolbox talk.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Electrical',
            skill_list: [
              'LV Distribution',
              'Switchgear and Busbar',
              'Fire Alarm and Emergency Lighting',
              'Solar PV',
              'EV Charging',
              'Testing and Commissioning',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Site Management',
            skill_list: [
              'Labour Planning',
              'Lookahead Programmes',
              'RAMS',
              'Permits to Work',
              'Snagging and Handover',
              'Subcontractor Coordination',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Standards & Safety',
            skill_list: [
              'I.S. 10101 National Wiring Rules',
              'Construction Safety Regulations',
              'Lock-Out/Tag-Out',
              'Toolbox Talks',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Tools & Software',
            skill_list: [
              'Procore',
              'Bluebeam Revu',
              'MS Project',
              'Megger Test Equipment',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Safe Pass',
          issuing_organization: 'SOLAS',
          date_obtained: '2024-02-15',
          expiration_date: '2028-02-15',
        },
        {
          id: 'cert-2',
          name: 'IOSH Managing Safely',
          issuing_organization:
            'Institution of Occupational Safety and Health (IOSH)',
          date_obtained: '2021-06-18',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'Irish', proficiency: 'Conversational' },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'What a Data-Centre Job Teaches an Apprentice',
          publisher_or_conference: 'Site & Services Ireland',
          publication_date: '2025-03-12',
          description:
            'Short piece on giving apprentices real experience on fast, high-spec projects without cutting corners on safety.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Site Supervisor of the Year',
          awarding_body: 'Building Services Excellence Awards Ireland',
          date_awarded: '2024-11-14',
          description:
            'For the west Dublin data hall, handed over early with no lost-time injuries.',
        },
        {
          id: 'award-2',
          name: 'Safety Leadership Award',
          awarding_body: 'Kilbride Mechanical & Electrical Ltd',
          date_awarded: '2023-01-20',
          description:
            "For the best safety record across the company's sites in 2022.",
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Thornfield Gaels GAA Club',
          role: 'Under-12 Hurling Coach',
          cause: 'Youth Sport',
          start_date: '2018-03-01',
          end_date: 'Present',
          description:
            'Coach underage hurling at the local club and look after its electrical jobs.',
          highlights: [
            'Coach a 30-player under-12 panel at two sessions a week',
            "Fitted LED floodlights at cost, cutting the club's lighting bill by 60%",
          ],
        },
      ],
    },
  },

  // 7. Mei Lin Wong: Chief Financial Officer, Singapore (British English)
  {
    id: 'mei-lin-wong',
    portrait:
      'a Chinese-Singaporean woman in her early 50s with a sleek chin-length black bob touched with a few strands of grey, wearing a tailored charcoal suit jacket over an ivory silk blouse and a fine pearl necklace, with a composed, assured smile',
    cv: {
      about_me: {
        full_name: 'Mei Lin Wong',
        target_job_title: 'Chief Financial Officer',
        email: 'meilin.wong@email.com',
        phone: '+65 9178 3402',
        address: 'Singapore',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/mei-lin-wong-cfo',
          },
        ],
      },
      summary:
        'Chief financial officer of an SGX-listed hospital group, with 29 years across audit, consumer goods and healthcare in South-East Asia. I have taken a company to listing, closed a cross-border hospital acquisition and refinanced more than S$1B of debt. Known for building strong finance teams and giving boards straight answers.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Chief Financial Officer',
          company_name: 'Seri Pacific Healthcare',
          location: 'Singapore',
          start_date: '2018-01-02',
          end_date: 'Present',
          description:
            'Lead finance, treasury, tax, investor relations and procurement for an SGX-listed group running nine hospitals in Singapore, Malaysia and Vietnam.',
          highlights: [
            'Refinanced S$1.1B of debt into sustainability-linked loans, cutting the average borrowing cost by 45 basis points',
            'Kept the group inside all loan covenants through 2020–21 with weekly cash forecasting and capex deferrals',
            'Set up a shared-services centre in Kuala Lumpur, reducing finance cost from 1.8% to 1.1% of revenue',
            'Lifted EBITDA margin from 17% to 21% through group procurement and payer contract reviews',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Finance Director',
          company_name: 'Orchid Pacific Consumer Brands',
          location: 'Singapore',
          start_date: '2004-06-01',
          end_date: '2017-12-29',
          description:
            'Ran reporting, planning and controls for a personal-care company selling in 11 Asian markets, having joined as group financial controller.',
          highlights: [
            'Prepared the group for its 2012 SGX Mainboard listing, including three years of restated audited accounts',
            'Introduced rolling forecasts and driver-based budgets across 11 markets, halving the budget cycle to six weeks',
            'Moved nine subsidiaries onto one SAP instance, bringing the group close down from 15 days to 7',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Audit Manager',
          company_name: 'Lim Carter & Co.',
          location: 'Singapore',
          start_date: '1997-07-01',
          end_date: '2004-05-31',
          description:
            'Joined as an audit associate and rose to manager at a mid-tier Singapore accounting firm.',
          highlights: [
            'Managed audits of SGX-listed manufacturers and property groups with revenue of up to S$2B',
            "Seconded for 18 months to the Shanghai office to audit Singapore groups' joint ventures in China",
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'INSEAD',
          degree_name: 'Executive MBA',
          field_of_study: 'General Management',
          start_date: '2010-05-03',
          end_date: '2011-12-16',
        },
        {
          id: 'edu-2',
          institution_name: 'National University of Singapore',
          degree_name: 'Bachelor of Business Administration (Honours)',
          field_of_study: 'Accountancy',
          start_date: '1993-07-01',
          end_date: '1997-05-31',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Vietnam Hospital Acquisition',
          role: 'Deal Lead',
          start_date: '2022-03-01',
          end_date: '2023-09-30',
          description:
            'The S$420M purchase and integration of a three-hospital group in Ho Chi Minh City.',
          technologies_used: [
            'Financial Due Diligence',
            'DCF and Comparables Valuation',
            'Purchase Price Allocation',
            'Post-Merger Integration',
          ],
          highlights: [
            "Closed at 11.5 times EBITDA, below the board's ceiling of 13 times",
            'Brought the acquired hospitals onto group reporting within five months of completion',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Group Climate Disclosure',
          role: 'Executive Sponsor',
          start_date: '2024-01-15',
          end_date: '2025-03-31',
          description:
            "Built the group's first ISSB-aligned climate disclosures ahead of mandatory climate reporting on SGX.",
          technologies_used: [
            'IFRS S2 (ISSB)',
            'GHG Protocol',
            'Climate Scenario Analysis',
            'Workiva',
          ],
          highlights: [
            'Measured Scope 1 and 2 emissions at all nine hospitals and set a 40% reduction target for 2030',
            'Received limited assurance on the first report with no qualifications',
          ],
        },
      ],
      skills: {
        summary_text:
          'Listed-company CFO with depth in capital markets, M&A and building finance teams across South-East Asia.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Strategic Finance',
            skill_list: [
              'Capital Structure',
              'Sustainability-Linked Financing',
              'M&A and Integration',
              'Investor Relations',
              'Board and Audit Committee Reporting',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Governance & Reporting',
            skill_list: [
              'SFRS(I) / IFRS',
              'SGX Listing Rules',
              'Enterprise Risk Management',
              'ISSB Climate Disclosure',
              'Group Tax',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Finance Operations',
            skill_list: [
              'Shared Services',
              'SAP S/4HANA',
              'Procurement',
              'Treasury and Cash Management',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Chartered Accountant of Singapore (CA Singapore)',
          issuing_organization:
            'Institute of Singapore Chartered Accountants (ISCA)',
          date_obtained: '2001-03-15',
        },
        {
          id: 'cert-2',
          name: 'CFA Charterholder',
          issuing_organization: 'CFA Institute',
          date_obtained: '2006-09-12',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'Mandarin Chinese',
          proficiency: 'Fluent',
        },
        {
          id: 'lang-3',
          language_name: 'Cantonese',
          proficiency: 'Conversational',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: "Financing Hospital Growth in South-East Asia: A CFO's View",
          publisher_or_conference: 'Asia Healthcare Finance Summit 2024',
          publication_date: '2024-05-22',
          description:
            'Keynote on funding hospital expansion through sustainability-linked debt and disciplined M&A.',
        },
        {
          id: 'pub-2',
          title: 'What Sustainability-Linked Loans Really Cost',
          publisher_or_conference: 'ASEAN Finance Leaders Review',
          publication_date: '2023-08-01',
          description:
            'Article on the margin step-downs, reporting burden and assurance costs behind green-labelled debt.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Healthcare CFO of the Year',
          awarding_body: 'Asia Pacific Finance Leadership Awards',
          date_awarded: '2024-10-03',
          description:
            "For the Vietnam acquisition and the group's refinancing programme.",
        },
        {
          id: 'award-2',
          name: 'Best Investor Relations, Mid-Cap',
          awarding_body: 'Singapore Investor Relations Forum',
          date_awarded: '2021-11-18',
          description:
            'Voted by analysts and fund managers covering SGX mid-caps.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Bright Futures Bursary Fund',
          role: 'Honorary Treasurer and Board Member',
          cause: 'Education',
          start_date: '2015-04-01',
          end_date: 'Present',
          description:
            'Oversee the finances of a charity funding school and university bursaries for students from low-income families.',
          highlights: [
            'Chair the finance and investment committee overseeing a S$28M endowment',
            'Introduced an investment policy that has funded over 300 bursaries a year since 2021',
          ],
        },
      ],
    },
  },

  // 8. Ethan Brooks: Cybersecurity Analyst (SOC), Austin (US English)
  {
    id: 'ethan-brooks',
    portrait:
      'a white man in his early 30s with short, neatly cut dark-blond hair, light stubble and black rectangular glasses, wearing a charcoal crew-neck sweater over a light grey button-down shirt, with a calm, slightly reserved smile',
    cv: {
      about_me: {
        full_name: 'Ethan Brooks',
        target_job_title: 'Cybersecurity Analyst',
        email: 'ethan.brooks@email.com',
        phone: '+1 (512) 555-0139',
        address: 'Austin, TX',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/ethan-brooks-sec',
          },
          { key: 'GitHub', value: 'https://github.com/ethanbrooks' },
        ],
      },
      summary:
        'SOC analyst with nine years in IT and security, the last four on a 24/7 team at an Austin payments company. I triage and investigate incidents across endpoint, identity and cloud, and write the Splunk detections and automation that keep alert volume manageable. GCIH certified and working toward a detection engineering role.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Cybersecurity Analyst II',
          company_name: 'Ridgeline Payments',
          location: 'Austin, TX',
          start_date: '2022-05-02',
          end_date: 'Present',
          description:
            "Work in a nine-person, 24/7 security operations center protecting a payments company's cloud and corporate environments.",
          highlights: [
            'Triage 40–60 alerts a shift across Splunk and CrowdStrike, escalating confirmed incidents within 15 minutes',
            'Wrote 35 Splunk detections mapped to MITRE ATT&CK, cutting false positives on top rules by 60%',
            'Automated phishing triage with a Tines playbook that resolves 70% of reported emails without an analyst',
            'Contained a business email compromise within two hours, stopping a $240k fraudulent wire transfer',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'SOC Analyst',
          company_name: 'Watchpoint Managed Security',
          location: 'Austin, TX',
          start_date: '2019-08-05',
          end_date: '2022-04-29',
          description:
            'Monitored client networks for a managed security provider serving 70 mid-sized businesses.',
          highlights: [
            'Handled tier 1 triage of about 900 alerts a week in QRadar and Microsoft Defender',
            'Wrote 25 runbooks that cut new-analyst onboarding from eight weeks to five',
            'Moved to tier 2 after 18 months, taking over ransomware and malware investigations',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'IT Support Specialist',
          company_name: 'Mesquite & Pine Architects',
          location: 'Austin, TX',
          start_date: '2017-06-12',
          end_date: '2019-07-26',
          description:
            'Supported 180 staff across three offices as one of a two-person IT team.',
          highlights: [
            'Rolled out MFA and a password manager to all 180 users with no lockout downtime',
            'Resolved 25+ tickets a day across Windows, macOS, Microsoft 365 and office networks',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Texas State University',
          degree_name: 'Bachelor of Science',
          field_of_study: 'Computer Information Systems',
          start_date: '2013-08-26',
          end_date: '2017-05-13',
          description:
            'Minor in Criminal Justice; competed twice in the Southwest regional Collegiate Cyber Defense Competition.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Home Detection Lab',
          role: 'Personal Project',
          repository_url: 'https://github.com/ethanbrooks/detection-lab',
          start_date: '2023-01-01',
          end_date: 'Present',
          description:
            'A home lab that runs simulated attacks against a small Active Directory domain to build and test detection rules.',
          technologies_used: [
            'Splunk',
            'Sysmon',
            'Atomic Red Team',
            'Sigma',
            'Proxmox',
            'Python',
          ],
          highlights: [
            'Published 40 Sigma rules with test cases, now used by two local SOC teams',
            'Documented each rule with its ATT&CK technique and the log source it depends on',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Cloud Logging Gap Assessment',
          role: 'Lead Analyst',
          start_date: '2024-02-01',
          end_date: '2024-06-28',
          description:
            'Mapped AWS and Okta logging against ATT&CK cloud techniques to find blind spots in detection.',
          technologies_used: [
            'AWS CloudTrail',
            'Amazon GuardDuty',
            'Okta',
            'Splunk',
            'MITRE ATT&CK Navigator',
          ],
          highlights: [
            'Found 14 gaps, including unlogged S3 data events in two production accounts',
            'Closed 11 within a quarter, raising cloud technique coverage from 38% to 71%',
          ],
        },
      ],
      skills: {
        summary_text:
          'SOC analyst who splits time between incident response and writing the detections that make the next alert better.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Security Operations',
            skill_list: [
              'Alert Triage',
              'Incident Response',
              'Threat Hunting',
              'Phishing Analysis',
              'Malware Triage',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Security Tools',
            skill_list: [
              'Splunk',
              'CrowdStrike Falcon',
              'Microsoft Defender',
              'Tines',
              'Wireshark',
              'Velociraptor',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Detection & Cloud',
            skill_list: [
              'Sigma',
              'MITRE ATT&CK',
              'AWS CloudTrail and GuardDuty',
              'Okta',
              'Active Directory',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Scripting & Query',
            skill_list: ['Python', 'PowerShell', 'SPL', 'KQL', 'Bash'],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'GIAC Certified Incident Handler (GCIH)',
          issuing_organization: 'GIAC',
          credential_id: '41827',
          date_obtained: '2023-10-17',
          expiration_date: '2027-10-31',
        },
        {
          id: 'cert-2',
          name: 'CompTIA Security+',
          issuing_organization: 'CompTIA',
          credential_id: 'COMP001021894527',
          date_obtained: '2019-03-22',
          expiration_date: '2028-03-22',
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
          title: 'Catching OAuth Consent Phishing in Okta and Microsoft 365',
          publisher_or_conference: 'Austin Blue Team Meetup',
          publication_date: '2025-02-20',
          url: 'https://github.com/ethanbrooks/talks',
          description:
            'Talk walking through the log sources, detection logic and false positives behind a real consent-phishing case.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Analyst of the Quarter',
          awarding_body: 'Watchpoint Managed Security',
          date_awarded: '2021-07-09',
          description:
            'For leading the response to a ransomware outbreak at a manufacturing client.',
        },
        {
          id: 'award-2',
          name: 'First Place, Defense Track',
          awarding_body: 'Hill Country Blue Team CTF',
          date_awarded: '2023-09-23',
          description: 'Won with two teammates, out of 38 teams.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'CyberSafe Seniors Austin',
          role: 'Volunteer Instructor',
          cause: 'Digital Safety for Older Adults',
          start_date: '2021-01-01',
          end_date: 'Present',
          description:
            'Teach older adults how to spot scams and keep their accounts secure.',
          highlights: [
            'Teach monthly workshops on scams and account security at four Austin senior centers',
            'Helped 50+ attendees set up MFA or recover hacked email and social accounts',
          ],
        },
      ],
    },
  },

  // 9. Zara Ahmed: Journalist turned Content Strategist, London (British English)
  {
    id: 'zara-ahmed',
    portrait:
      'a British-Pakistani woman in her late 20s with long dark-brown hair worn loose past her shoulders, wearing a mustard knit jumper under an open camel blazer, with a bright, curious smile',
    cv: {
      about_me: {
        full_name: 'Zara Ahmed',
        target_job_title: 'Content Strategist',
        email: 'zara.ahmed@email.com',
        phone: '+44 7700 900627',
        address: 'London, UK',
        links: [
          { key: 'Portfolio', value: 'https://zaraahmedwrites.co.uk' },
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/zara-ahmed-content',
          },
        ],
      },
      summary:
        'Content strategist and former news reporter with seven years of writing for large audiences, first on regional and national news desks and, since 2024, at a consumer money app. I plan, commission and edit guides and in-app copy that people understand on first read, and I measure what works. Now looking to lead a content design team.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Content Strategist',
          company_name: 'Sixpence',
          location: 'London, UK',
          start_date: '2024-03-04',
          end_date: 'Present',
          description:
            'Plan and edit the editorial and product content for a consumer money app with 1.2 million UK users.',
          highlights: [
            'Built the content strategy for the Money Guides hub, growing organic traffic from 40k to 310k monthly visits',
            'Commission and edit 15 freelance writers, with every guide fact-checked and signed off by compliance',
            'Rewrote onboarding copy with the product team, lifting account completion by 9 percentage points',
            'Run a quarterly content audit that has retired 180 outdated pages and merged 60 duplicates',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Consumer Affairs Reporter',
          company_name: 'The Metropolitan Post',
          location: 'London, UK',
          start_date: '2021-04-12',
          end_date: '2024-02-23',
          description:
            'Reported on consumer rights, housing and the cost of living for a national news website with eight million monthly readers.',
          highlights: [
            'Exposed hidden exit fees at three energy suppliers, which then refunded more than 20,000 customers',
            "Created a reader-question series on renting that became the site's most-read money format in 2023",
            'Filed up to 12 stories a week, with explainers regularly in the top ten for search traffic',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Reporter',
          company_name: 'The Aire Valley Echo',
          location: 'Bradford, UK',
          start_date: '2019-07-01',
          end_date: '2021-04-02',
          description:
            'Covered courts, council and community news for a regional daily paper and its website, having joined as a trainee.',
          highlights: [
            'Covered Bradford Crown Court and city council meetings, filing up to five stories a day',
            "Produced the paper's first Urdu-English community health series during the pandemic, reaching 90,000 readers",
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'University of Leeds',
          degree_name: 'Bachelor of Arts (Hons)',
          field_of_study: 'Journalism',
          start_date: '2016-09-19',
          end_date: '2019-06-28',
          description:
            'First-class honours; news editor of the student newspaper in my final year.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Cost-of-Living Explainer Series',
          role: 'Lead Reporter',
          project_url: 'https://zaraahmedwrites.co.uk/cost-of-living',
          start_date: '2022-09-01',
          end_date: '2023-10-31',
          description:
            "A 40-part series answering readers' questions on bills, renting and benefits during the cost-of-living crisis.",
          technologies_used: [
            'Reader Surveys',
            'Google Trends',
            'Chartbeat',
            'Datawrapper',
          ],
          highlights: [
            'Drew 4.2 million page views and 11,000 reader questions over 14 months',
            'Won the consumer journalism prize at the UK Personal Finance Media Awards 2023',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'In-App Content Library',
          role: 'Content Lead',
          start_date: '2024-09-02',
          end_date: '2025-04-30',
          description:
            'One library of in-app messages, error states and help articles, written in a single plain-English voice.',
          technologies_used: [
            'Figma',
            'Contentful',
            'Notion',
            'Readability Testing',
          ],
          highlights: [
            'Brought 1,400 strings into one library, each with an owner and a review date',
            "Cut 'I don't understand' support contacts by 22% in six months",
          ],
        },
      ],
      skills: {
        summary_text:
          'Former news reporter who now plans, writes and measures content that has to be both accurate and easy to read.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Content Strategy',
            skill_list: [
              'Content Audits',
              'Editorial Planning',
              'SEO and Search Intent',
              'Information Architecture',
              'Voice and Style Guides',
              'Content Design',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Writing & Editing',
            skill_list: [
              'News Reporting',
              'Explainers',
              'UX Writing',
              'Sub-Editing',
              'Plain English',
              'Interviewing',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Tools',
            skill_list: [
              'Contentful',
              'WordPress',
              'Google Analytics 4',
              'Semrush',
              'Figma',
              'Datawrapper',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'NCTJ Diploma in Journalism (Gold Standard)',
          issuing_organization:
            'National Council for the Training of Journalists',
          date_obtained: '2019-06-14',
        },
        {
          id: 'cert-2',
          name: 'Google Analytics Certification',
          issuing_organization: 'Google',
          date_obtained: '2026-01-20',
          expiration_date: '2027-01-20',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'Urdu',
          proficiency: 'Fluent (spoken), Intermediate (written)',
        },
        {
          id: 'lang-3',
          language_name: 'Punjabi',
          proficiency: 'Conversational',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title:
            "Your Energy Exit Fee May Be Unfair. Here's How to Get It Back",
          publisher_or_conference: 'The Metropolitan Post',
          publication_date: '2022-10-18',
          url: 'https://zaraahmedwrites.co.uk/energy-exit-fees',
          description:
            'The investigation behind the supplier refunds, with a step-by-step guide for readers.',
        },
        {
          id: 'pub-2',
          title:
            'From Newsroom to Product Team: What Reporters Bring to Content Design',
          publisher_or_conference: 'Content Strategy London Meetup',
          publication_date: '2025-06-11',
          description:
            'Talk on carrying reporting habits, such as sourcing, fact-checking and plain headlines, into product content.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Consumer Journalism Award',
          awarding_body: 'UK Personal Finance Media Awards',
          date_awarded: '2023-11-23',
          description:
            'For the cost-of-living explainer series and the energy exit-fee investigation.',
        },
        {
          id: 'award-2',
          name: 'Rising Star',
          awarding_body: 'Northern Regional News Awards',
          date_awarded: '2021-03-25',
          description:
            'For community health reporting in Urdu and English during the pandemic.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Open Newsroom Youth Project',
          role: 'Volunteer Journalism Mentor',
          cause: 'Youth Media Literacy',
          start_date: '2022-01-15',
          end_date: 'Present',
          description:
            'Run journalism workshops for secondary school students in east London.',
          highlights: [
            'Run fortnightly workshops for 15 Year 10 and 11 students in Tower Hamlets',
            'Edited a student-written zine on local housing, delivered to 2,000 homes',
          ],
        },
      ],
    },
  },

  // 10. Robert Hayes: Director of Operations (logistics), Denver (US English)
  {
    id: 'robert-hayes',
    portrait:
      'a white man in his late 50s with short, neatly combed grey hair and a clean-shaven, lightly lined face, wearing a navy blazer over a light blue open-collar shirt, with a steady, confident smile',
    cv: {
      about_me: {
        full_name: 'Robert Hayes',
        target_job_title: 'Director of Operations',
        email: 'robert.hayes@email.com',
        phone: '+1 (303) 555-0127',
        address: 'Denver, CO',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/robert-hayes-ops',
          },
        ],
      },
      summary:
        'Director of operations with over 30 years in warehousing and distribution, now running eight distribution centers and 1,100 people for a Mountain West 3PL. I have opened new sites, brought in automation and more than halved injury rates without losing sight of cost per unit. Looking for a VP of Operations role with a growing logistics or retail business.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Director of Operations',
          company_name: 'Front Range Fulfillment Partners',
          location: 'Denver, CO',
          start_date: '2016-03-07',
          end_date: 'Present',
          description:
            'Run day-to-day operations for a third-party logistics company with eight distribution centers, 1,100 employees and 4.2 million sq ft across the Mountain West.',
          highlights: [
            'Opened distribution centers in Salt Lake City, Phoenix and Boise, each on time and under budget',
            'Raised network order accuracy from 99.2% to 99.8% while volume grew 70% over five years',
            'Cut the OSHA recordable rate from 5.1 to 2.3 through a supervisor-led safety program',
            'Sponsored a new WMS and labor management system, lifting units per labor hour by 18%',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Regional Operations Manager',
          company_name: 'Summit Wholesale Distribution',
          location: 'Aurora, CO',
          start_date: '2004-11-01',
          end_date: '2016-02-26',
          description:
            'Managed four foodservice distribution centers and a 160-truck private fleet across Colorado and Wyoming.',
          highlights: [
            'Cut cost per case delivered by 14% through route optimization and a backhaul program',
            'Opened a 380,000 sq ft cold-storage distribution center in Commerce City in 2011',
            'Brought driver turnover down from 48% to 22% with a new pay structure and home-daily routes',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Warehouse Operations Manager',
          company_name: 'Platte Valley Grocers',
          location: 'Denver, CO',
          start_date: '1996-04-01',
          end_date: '2004-10-29',
          description:
            'Ran a 600,000 sq ft grocery distribution center serving 140 stores in Colorado and Nebraska.',
          highlights: [
            'Managed three shifts and 220 associates shipping 90,000 cases a day',
            "Implemented the company's first RF scanning system, cutting mis-picks by 60%",
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'University of Denver, Daniels College of Business',
          degree_name: 'Master of Business Administration',
          field_of_study: 'Operations Management',
          start_date: '1999-09-07',
          end_date: '2002-06-08',
          description: 'Evening program, completed while working full time.',
        },
        {
          id: 'edu-2',
          institution_name: 'Colorado State University',
          degree_name: 'Bachelor of Science',
          field_of_study: 'Business Administration',
          start_date: '1986-08-25',
          end_date: '1990-05-12',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Peak Season Readiness Program',
          role: 'Executive Owner',
          start_date: '2024-08-01',
          end_date: '2025-01-15',
          description:
            'A repeatable plan for the November–December peak, covering seasonal labor, overflow space and carrier capacity.',
          technologies_used: [
            'Labor Planning Models',
            'Staffing Agency Partnerships',
            'Yard Management',
            'Carrier Capacity Agreements',
          ],
          highlights: [
            'Hired and trained 1,400 seasonal associates in six weeks for the 2024 peak',
            'Shipped 99.6% of peak orders on time with no client penalties',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Autonomous Mobile Robot Pilot',
          role: 'Project Sponsor',
          start_date: '2022-05-02',
          end_date: '2023-02-28',
          description:
            'A pilot of 40 autonomous mobile robots for each-picking in the Denver e-commerce center.',
          technologies_used: [
            'Autonomous Mobile Robots (AMRs)',
            'WMS Integration',
            'Time-and-Motion Studies',
            'ROI Modeling',
          ],
          highlights: [
            'Doubled pick rates in the pilot zone from 90 to 185 units per hour',
            'Paid back in 22 months, and the rollout was approved for two more sites',
          ],
        },
      ],
      skills: {
        summary_text:
          'Operations leader who has run warehouses and fleets for three decades and still walks the floor every week.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Operations Leadership',
            skill_list: [
              'Multi-Site Management',
              'P&L Ownership',
              'Budgeting and Capex',
              'Safety Leadership',
              'Workforce Planning',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Logistics',
            skill_list: [
              'Warehouse Design',
              'Transportation Management',
              'Cold Chain',
              'E-Commerce Fulfillment',
              'Carrier Negotiations',
              'Peak Planning',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Methods & Systems',
            skill_list: [
              'Lean',
              'Six Sigma',
              'WMS',
              'Labor Management Systems',
              'Warehouse Automation',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Certified in Logistics, Transportation and Distribution (CLTD)',
          issuing_organization: 'ASCM',
          date_obtained: '2017-08-21',
        },
        {
          id: 'cert-2',
          name: 'Certified Six Sigma Black Belt (CSSBB)',
          issuing_organization: 'ASQ',
          date_obtained: '2010-03-12',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'Spanish',
          proficiency: 'Working Proficiency',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Hiring 1,400 People in Six Weeks: What Peak Taught Us',
          publisher_or_conference: 'Rocky Mountain Logistics Summit 2025',
          publication_date: '2025-04-09',
          description:
            'Talk on seasonal hiring, training and retention at scale in a tight labor market.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Operations Leader of the Year',
          awarding_body: 'Mountain West Supply Chain Awards',
          date_awarded: '2023-10-12',
          description:
            'For network growth, the robot pilot and safety results at Front Range.',
        },
        {
          id: 'award-2',
          name: 'Safety Excellence Award',
          awarding_body: 'Colorado Warehouse Safety Council',
          date_awarded: '2021-05-20',
          description:
            'For cutting recordable injuries across all Front Range sites by more than half.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Mile High Community Pantry Network',
          role: 'Board Member and Operations Advisor',
          cause: 'Hunger Relief',
          start_date: '2017-01-01',
          end_date: 'Present',
          description:
            'Advise a network of food pantries on warehousing, transport and volunteer scheduling.',
          highlights: [
            'Redesigned the main warehouse layout, raising monthly distribution from 600,000 to 900,000 pounds',
            'Recruited 12 logistics companies to donate trucks and drivers for rural deliveries',
          ],
        },
      ],
    },
  },
];
