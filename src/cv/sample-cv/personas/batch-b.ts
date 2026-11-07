import type { SamplePersona } from '../sample-persona';

export const PERSONAS_B: SamplePersona[] = [
  // 1. Amara Nwosu: ICU Registered Nurse, Houston
  {
    id: 'amara-nwosu',
    portrait:
      'a Nigerian-American woman in her early 30s with long box braids pulled back into a low bun, wearing navy blue scrubs with a stethoscope around her neck, with a calm, reassuring smile',
    cv: {
      about_me: {
        full_name: 'Amara Nwosu',
        target_job_title: 'ICU Registered Nurse',
        email: 'amara.nwosu@email.com',
        phone: '(713) 555-0142',
        address: 'Houston, TX',
        links: [
          { key: 'LinkedIn', value: 'https://linkedin.com/in/amara-nwosu-rn' },
        ],
      },
      summary:
        'CCRN-certified critical care nurse with ten years of bedside experience, the last eight in medical and cardiovascular ICUs at Level I trauma and tertiary centers. Comfortable with high-acuity patients on ventilators, vasoactive drips, CRRT and ECMO. Known on the unit as a steady charge nurse and preceptor who turns quality data into practical changes at the bedside.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Registered Nurse, Medical ICU',
          company_name: 'Bayou City Medical Center',
          location: 'Houston, TX',
          start_date: '2021-03-01',
          end_date: 'Present',
          description:
            'Bedside and relief charge nurse in a 36-bed medical ICU at a Level I trauma center, caring for two critically ill adults per shift.',
          highlights: [
            'Care for patients on mechanical ventilation, CRRT, ECMO and multiple vasoactive infusions',
            'Run the unit as relief charge nurse, coordinating staffing and bed flow for 36 beds',
            'Precepted 14 new graduate and transfer nurses; all completed orientation on schedule',
            'Raised SEP-1 sepsis bundle compliance on the unit from 68% to 91% through huddle audits',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Registered Nurse, Cardiovascular ICU',
          company_name: 'Gulf Coast Heart Institute',
          location: 'Houston, TX',
          start_date: '2018-06-01',
          end_date: '2021-02-28',
          description:
            'Cared for post-operative cardiac surgery patients, including CABG, valve replacement and LVAD implantation, in a 24-bed CVICU.',
          highlights: [
            'Recovered fresh open-heart patients from the OR, managing chest tubes, pacing wires and IABPs',
            'Joined the hospital COVID-19 surge team in 2020, floating to proned and ventilated patients',
            'Earned CCRN certification in 2019 and became a unit super-user for the Epic upgrade',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Registered Nurse, Medical-Surgical Telemetry',
          company_name: 'Memorial Ridge Hospital',
          location: 'Sugar Land, TX',
          start_date: '2016-08-01',
          end_date: '2018-05-31',
          description:
            'Started as a new graduate nurse on a 32-bed telemetry unit, caring for five to six cardiac and medical patients per shift.',
          highlights: [
            'Completed a 12-month nurse residency program and joined the unit practice council',
            'Interpreted cardiac rhythms and titrated heparin and diltiazem drips per protocol',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Prairie View A&M University',
          degree_name: 'Bachelor of Science in Nursing (BSN)',
          field_of_study: 'Nursing',
          start_date: '2012-08-01',
          end_date: '2016-05-15',
          gpa: '3.7',
          description:
            'Studied at the College of Nursing in the Texas Medical Center; graduated cum laude and passed the NCLEX-RN on the first attempt.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'CLABSI Reduction Initiative',
          role: 'Unit Practice Council Co-Lead',
          start_date: '2023-01-01',
          end_date: '2023-12-31',
          description:
            'A unit-wide quality project to standardize CHG bathing and central line dressing care in the medical ICU.',
          technologies_used: [
            'CHG bathing protocol',
            'Central line maintenance bundle',
            'PDSA cycles',
            'Epic flowsheet audits',
            'Run charts',
          ],
          highlights: [
            'Cut CLABSI from 2.1 to 0.6 per 1,000 line days over 12 months',
            'Trained 90 nurses and techs through short bedside huddles across all shifts',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Early Mobility for Ventilated Patients',
          role: 'Project Nurse',
          start_date: '2024-03-01',
          end_date: '2025-02-28',
          description:
            'Worked with physical and respiratory therapy to roll out a nurse-driven mobility protocol based on the ICU Liberation (ABCDEF) bundle.',
          technologies_used: [
            'ABCDEF bundle',
            'RASS and CAM-ICU',
            'Spontaneous awakening and breathing trials',
            'Epic order sets',
          ],
          highlights: [
            'Reduced average ventilator days from 6.8 to 5.4 in the first six months',
            'Got 72% of eligible ventilated patients sitting at the edge of the bed by day three',
          ],
        },
      ],
      skills: {
        summary_text:
          'Critical care nursing across medical and cardiovascular ICUs, with charge, precepting and quality improvement experience.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Critical Care',
            skill_list: [
              'Mechanical ventilation',
              'Vasoactive titration',
              'CRRT',
              'ECMO',
              'Sepsis management',
              'Post-cardiac surgery care',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Monitoring & Devices',
            skill_list: [
              'Arterial and central lines',
              'Pulmonary artery catheters',
              'IABP',
              'Impella',
              'Cardiac rhythm interpretation',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Systems & Documentation',
            skill_list: [
              'Epic',
              'Pyxis MedStation',
              'Alaris infusion pumps',
              'Vocera',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Leadership',
            skill_list: [
              'Charge nursing',
              'Precepting',
              'Rapid response',
              'Family communication',
              'Quality improvement',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Critical Care Registered Nurse (CCRN, Adult)',
          issuing_organization:
            'American Association of Critical-Care Nurses (AACN)',
          credential_id: '0341987',
          date_obtained: '2019-09-14',
          expiration_date: '2028-09-30',
        },
        {
          id: 'cert-2',
          name: 'Registered Nurse License (Multistate)',
          issuing_organization: 'Texas Board of Nursing',
          credential_id: '912473',
          date_obtained: '2016-07-20',
          expiration_date: '2028-01-31',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'Igbo', proficiency: 'Conversational' },
        {
          id: 'lang-3',
          language_name: 'Spanish',
          proficiency: 'Basic (medical Spanish)',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title:
            'Making CHG Bathing Stick: A Nurse-Led Approach to CLABSI Reduction in a Medical ICU',
          publisher_or_conference:
            'AACN National Teaching Institute & Critical Care Exposition 2024',
          publication_date: '2024-05-20',
          description:
            "Poster presenting the unit's 12-month bundle results and the huddle-based training model behind them.",
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Excellence in Critical Care Nursing Award',
          awarding_body: 'Bayou City Medical Center',
          date_awarded: '2024-05-08',
          description:
            'Chosen by peers and nursing leadership during Nurses Week for clinical skill and the CLABSI project.',
        },
        {
          id: 'award-2',
          name: 'Preceptor of the Year',
          awarding_body: 'Bayou City Medical Center',
          date_awarded: '2022-11-15',
          description:
            'Recognized for orientation outcomes and new graduate retention on the medical ICU.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Third Ward Community Health Fair',
          role: 'Volunteer Registered Nurse',
          cause: 'Community Health',
          start_date: '2019-03-01',
          end_date: 'Present',
          description:
            "Run blood pressure and glucose screening stations at quarterly free health fairs in Houston's Third Ward.",
          highlights: [
            'Screen 60 to 80 adults per event and refer high readings to partner clinics',
            'Recruit and schedule a rotating group of 12 nurse volunteers from the ICU',
          ],
        },
      ],
    },
  },

  // 2. James Whitfield: Head of Physics, Manchester (British English)
  {
    id: 'james-whitfield',
    portrait:
      'a white British man in his mid 40s with short, greying brown hair and light stubble, wearing a navy V-neck jumper over a light blue collared shirt, with a friendly, approachable smile',
    cv: {
      about_me: {
        full_name: 'James Whitfield',
        target_job_title: 'Head of Physics',
        email: 'james.whitfield@email.com',
        phone: '+44 7700 900461',
        address: 'Manchester, UK',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/james-whitfield-physics',
          },
        ],
      },
      summary:
        'Physics teacher with 22 years in Greater Manchester state schools and nine years leading a department of six. I care about clear explanations, regular practical work and getting more students, especially girls, to choose A-level physics. Under my leadership, A-level and GCSE results have risen steadily while the department has stayed fully staffed with specialists.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Head of Physics',
          company_name: 'Kingsway Park Academy',
          location: 'Manchester, UK',
          start_date: '2017-09-01',
          end_date: 'Present',
          description:
            'Lead a team of six physics specialists at an 11–18 academy of 1,450 students within the Pennine Learning Trust.',
          highlights: [
            'Raised A-level physics grades A*–B from 41% to 63% between 2019 and 2025',
            'Grew Year 12 physics numbers from 18 to 44 students, with girls now 38% of the cohort',
            'Rewrote the KS3 curriculum around retrieval practice and the GCSE required practicals',
            'Mentored nine trainees and early career teachers; seven still teach physics locally',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Teacher of Physics and KS4 Science Coordinator',
          company_name: "St Aidan's High School",
          location: 'Stockport, UK',
          start_date: '2010-09-01',
          end_date: '2017-08-31',
          description:
            'Taught physics to GCSE and A-level and coordinated the combined science programme for 270 students a year.',
          highlights: [
            'Lifted GCSE science A*–C from 58% to 71% over three years',
            'Planned the move to the 2016 GCSE specifications, writing schemes of work for Years 9 and 10',
            'Started a lunchtime astronomy club and organised annual Year 10 visits to Jodrell Bank',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Teacher of Science',
          company_name: 'Moorfield Community College',
          location: 'Bolton, UK',
          start_date: '2004-09-01',
          end_date: '2010-08-31',
          description:
            'Completed my induction year here and taught science across Years 7 to 11, adding A-level physics from my third year.',
          highlights: [
            'Taught biology, chemistry and physics to mixed-ability classes of up to 32',
            'Introduced data loggers into Year 9 practicals after securing a £4,000 equipment grant',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'University of Manchester',
          degree_name: 'Postgraduate Certificate in Education (PGCE)',
          field_of_study: 'Secondary Physics with Science',
          start_date: '2003-09-01',
          end_date: '2004-06-30',
          description:
            'School placements in Salford and Trafford, leading to recommendation for Qualified Teacher Status.',
        },
        {
          id: 'edu-2',
          institution_name: 'University of Leeds',
          degree_name: 'BSc (Hons)',
          field_of_study: 'Physics',
          start_date: '2000-10-01',
          end_date: '2003-06-30',
          gpa: 'Upper Second-Class (2:1)',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Girls into Physics',
          role: 'Project Lead',
          start_date: '2021-09-01',
          end_date: '2024-07-31',
          description:
            'A three-year programme to raise the number of girls choosing A-level physics, built on pupil voice research and links with local employers.',
          technologies_used: [
            'Pupil voice surveys',
            'Isaac Physics',
            'Gatsby careers benchmarks',
            'Employer mentoring',
            'Option-choice data analysis',
          ],
          highlights: [
            'More than doubled the number of girls taking A-level physics, from 7 to 17',
            'Paired Year 11 girls with engineers from four local firms for termly mentoring',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'KS3 Practical Skills Framework',
          role: 'Author and Trust Science Lead',
          start_date: '2022-09-01',
          end_date: '2023-07-31',
          description:
            'A shared practical skills curriculum and assessment for Years 7 to 9, now used by five schools in the trust.',
          technologies_used: [
            'Curriculum mapping',
            'Retrieval practice',
            'Data loggers',
            'Microsoft Forms',
            'Moderation workshops',
          ],
          highlights: [
            'Wrote 24 core practicals with teacher guides, technician lists and marking rubrics',
            'Ran moderation sessions for 30 science teachers across the five schools',
          ],
        },
      ],
      skills: {
        summary_text:
          'Experienced physics specialist and middle leader, comfortable teaching every key stage and leading a department through curriculum change.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Teaching',
            skill_list: [
              'A-level Physics (AQA)',
              'GCSE Physics and Combined Science',
              'Required practicals',
              'Retrieval practice',
              'Adaptive teaching for SEND',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Leadership',
            skill_list: [
              'Department leadership',
              'Curriculum design',
              'Lesson observation and coaching',
              'ECT mentoring',
              'Budget management',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Assessment & Data',
            skill_list: [
              'Exam results analysis',
              'Moderation',
              'Intervention planning',
              'SISRA Analytics',
              'Excel',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Classroom Technology',
            skill_list: [
              'Isaac Physics',
              'Google Classroom',
              'PASCO data loggers',
              'PhET simulations',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Qualified Teacher Status (QTS)',
          issuing_organization: 'Department for Education',
          credential_id: 'TRN 0412873',
          date_obtained: '2004-07-01',
        },
        {
          id: 'cert-2',
          name: 'National Professional Qualification for Senior Leadership (NPQSL)',
          issuing_organization: 'Department for Education',
          date_obtained: '2023-07-14',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'French',
          proficiency: 'Intermediate (B1)',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title:
            'Making Required Practicals Stick: Retrieval Practice in the Physics Lab',
          publisher_or_conference: 'School Science Review',
          publication_date: '2023-03-01',
          description:
            'Article on low-stakes quizzing about practical methods and its effect on Year 11 exam answers.',
        },
        {
          id: 'pub-2',
          title: 'Why Girls Leave Physics at 16, and What Keeps Them',
          publisher_or_conference: 'ASE Annual Conference 2025',
          publication_date: '2025-01-09',
          description:
            'Workshop sharing the pupil voice findings and option-choice data from the Girls into Physics programme.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Outstanding Middle Leader Award',
          awarding_body: 'Pennine Learning Trust',
          date_awarded: '2023-07-12',
          description:
            'Trust-wide award for raising physics outcomes and leading the KS3 practical framework.',
        },
        {
          id: 'award-2',
          name: 'Greater Manchester Science Teacher of the Year',
          awarding_body: 'Northern STEM Education Network',
          date_awarded: '2021-06-25',
          description:
            'Nominated by students and colleagues for classroom practice and outreach with local primary schools.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Salford Young Scientists',
          role: 'Volunteer Club Leader',
          cause: 'Science Education',
          start_date: '2015-01-01',
          end_date: 'Present',
          description:
            'Run a monthly Saturday science club for primary pupils at a community centre in Salford.',
          highlights: [
            'Plan hands-on sessions on circuits, rockets and the solar system for 25 children aged 8 to 11',
            'Bring sixth-form physics students along as helpers, giving them early teaching experience',
          ],
        },
      ],
    },
  },

  // 3. Isabella Rossi: Architect, Milan (British English)
  {
    id: 'isabella-rossi',
    portrait:
      'an Italian woman in her mid 30s with long, wavy dark brown hair worn loose, wearing a black crew-neck top under a tailored camel blazer and thin tortoiseshell glasses, with a poised, thoughtful smile',
    cv: {
      about_me: {
        full_name: 'Isabella Rossi',
        target_job_title: 'Architect',
        email: 'isabella.rossi@email.com',
        phone: '+39 347 812 4593',
        address: 'Milan, Italy',
        links: [
          { key: 'Portfolio', value: 'https://isabellarossi.studio' },
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/isabella-rossi-arch',
          },
        ],
      },
      summary:
        'Registered architect with ten years of practice in Milan and Rotterdam, specialising in adaptive reuse and low-carbon housing. Experienced in taking projects from concept design through permitting and site supervision, particularly on complex existing buildings where engineers, contractors and heritage officers must agree. Recent work includes the conversion of a 1920s silk mill into 48 apartments.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Project Architect, Associate',
          company_name: 'Studio Ferrandi Architetti',
          location: 'Milan, Italy',
          start_date: '2021-04-01',
          end_date: 'Present',
          description:
            'Lead architect on residential and adaptive reuse projects of €5–25m at a 30-person practice, managing a team of four.',
          highlights: [
            'Took the Ex Filanda Lambrate conversion from competition win to completion on site',
            'Coordinated 14 consultants through the Permesso di Costruire, approved in seven months',
            'Introduced Revit-based BIM coordination, cutting clash-related site queries by roughly 40%',
            'Run weekly site meetings and review contractor shop drawings and progress claims',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Architect',
          company_name: 'Bertoli + Marchetti Associati',
          location: 'Milan, Italy',
          start_date: '2018-02-01',
          end_date: '2021-03-31',
          description:
            'Worked on schools, social housing and energy retrofits for public clients across Lombardy.',
          highlights: [
            'Developed the detailed design of a 72-unit social housing scheme for a municipal housing agency',
            'Produced energy models and CasaClima documentation for three nZEB-standard buildings',
            'Prepared public tender packages, including specifications and bills of quantities',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Junior Architect',
          company_name: 'Kade Architecten',
          location: 'Rotterdam, Netherlands',
          start_date: '2016-09-01',
          end_date: '2018-01-31',
          description:
            'Joined a mid-sized Dutch practice after graduating, working on timber housing and waterfront masterplans.',
          highlights: [
            'Modelled and detailed a 36-unit CLT housing block in Rhino and Revit',
            'Built physical and digital models for four competition entries, one of which won',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Politecnico di Milano',
          degree_name: 'Master of Science (Laurea Magistrale)',
          field_of_study: 'Architecture – Built Environment – Interiors',
          start_date: '2013-09-01',
          end_date: '2016-07-20',
          gpa: '110/110 cum laude',
          description:
            "Thesis on the residential reuse of Milan's former industrial sites, including an exchange semester at TU Delft.",
        },
        {
          id: 'edu-2',
          institution_name: 'Politecnico di Milano',
          degree_name: 'Bachelor of Science (Laurea Triennale)',
          field_of_study: 'Architectural Design',
          start_date: '2010-09-01',
          end_date: '2013-07-15',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Ex Filanda Lambrate',
          role: 'Project Architect',
          project_url: 'https://isabellarossi.studio/ex-filanda-lambrate',
          start_date: '2021-06-01',
          end_date: '2025-10-31',
          description:
            'Conversion of a 1920s silk mill in eastern Milan into 48 apartments, shared workshops and a public courtyard.',
          technologies_used: [
            'Revit',
            'Rhino',
            'Enscape',
            'Navisworks',
            'CasaClima protocol',
          ],
          highlights: [
            'Kept 85% of the original brick structure, saving an estimated 1,900 tonnes of embodied CO2e',
            'Delivered on a €21m budget with a final cost overrun under 3%',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Scuola Primaria Via Padova Retrofit',
          role: 'Architect',
          start_date: '2019-03-01',
          end_date: '2020-12-31',
          description:
            'Deep energy retrofit of a 1960s primary school for 400 pupils, carried out in phases while the school stayed open.',
          technologies_used: [
            'Revit',
            'Termolog',
            'Thermal bridge analysis',
            'External insulation (ETICS)',
            'Phased construction planning',
          ],
          highlights: [
            'Cut modelled heating demand by 68%, moving the building from energy class G to A2',
            'Phased the works over two summers so that no classes had to relocate',
          ],
        },
      ],
      skills: {
        summary_text:
          'Architectural design and delivery for housing, education and adaptive reuse, with strong BIM and sustainability skills.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Design & Delivery',
            skill_list: [
              'Concept and detailed design',
              'Adaptive reuse',
              'Planning and permitting',
              'Site supervision',
              'Contract administration',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Software',
            skill_list: [
              'Revit',
              'Rhino',
              'AutoCAD',
              'Enscape',
              'Navisworks',
              'Adobe InDesign',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Sustainability',
            skill_list: [
              'nZEB design',
              'CasaClima',
              'LEED BD+C',
              'Embodied carbon (LCA)',
              'Timber construction',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Regulations',
            skill_list: [
              'Italian building code (NTC 2018)',
              'Heritage approvals (Soprintendenza)',
              'Public procurement (Codice dei Contratti)',
              'Fire safety design',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Registered Architect, Section A',
          issuing_organization:
            'Ordine degli Architetti PPC della Provincia di Milano',
          credential_id: '20947',
          date_obtained: '2018-03-12',
        },
        {
          id: 'cert-2',
          name: 'LEED AP BD+C',
          issuing_organization: 'Green Business Certification Inc. (GBCI)',
          date_obtained: '2020-11-05',
          expiration_date: '2028-11-05',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'Italian', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'English', proficiency: 'Fluent (C1)' },
        { id: 'lang-3', language_name: 'Dutch', proficiency: 'Basic (A2)' },
      ],
      publications: [
        {
          id: 'pub-1',
          title:
            "Living in the Factory: Housing Futures for Milan's Industrial Heritage",
          publisher_or_conference: 'Quaderni di Architettura Contemporanea',
          publication_date: '2024-06-15',
          description:
            'Essay on reuse strategies for former industrial buildings, drawing on the Ex Filanda project.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Premio Giovani Architetti Lombardi, Residential',
          awarding_body: 'Associazione Architettura Lombarda',
          date_awarded: '2025-11-20',
          description: 'Awarded for the Ex Filanda Lambrate conversion.',
        },
        {
          id: 'award-2',
          name: 'Adaptive Reuse Award, Shortlist',
          awarding_body: 'European Heritage Reuse Forum',
          date_awarded: '2024-10-03',
          description:
            'One of eight European projects shortlisted for the reuse of an industrial building.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Cantiere Comune Milano',
          role: 'Volunteer Architect',
          cause: 'Community Housing',
          start_date: '2019-05-01',
          end_date: 'Present',
          description:
            "Help tenants' groups on public housing estates plan and build small improvements to shared spaces.",
          highlights: [
            'Designed a community garden and tool library built by 30 residents over four weekends',
            'Run free monthly drop-in sessions advising tenants on repair and accessibility requests',
          ],
        },
      ],
    },
  },

  // 4. Kenji Watanabe: Executive Chef, Vancouver (Canadian English)
  {
    id: 'kenji-watanabe',
    portrait:
      "a Japanese-Canadian man in his early 40s with short, neatly cropped black hair and a trimmed beard, wearing crisp white chef's whites with black buttons, with a composed, quietly confident expression",
    cv: {
      about_me: {
        full_name: 'Kenji Watanabe',
        target_job_title: 'Executive Chef',
        email: 'kenji.watanabe@email.com',
        phone: '(604) 555-0178',
        address: 'Vancouver, BC',
        links: [
          {
            key: 'Instagram',
            value: 'https://instagram.com/chefkenjiwatanabe',
          },
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/kenji-watanabe-chef',
          },
        ],
      },
      summary:
        'Executive chef with more than 20 years in professional kitchens, trained in Vancouver and Osaka. I cook Pacific Northwest ingredients with Japanese technique, and I run kitchens that are calm, organized and profitable. At Kaigan I built the opening team, brought food cost down to 28% and kept the menu tied to what local fishers and farmers bring in each week.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Executive Chef',
          company_name: 'Kaigan',
          location: 'Vancouver, BC',
          start_date: '2019-01-01',
          end_date: 'Present',
          description:
            'Run the kitchen of a 110-seat Japanese and Pacific Northwest restaurant with a 10-seat omakase counter and a staff of 24.',
          highlights: [
            'Built the opening brigade and menu; the restaurant broke even in its eighth month',
            'Brought food cost from 33% to 28% through whole-fish butchery and tighter ordering',
            'Kept the business open in 2020 with a bento takeout program selling 300 boxes a week',
            'Promoted four cooks to sous chef or chef de partie since opening',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Chef de Cuisine',
          company_name: 'The Driftwood Room, Harbourline Hotel',
          location: 'Vancouver, BC',
          start_date: '2014-03-01',
          end_date: '2018-12-31',
          description:
            "Led the kitchen of the hotel's 140-seat signature restaurant and its banquet service for events of up to 400 guests.",
          highlights: [
            'Rewrote the menu around BC seafood, lifting restaurant revenue 22% in two years',
            'Managed a kitchen team of 32 and a $2.4M annual food budget',
            'Passed every health inspection in five years with no critical infractions',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Sous Chef',
          company_name: 'Saltwater & Ash',
          location: 'Victoria, BC',
          start_date: '2009-06-01',
          end_date: '2014-02-28',
          description:
            'Second in command at a 70-seat seafood restaurant, running the line and the butchery program.',
          highlights: [
            'Set up an in-house dry-aging and curing program for fish and duck',
            'Trained and scheduled a line of eight cooks across lunch and dinner service',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Tsuji Culinary Institute',
          degree_name: 'Diploma',
          field_of_study: 'Japanese Cuisine',
          start_date: '2007-04-01',
          end_date: '2008-03-31',
          description:
            'One-year program in Osaka covering kaiseki, knife work, dashi and seasonal menu planning.',
        },
        {
          id: 'edu-2',
          institution_name: 'Vancouver Community College',
          degree_name: 'Diploma',
          field_of_study: 'Culinary Arts',
          start_date: '2002-09-01',
          end_date: '2004-04-30',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Kaigan Omakase Counter',
          role: 'Executive Chef',
          start_date: '2022-09-01',
          end_date: '2023-03-31',
          description:
            'Designed and launched a 10-seat, 14-course tasting counter inside Kaigan, built around fish aged in-house.',
          technologies_used: [
            'Fish dry-aging',
            'Ikejime sourcing',
            'Koji and miso fermentation',
            'Kaiseki menu structure',
            'Tock reservations',
          ],
          highlights: [
            'Sells out four weeks ahead on average, at $185 per guest',
            'Adds about $900K in annual revenue with two dedicated cooks',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Whole-Fish Utilization Program',
          role: 'Project Lead',
          start_date: '2021-01-01',
          end_date: '2021-12-31',
          description:
            'A program to buy whole fish direct from three BC fishers and use every part across the menu, staff meals and stocks.',
          technologies_used: [
            'Whole-fish butchery',
            'Fermentation (garum, shio koji)',
            'MarketMan inventory',
            'Recipe costing',
            'Waste tracking',
          ],
          highlights: [
            'Cut kitchen food waste by 41% by weight within a year',
            'Lowered seafood cost per plate 18% while paying fishers above dock price',
          ],
        },
      ],
      skills: {
        summary_text:
          'Japanese and Pacific Northwest cooking backed by solid kitchen management, costing and team development.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Culinary',
            skill_list: [
              'Japanese cuisine and kaiseki',
              'Whole-fish butchery',
              'Fermentation',
              'Dry-aging and curing',
              'Seasonal menu development',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Kitchen Operations',
            skill_list: [
              'Food and labour costing',
              'Inventory and ordering',
              'Supplier relationships',
              'Banquet production',
              'Kitchen design',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Leadership',
            skill_list: [
              'Hiring and training',
              'Scheduling',
              'Mentoring cooks',
              'Front-of-house collaboration',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Food Safety & Systems',
            skill_list: [
              'HACCP plans',
              'Allergen management',
              'MarketMan',
              'Toast POS',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Red Seal Cook (Interprovincial)',
          issuing_organization: 'SkilledTradesBC',
          date_obtained: '2007-02-15',
        },
        {
          id: 'cert-2',
          name: 'FOODSAFE Level 2',
          issuing_organization: 'FOODSAFE BC',
          date_obtained: '2024-02-10',
          expiration_date: '2029-02-10',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'Japanese', proficiency: 'Fluent' },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Nothing Wasted: Running a Whole-Fish Kitchen',
          publisher_or_conference: 'Pacific Chefs Summit 2024',
          publication_date: '2024-04-16',
          description:
            'Talk and demonstration on buying, aging and using whole fish profitably in a mid-sized restaurant.',
        },
        {
          id: 'pub-2',
          title: 'Dashi Is a Technique, Not a Recipe',
          publisher_or_conference: 'West Coast Table Magazine',
          publication_date: '2023-09-01',
          description:
            'Feature article on building Japanese stocks from local kelp, mushrooms and fish trim.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Best New Restaurant, Gold',
          awarding_body: 'Coastal Table Restaurant Awards',
          date_awarded: '2020-02-26',
          description: 'Awarded to Kaigan in its first year of service.',
        },
        {
          id: 'award-2',
          name: 'Chef of the Year',
          awarding_body: 'BC Hospitality Guild',
          date_awarded: '2024-11-14',
          description:
            "Recognized for Kaigan's cooking and its waste reduction program.",
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Strathcona Community Kitchen',
          role: 'Volunteer Culinary Instructor',
          cause: 'Youth Employment',
          start_date: '2016-09-01',
          end_date: 'Present',
          description:
            'Teach a free 10-week kitchen skills course for young people aged 16 to 24 looking for restaurant work.',
          highlights: [
            'Taught 90+ students since 2016; around half now work in local kitchens',
            "Hired six graduates of the course into Kaigan's kitchen",
          ],
        },
      ],
    },
  },

  // 5. Fatima Al-Sayed: Clinical Pharmacist, Dubai (British English)
  {
    id: 'fatima-al-sayed',
    portrait:
      "an Arab woman in her early 30s wearing a soft dusty-rose hijab and a white pharmacist's coat over a navy blouse, with a warm, professional smile",
    cv: {
      about_me: {
        full_name: 'Fatima Al-Sayed',
        target_job_title: 'Clinical Pharmacist',
        email: 'fatima.alsayed@email.com',
        phone: '+971 50 482 7316',
        address: 'Dubai, UAE',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/fatima-alsayed-pharm',
          },
        ],
      },
      summary:
        "BCPS-certified clinical pharmacist with ten years in UAE hospitals, specialising in critical care and infectious diseases. Rounds daily with ICU and ID teams, leads the hospital's antimicrobial stewardship work and teaches pharmacy residents. Particularly interested in dosing in critically ill patients, where small changes to how drugs are given make a measurable difference to outcomes and cost.",
      experience: [
        {
          id: 'exp-1',
          job_title: 'Clinical Pharmacist, Critical Care & Infectious Diseases',
          company_name: 'Creekside Specialist Hospital',
          location: 'Dubai, UAE',
          start_date: '2021-02-01',
          end_date: 'Present',
          description:
            'Clinical pharmacist for a 28-bed adult ICU and the infectious diseases service in a 350-bed tertiary hospital.',
          highlights: [
            'Cut carbapenem use by 24% in two years through a 72-hour antibiotic time-out',
            'Introduced AUC-guided vancomycin dosing, reducing acute kidney injury from 14% to 7%',
            'Saved an estimated AED 1.3 million a year through IV-to-oral switch and dose rounding',
            "Precept pharmacy residents and teach on the hospital's critical care nursing course",
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Clinical Pharmacist, Internal Medicine',
          company_name: 'Emirates Crescent Medical Center',
          location: 'Sharjah, UAE',
          start_date: '2018-09-01',
          end_date: '2021-01-31',
          description:
            'Covered two internal medicine wards, reviewing about 60 patients a day for drug therapy problems.',
          highlights: [
            'Set up pharmacist-led medication reconciliation on admission, catching 1,100+ discrepancies in year one',
            'Wrote anticoagulation dosing guidelines adopted across all adult wards',
            'Sat on the COVID-19 treatment committee and drafted the hospital criteria for tocilizumab',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Inpatient Pharmacist',
          company_name: 'Mamzar Bay General Hospital',
          location: 'Dubai, UAE',
          start_date: '2016-09-01',
          end_date: '2018-08-31',
          description:
            'Verified and dispensed inpatient orders and worked in the IV admixture service on rotating shifts.',
          highlights: [
            'Verified up to 400 medication orders per shift with a documented error rate below 0.1%',
            'Compounded parenteral nutrition and chemotherapy to USP 797 and 800 standards',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Gulf Medical University',
          degree_name: 'Master of Pharmacy (MPharm)',
          field_of_study: 'Clinical Pharmacy',
          start_date: '2018-09-01',
          end_date: '2020-06-30',
          description:
            'Completed part-time alongside hospital work; thesis on vancomycin dosing in patients with obesity.',
        },
        {
          id: 'edu-2',
          institution_name: 'University of Sharjah',
          degree_name: 'Bachelor of Pharmacy (BPharm)',
          field_of_study: 'Pharmacy',
          start_date: '2011-09-01',
          end_date: '2016-06-30',
          gpa: '3.82 / 4.00',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'AUC-Guided Vancomycin Dosing',
          role: 'Project Lead',
          start_date: '2022-03-01',
          end_date: '2022-12-31',
          description:
            'Replaced trough-based vancomycin monitoring with Bayesian AUC dosing for all adult inpatients.',
          technologies_used: [
            'Bayesian dosing software',
            'Cerner Millennium',
            'Therapeutic drug monitoring',
            'Clinical guideline writing',
            'Staff education',
          ],
          highlights: [
            'Trained 40 pharmacists and 200 nurses on the new sampling and dosing process',
            'Cut vancomycin levels drawn per treatment course from 3.4 to 1.9',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Antimicrobial Stewardship Dashboard',
          role: 'Clinical Lead',
          start_date: '2023-06-01',
          end_date: '2024-02-29',
          description:
            'A monthly dashboard of antibiotic use and resistance by ward, built with the infection control and IT teams.',
          technologies_used: [
            'Power BI',
            'WHONET',
            'DDD per 1,000 patient-days',
            'SQL',
            'Excel',
          ],
          highlights: [
            'Gives every ward head a monthly view of antibiotic use against hospital targets',
            'Used by the stewardship committee to restrict two broad-spectrum agents on the formulary',
          ],
        },
      ],
      skills: {
        summary_text:
          'Hospital clinical pharmacy with depth in critical care, infectious diseases and antimicrobial stewardship.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Clinical Pharmacotherapy',
            skill_list: [
              'Critical care',
              'Infectious diseases',
              'Anticoagulation',
              'Renal dose adjustment',
              'Parenteral nutrition',
              'Sedation and analgesia',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Stewardship & Safety',
            skill_list: [
              'Antimicrobial stewardship',
              'Therapeutic drug monitoring',
              'Medication reconciliation',
              'Adverse drug event reporting',
              'JCI medication management standards',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Systems & Data',
            skill_list: [
              'Cerner Millennium',
              'Pyxis',
              'Power BI',
              'WHONET',
              'Excel',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Teaching',
            skill_list: [
              'Resident precepting',
              'Nursing education',
              'Guideline development',
              'Journal clubs',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Board Certified Pharmacotherapy Specialist (BCPS)',
          issuing_organization: 'Board of Pharmacy Specialties',
          date_obtained: '2022-08-15',
          expiration_date: '2029-12-31',
        },
        {
          id: 'cert-2',
          name: 'Clinical Pharmacist Licence',
          issuing_organization: 'Dubai Health Authority (DHA)',
          credential_id: 'DHA-P-0184732',
          date_obtained: '2021-01-10',
          expiration_date: '2027-01-09',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'Arabic', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'English', proficiency: 'Fluent' },
        { id: 'lang-3', language_name: 'French', proficiency: 'Elementary' },
      ],
      publications: [
        {
          id: 'pub-1',
          title:
            'A Pharmacist-Led 72-Hour Carbapenem Time-Out in a Tertiary Hospital in Dubai',
          publisher_or_conference: 'ESCMID Global 2024',
          publication_date: '2024-04-27',
          description:
            'Poster reporting two-year changes in carbapenem use and resistance after the stewardship intervention.',
        },
        {
          id: 'pub-2',
          title: 'Getting Vancomycin Right in the ICU',
          publisher_or_conference: 'Emirates Clinical Pharmacy Forum 2023',
          publication_date: '2023-11-18',
          description:
            'Invited talk on moving a hospital from trough-based to AUC-guided dosing.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Patient Safety Champion',
          awarding_body: 'Creekside Specialist Hospital',
          date_awarded: '2023-09-17',
          description:
            'Recognised on World Patient Safety Day for the vancomycin dosing programme.',
        },
        {
          id: 'award-2',
          name: 'Best Poster Award',
          awarding_body: 'Emirates Clinical Pharmacy Forum 2022',
          date_awarded: '2022-11-19',
          description:
            'For a study of pharmacist-led medication reconciliation on internal medicine wards.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Emirates Diabetes Outreach',
          role: 'Volunteer Pharmacist',
          cause: 'Community Health',
          start_date: '2019-01-01',
          end_date: 'Present',
          description:
            'Counsel patients at free diabetes screening and education days held in community centres and mosques.',
          highlights: [
            'Counselled 500+ patients on insulin technique and fasting safely during Ramadan',
            'Wrote Arabic and English medication leaflets now used at every outreach event',
          ],
        },
      ],
    },
  },

  // 6. Noah Bennett: Brand / Graphic Designer, Melbourne (Australian English)
  {
    id: 'noah-bennett',
    portrait:
      'a white Australian man in his late 20s with tousled sandy-blond hair and light stubble, wearing a charcoal crew-neck tee under an unbuttoned olive overshirt, with a relaxed, easy-going smile',
    cv: {
      about_me: {
        full_name: 'Noah Bennett',
        target_job_title: 'Brand & Graphic Designer',
        email: 'noah.bennett@email.com',
        phone: '+61 491 570 156',
        address: 'Melbourne, Australia',
        links: [
          { key: 'Portfolio', value: 'https://noahbennett.design' },
          { key: 'Behance', value: 'https://behance.net/noahbennett' },
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/noah-bennett-design',
          },
        ],
      },
      summary:
        'Brand and graphic designer with eight years in Melbourne studios, working mostly with hospitality, food and community brands. I like building identities that hold up in the real world: on a menu, a shopfront, a tote bag or a phone screen. Currently leading identity projects at Halfmoon Studio from first workshop to final guidelines.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Senior Brand Designer',
          company_name: 'Halfmoon Studio',
          location: 'Melbourne, VIC',
          start_date: '2023-02-01',
          end_date: 'Present',
          description:
            'Lead identity and packaging projects at a 12-person independent studio, from strategy workshops through to rollout.',
          highlights: [
            'Run 8–10 identity projects a year, each from discovery workshop to finished guidelines',
            "Designed packaging for Ember & Rye's 14-product bakery range, now in 60 independent grocers",
            'Brought in three retainer clients, now worth about a quarter of studio revenue',
            "Mentor two junior designers and run the studio's fortnightly design crit",
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Graphic Designer',
          company_name: 'Northside Creative',
          location: 'Collingwood, VIC',
          start_date: '2020-03-01',
          end_date: '2023-01-31',
          description:
            'Designed identities, signage and campaigns for hospitality groups, festivals and local councils.',
          highlights: [
            'Designed the identity and wayfinding for a 40-stall food hall in the CBD',
            'Produced campaign artwork for a summer festival series reaching 180,000 attendees',
            "Moved the studio's templates from InDesign to Figma, halving social asset turnaround",
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Junior Designer',
          company_name: 'Paper Kite Studio',
          location: 'Melbourne, VIC',
          start_date: '2019-01-01',
          end_date: '2020-02-29',
          description:
            'Supported senior designers on print, packaging and type-led projects in my first studio role.',
          highlights: [
            'Prepared print-ready artwork for 50+ jobs, from menus to large-format signage',
            'Hand-lettered labels for a small-batch gin range sold through 30 bottle shops',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'RMIT University',
          degree_name: 'Bachelor of Design',
          field_of_study: 'Communication Design',
          start_date: '2016-02-01',
          end_date: '2018-11-30',
          description:
            'Graduated with Distinction, majoring in typography and editorial design.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Riverbend Mutual Rebrand',
          role: 'Lead Designer',
          project_url: 'https://noahbennett.design/riverbend-mutual',
          start_date: '2023-06-01',
          end_date: '2024-05-31',
          description:
            'Full rebrand of a 70-year-old regional credit union, covering logo, typeface, colour system and app styling.',
          technologies_used: [
            'Brand strategy workshops',
            'Adobe Illustrator',
            'Figma',
            'Glyphs',
            'After Effects',
          ],
          highlights: [
            'Art-directed a custom display typeface, drawn with a type designer in Glyphs',
            'Rolled the identity out across 22 branches, the mobile app and 300 printed items',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Melbourne Ghost Signs Archive',
          role: 'Personal Project',
          project_url: 'https://noahbennett.design/ghost-signs',
          start_date: '2019-05-01',
          end_date: 'Present',
          description:
            'An ongoing archive of faded painted wall signs around inner Melbourne, photographed and redrawn as vector lettering.',
          technologies_used: [
            'Photography',
            'Adobe Illustrator',
            'Lettering',
            'Risograph printing',
          ],
          highlights: [
            'Documented 140 painted signs across 12 inner suburbs since 2019',
            'Turned the archive into a Risograph zine that sold out two runs of 300 copies',
          ],
        },
      ],
      skills: {
        summary_text:
          'Identity, packaging and print design, with enough motion and digital skill to carry a brand across every format.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Brand & Identity',
            skill_list: [
              'Brand strategy workshops',
              'Identity systems',
              'Brand guidelines',
              'Packaging',
              'Signage and wayfinding',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Typography & Print',
            skill_list: [
              'Typography',
              'Lettering',
              'Editorial layout',
              'Prepress',
              'Risograph and screen printing',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Software',
            skill_list: [
              'Adobe Illustrator',
              'Adobe InDesign',
              'Adobe Photoshop',
              'Figma',
              'After Effects',
              'Glyphs',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Ways of Working',
            skill_list: [
              'Client presentations',
              'Art direction',
              'Mentoring',
              'Printer and supplier liaison',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Adobe Certified Professional: Visual Design',
          issuing_organization: 'Adobe',
          date_obtained: '2021-05-12',
        },
        {
          id: 'cert-2',
          name: 'Google UX Design Professional Certificate',
          issuing_organization: 'Google',
          date_obtained: '2022-08-30',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'Spanish',
          proficiency: 'Conversational',
        },
        { id: 'lang-3', language_name: 'Auslan', proficiency: 'Beginner' },
      ],
      publications: [
        {
          id: 'pub-1',
          title: 'Ghost Signs: Painted Walls of Inner Melbourne',
          publisher_or_conference: 'Self-published (Risograph zine)',
          publication_date: '2023-10-01',
          description:
            'A 48-page zine of photographs and redrawn lettering from the archive project.',
        },
        {
          id: 'pub-2',
          title: 'Small Brands, Big Systems',
          publisher_or_conference: 'AGDA Victoria Design Talks',
          publication_date: '2025-08-14',
          description:
            'Talk on building flexible identity systems for small businesses on small budgets.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Gold, Packaging',
          awarding_body: 'Southern Cross Design Awards',
          date_awarded: '2024-09-19',
          description: 'For the Ember & Rye bakery packaging range.',
        },
        {
          id: 'award-2',
          name: 'Shortlist, Identity',
          awarding_body: 'Melbourne Graphic Design Awards',
          date_awarded: '2021-11-04',
          description:
            'For the food hall identity and wayfinding designed at Northside Creative.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Brunswick Youth Arts Collective',
          role: 'Volunteer Design Mentor',
          cause: 'Youth Arts',
          start_date: '2021-03-01',
          end_date: 'Present',
          description:
            'Mentor young people aged 15 to 21 building design portfolios, mostly outside formal study.',
          highlights: [
            'Run monthly portfolio reviews for 10–15 young designers',
            "Designed the collective's identity and annual exhibition posters pro bono",
          ],
        },
      ],
    },
  },

  // 7. Grace Kim: Physical Therapist (DPT), Seattle
  {
    id: 'grace-kim',
    portrait:
      'a Korean-American woman in her late 20s with straight black hair in a low ponytail, wearing a navy quarter-zip athletic pullover over a white tee, with a bright, encouraging smile',
    cv: {
      about_me: {
        full_name: 'Grace Kim',
        target_job_title: 'Physical Therapist, DPT',
        email: 'grace.kim@email.com',
        phone: '(206) 555-0137',
        address: 'Seattle, WA',
        links: [
          { key: 'LinkedIn', value: 'https://linkedin.com/in/grace-kim-dpt' },
        ],
      },
      summary:
        "Residency-trained orthopedic physical therapist and board-certified clinical specialist (OCS) working in outpatient sports and spine rehab since 2023. Treats runners, climbers and post-surgical patients, using objective strength and hop testing to guide return-to-sport decisions. Bilingual in English and Korean, and the clinic's go-to therapist for Korean-speaking patients.",
      experience: [
        {
          id: 'exp-1',
          job_title: 'Physical Therapist',
          company_name: 'Cascade Sports & Spine Physical Therapy',
          location: 'Seattle, WA',
          start_date: '2024-09-01',
          end_date: 'Present',
          description:
            'See 11 to 13 outpatient visits a day, mostly sports injuries, post-operative knees and shoulders, and low back pain.',
          highlights: [
            'Hold an 86% plan-of-care completion rate, against a clinic average of 71%',
            "Built the clinic's ACL return-to-sport testing battery, now used by all eight therapists",
            'Started a free monthly running screen that has brought in 60+ new patients',
            "Treat most of the clinic's Korean-speaking patients and translated its home exercise handouts",
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Orthopedic Physical Therapy Resident',
          company_name: 'Northgate Rehab Partners',
          location: 'Seattle, WA',
          start_date: '2023-09-01',
          end_date: '2024-08-31',
          description:
            'Completed a 12-month accredited orthopedic residency combining a full outpatient caseload with 150 hours of 1:1 mentoring.',
          highlights: [
            'Managed 50+ patient visits a week across spine and extremity conditions',
            'Passed all live patient exams and presented two case reports at residency grand rounds',
            'Taught manual therapy lab sessions for second-year DPT students',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'University of Washington',
          degree_name: 'Doctor of Physical Therapy (DPT)',
          field_of_study: 'Physical Therapy',
          start_date: '2020-09-01',
          end_date: '2023-06-10',
          description:
            'Clinical rotations in outpatient orthopedics, acute care and neurologic rehab; capstone on hop testing after ACL reconstruction.',
        },
        {
          id: 'edu-2',
          institution_name: 'Western Washington University',
          degree_name: 'Bachelor of Science',
          field_of_study: 'Kinesiology',
          start_date: '2016-09-01',
          end_date: '2020-06-13',
          gpa: '3.86',
          description:
            'Minor in Psychology; worked as a physical therapy aide in my final two years.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'ACL Return-to-Sport Testing Battery',
          role: 'Project Lead',
          start_date: '2025-01-01',
          end_date: '2025-06-30',
          description:
            'A standard set of strength, hop and confidence tests for patients after ACL reconstruction, with clear clearance criteria.',
          technologies_used: [
            'Handheld dynamometry',
            'Single-leg hop test battery',
            'ACL-RSI questionnaire',
            'Limb symmetry index',
            'WebPT',
          ],
          highlights: [
            'Adopted by all eight clinic therapists and two referring orthopedic surgeons',
            'Tested 60 patients in the first year, with results sent to surgeons as a one-page report',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Seattle Runners Injury Screen',
          role: 'Organizer',
          start_date: '2025-03-01',
          end_date: 'Present',
          description:
            'A free monthly gait and strength screen for local runners, held at the clinic and two running stores.',
          technologies_used: [
            'Video gait analysis (Dartfish)',
            'Single-leg squat assessment',
            'Running load education',
            'Community outreach',
          ],
          highlights: [
            'Screened about 300 runners since March 2025',
            'Around one in five screened runners has gone on to book a full evaluation',
          ],
        },
      ],
      skills: {
        summary_text:
          'Outpatient orthopedic and sports physical therapy, from post-operative rehab to return-to-sport testing.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Clinical Areas',
            skill_list: [
              'Sports injuries',
              'ACL and post-operative knee rehab',
              'Shoulder rehab',
              'Low back and neck pain',
              'Running injuries',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Treatment Techniques',
            skill_list: [
              'Joint mobilization and manipulation',
              'Blood flow restriction training',
              'Therapeutic exercise',
              'Pain science education',
              'Instrument-assisted soft tissue mobilization',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Assessment Tools',
            skill_list: [
              'Handheld dynamometry',
              'Video gait analysis',
              'Hop test battery',
              'Functional movement screening',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Documentation & Systems',
            skill_list: [
              'WebPT',
              'Epic',
              'Medbridge',
              'Insurance authorizations',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Physical Therapist License',
          issuing_organization: 'Washington State Department of Health',
          credential_id: 'PT61048273',
          date_obtained: '2023-08-04',
          expiration_date: '2027-03-14',
        },
        {
          id: 'cert-2',
          name: 'Board-Certified Orthopaedic Clinical Specialist (OCS)',
          issuing_organization:
            'American Board of Physical Therapy Specialties (ABPTS)',
          date_obtained: '2025-06-30',
          expiration_date: '2035-06-30',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'Korean', proficiency: 'Fluent' },
      ],
      publications: [
        {
          id: 'pub-1',
          title:
            'Hop Test Asymmetry and Return to Sport Nine Months After ACL Reconstruction',
          publisher_or_conference: 'APTA Combined Sections Meeting 2023',
          publication_date: '2023-02-23',
          description:
            'Poster from the DPT capstone, a retrospective review of 84 patients.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Clinical Excellence Award',
          awarding_body: 'Cascade Sports & Spine Physical Therapy',
          date_awarded: '2025-12-15',
          description:
            'Given to one clinician a year for patient outcomes and feedback scores.',
        },
        {
          id: 'award-2',
          name: 'Outstanding Resident Case Report',
          awarding_body: 'Northgate Rehab Partners',
          date_awarded: '2024-08-20',
          description:
            'For a case report on a rock climber recovering from a finger pulley rupture.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Emerald City Adaptive Sports',
          role: 'Volunteer Physical Therapist',
          cause: 'Disability and Sport',
          start_date: '2023-10-01',
          end_date: 'Present',
          description:
            'Support adaptive skiing and cycling programs for athletes with spinal cord injury, limb loss and cerebral palsy.',
          highlights: [
            'Run pre-season strength and transfer screens for around 40 athletes each year',
            'Train volunteer coaches on safe transfers and pressure injury prevention',
          ],
        },
      ],
    },
  },

  // 8. Diego Hernández: Civil / Structural Engineer, Mexico City
  {
    id: 'diego-hernandez',
    portrait:
      'a Mexican man in his late 30s with short dark brown hair and a neatly trimmed beard, wearing a light blue button-down shirt under a navy quilted vest, with a steady, confident smile',
    cv: {
      about_me: {
        full_name: 'Diego Hernández',
        target_job_title: 'Civil & Structural Engineer',
        email: 'diego.hernandez@email.com',
        phone: '+52 55 4821 7396',
        address: 'Mexico City, Mexico',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/diego-hernandez-ing',
          },
        ],
      },
      summary:
        "Structural engineer with 13 years of experience designing high-rise and institutional buildings in one of the world's most demanding seismic zones. Registered as Corresponsable en Seguridad Estructural in Mexico City, with a master's from UNAM and field experience from the 2017 earthquake response. Combines performance-based design with a practical feel for what contractors can actually build.",
      experience: [
        {
          id: 'exp-1',
          job_title: 'Senior Structural Engineer, Associate',
          company_name: 'Grupo Estructural Valdés',
          location: 'Mexico City, Mexico',
          start_date: '2019-02-01',
          end_date: 'Present',
          description:
            'Lead structural design for residential towers, hospitals and schools, managing five engineers and two BIM modelers.',
          highlights: [
            'Designed a 34-story residential tower on soft lake-bed clay with a mat and friction piles',
            'Cut structural steel tonnage 12% on a hospital project through nonlinear performance-based design',
            'Act as Corresponsable en Seguridad Estructural on nine projects, signing designs off for permits',
            'Automated ETABS-to-Revit model exchange, saving about two weeks of drafting per tower',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Structural Engineer',
          company_name: 'Torres y Asociados Ingeniería',
          location: 'Mexico City, Mexico',
          start_date: '2014-08-01',
          end_date: '2019-01-31',
          description:
            'Designed and reviewed reinforced concrete and steel buildings, and led post-earthquake assessments after September 2017.',
          highlights: [
            'Inspected 65 damaged buildings in the two weeks after the September 19, 2017 earthquake',
            'Designed retrofits for 11 of them, using concrete jacketing, steel bracing and FRP',
            'Produced calculations and drawings for 20+ mid-rise buildings of up to 15 stories',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Junior Structural Engineer',
          company_name: 'Constructora Altiplano',
          location: 'Querétaro, Mexico',
          start_date: '2011-07-01',
          end_date: '2012-07-31',
          description:
            'First role after graduating, supporting design and site supervision of industrial warehouses and a shopping center.',
          highlights: [
            'Modeled steel portal frames for six industrial warehouses totaling 48,000 m²',
            'Checked reinforcement on site and kept daily concrete pour records',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Universidad Nacional Autónoma de México (UNAM)',
          degree_name: 'Master of Engineering',
          field_of_study: 'Structural Engineering',
          start_date: '2012-08-01',
          end_date: '2014-06-30',
          description:
            'Thesis at the Instituto de Ingeniería on the seismic response of base-isolated buildings on soft soil.',
        },
        {
          id: 'edu-2',
          institution_name: 'Universidad Nacional Autónoma de México (UNAM)',
          degree_name: 'Bachelor of Science',
          field_of_study: 'Civil Engineering',
          start_date: '2006-08-01',
          end_date: '2011-06-30',
          gpa: '9.1 / 10',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Torre Alameda Norte',
          role: 'Lead Structural Engineer',
          start_date: '2020-03-01',
          end_date: '2024-11-30',
          description:
            "A 34-story, 280-apartment residential tower in Mexico City's lake-bed zone, designed under the city's NTC seismic norms.",
          technologies_used: [
            'ETABS',
            'SAFE',
            'PERFORM-3D',
            'Revit',
            'Nonlinear time-history analysis',
            'Soil-structure interaction',
          ],
          highlights: [
            'Used viscous dampers to cut peak drift by 30% and avoid a deeper foundation',
            "Finished on schedule with structure costs 6% under the client's budget",
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Seismic Retrofit of 12 Public Schools',
          role: 'Project Engineer',
          start_date: '2018-01-01',
          end_date: '2018-12-31',
          description:
            'Assessment and retrofit design for school buildings damaged in the 2017 earthquake, for a state infrastructure agency.',
          technologies_used: [
            'Rapid visual screening',
            'SAP2000',
            'FRP column jacketing',
            'Concrete jacketing',
            'ACI 440.2R',
          ],
          highlights: [
            'All 12 schools reopened by August 2019, serving about 6,800 students',
            'Kept average retrofit cost to 18% of estimated replacement cost',
          ],
        },
      ],
      skills: {
        summary_text:
          'Seismic design and assessment of concrete and steel buildings, from structural concept to permit and construction support.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Structural Design',
            skill_list: [
              'Reinforced concrete',
              'Structural steel',
              'Performance-based seismic design',
              'Base isolation and damping',
              'Deep foundations',
              'Seismic retrofit',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Software',
            skill_list: [
              'ETABS',
              'SAP2000',
              'SAFE',
              'PERFORM-3D',
              'Revit',
              'AutoCAD',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Codes & Standards',
            skill_list: [
              'NTC CDMX',
              'ACI 318',
              'AISC 360',
              'ASCE 7 and ASCE 41',
              'FEMA P-58',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Project Delivery',
            skill_list: [
              'Team leadership',
              'Peer review',
              'Construction support',
              'Permit coordination',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Corresponsable en Seguridad Estructural (CSE)',
          issuing_organization:
            'Instituto para la Seguridad de las Construcciones de la Ciudad de México',
          credential_id: 'CSE-0587',
          date_obtained: '2019-10-15',
        },
        {
          id: 'cert-2',
          name: 'Cédula Profesional, Ingeniero Civil',
          issuing_organization: 'Secretaría de Educación Pública (SEP)',
          credential_id: '7214958',
          date_obtained: '2011-11-20',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'Spanish', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'English',
          proficiency: 'Fluent (TOEFL iBT 108)',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title:
            "Post-Earthquake Performance of Mid-Rise Concrete Buildings in Mexico City's Lake Zone",
          publisher_or_conference:
            '18th World Conference on Earthquake Engineering, Milan',
          publication_date: '2024-07-01',
          description:
            'Conference paper analyzing damage patterns in 65 buildings inspected after the 2017 earthquake.',
        },
        {
          id: 'pub-2',
          title: 'Viscous Dampers in Soft-Soil High-Rises: Lessons from Design',
          publisher_or_conference:
            'Congreso Nacional de Ingeniería Estructural 2022',
          publication_date: '2022-11-17',
          description:
            'Paper comparing damped and undamped schemes for a 34-story tower on lake-bed clay.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Engineering Excellence Award',
          awarding_body: 'Grupo Estructural Valdés',
          date_awarded: '2024-12-12',
          description: 'For the structural design of Torre Alameda Norte.',
        },
        {
          id: 'award-2',
          name: 'Young Structural Engineer of the Year',
          awarding_body:
            'Colegio de Ingenieros Estructurales del Valle de México',
          date_awarded: '2021-06-10',
          description:
            'For seismic retrofit work on public schools after the 2017 earthquake.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Ingenieros Voluntarios CDMX',
          role: 'Founding Member and Volunteer Assessor',
          cause: 'Disaster Response',
          start_date: '2017-09-20',
          end_date: 'Present',
          description:
            "A volunteer engineers' network that carries out free safety checks of family homes after earthquakes.",
          highlights: [
            'Checked 40+ family homes for free in the weeks after the 2017 earthquake',
            'Train new volunteers each year in rapid post-earthquake inspection using ATC-20 forms',
          ],
        },
      ],
    },
  },

  // 9. Olivia Thompson: Corporate Attorney (M&A), New York
  {
    id: 'olivia-thompson',
    portrait:
      'a white woman in her early 40s with shoulder-length straight auburn hair, wearing a tailored black blazer over an ivory silk blouse and small pearl earrings, with a composed, confident smile',
    cv: {
      about_me: {
        full_name: 'Olivia Thompson',
        target_job_title: 'Corporate Attorney, M&A',
        email: 'olivia.thompson@email.com',
        phone: '(212) 555-0163',
        address: 'New York, NY',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/olivia-thompson-esq',
          },
        ],
      },
      summary:
        'M&A partner with 16 years of experience advising private equity sponsors and public companies on acquisitions, take-privates and carve-outs. Has closed more than 50 transactions with a combined value above $25 billion, mostly in healthcare, software and industrials. Brings commercial judgment to the negotiating table as well as careful, efficient drafting.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Partner, Mergers & Acquisitions',
          company_name: 'Hartley Crane LLP',
          location: 'New York, NY',
          start_date: '2021-01-01',
          end_date: 'Present',
          description:
            "Lead public and private M&A matters for private equity and strategic clients in the firm's 90-lawyer corporate group.",
          highlights: [
            'Represented a PE sponsor in its $2.1 billion take-private of a Nasdaq-listed healthcare IT company',
            'Advised a Fortune 500 industrial on a $650 million cross-border carve-out cleared by CFIUS',
            'Originate about $6 million in annual billings and supervise a team of eight associates',
            "Co-chair the firm's associate training program and teach its M&A drafting curriculum",
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Senior Associate, Corporate',
          company_name: 'Pemberton Royce LLP',
          location: 'New York, NY',
          start_date: '2014-09-01',
          end_date: '2020-12-31',
          description:
            'Ran day-to-day execution of mid-market and large-cap acquisitions, mostly for private equity clients.',
          highlights: [
            'Managed signing to closing on 30+ deals ranging from $75 million to $1.4 billion',
            'Negotiated purchase agreements, R&W insurance policies and equity commitment letters',
            'Coordinated antitrust, tax, benefits and local counsel teams in up to 14 jurisdictions',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Associate, Corporate',
          company_name: 'Lindqvist Marsh & Gold LLP',
          location: 'New York, NY',
          start_date: '2010-09-01',
          end_date: '2014-08-31',
          description:
            'Rotated through M&A, capital markets and finance before joining the M&A group full time.',
          highlights: [
            'Ran due diligence on 20+ acquisitions, managing data room reviews and diligence memos',
            'Drafted disclosure schedules, ancillary agreements and board materials for public company clients',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'Columbia Law School',
          degree_name: 'Juris Doctor (J.D.)',
          field_of_study: 'Law',
          start_date: '2007-08-01',
          end_date: '2010-05-19',
          description:
            'Senior Editor, Columbia Business Law Review; Harlan Fiske Stone Scholar.',
        },
        {
          id: 'edu-2',
          institution_name: 'University of Michigan',
          degree_name: 'Bachelor of Arts (B.A.)',
          field_of_study: 'Economics',
          start_date: '2002-09-01',
          end_date: '2006-04-29',
          gpa: '3.8',
          description: 'Graduated with High Distinction.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Take-Private of a Healthcare IT Company ($2.1B)',
          role: 'Lead M&A Partner',
          start_date: '2023-02-01',
          end_date: '2023-09-30',
          description:
            'Represented a private equity sponsor in a two-step tender offer for a Nasdaq-listed provider of hospital scheduling software.',
          technologies_used: [
            'Tender offer structuring',
            'Delaware law',
            'Go-shop negotiation',
            'HSR Act filing',
            'Debt commitment papers',
          ],
          highlights: [
            'Signed six weeks after the first draft and closed 41 days later',
            'Negotiated a 30-day go-shop and a reverse termination fee of 6% of equity value',
          ],
        },
        {
          id: 'proj-2',
          project_name:
            'Cross-Border Carve-Out for an Industrial Group ($650M)',
          role: 'Lead M&A Partner',
          start_date: '2024-04-01',
          end_date: '2025-02-28',
          description:
            'Advised a U.S. industrial company on selling its flow-control division, with sites in the U.S. and five European countries, to a Japanese buyer.',
          technologies_used: [
            'Carve-out structuring',
            'Transition services agreements',
            'CFIUS review',
            'Works council consultations',
            'Multi-jurisdiction closing',
          ],
          highlights: [
            'Coordinated local counsel in six countries through a staggered closing',
            'Secured CFIUS clearance without mitigation after a 45-day review',
          ],
        },
      ],
      skills: {
        summary_text:
          'Public and private M&A for sponsors and strategic buyers, with strong command of deal structuring and negotiation.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Transactions',
            skill_list: [
              'Public company M&A',
              'Private equity buyouts',
              'Take-privates and tender offers',
              'Carve-outs',
              'Joint ventures',
              'Minority investments',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Deal Terms',
            skill_list: [
              'Purchase agreement drafting',
              'R&W insurance',
              'Earn-outs',
              'Termination fees',
              'Equity commitment letters',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Regulatory',
            skill_list: [
              'HSR Act',
              'CFIUS',
              'Delaware corporate law',
              'SEC disclosure',
            ],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Practice Management',
            skill_list: [
              'Client development',
              'Associate supervision',
              'Deal team staffing',
              'Legal budgeting',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Admitted to Practice, New York',
          issuing_organization:
            'New York Supreme Court, Appellate Division, First Department',
          credential_id: '4892517',
          date_obtained: '2011-01-26',
        },
        {
          id: 'cert-2',
          name: 'Admitted to Practice, New Jersey',
          issuing_organization: 'Supreme Court of New Jersey',
          date_obtained: '2011-03-14',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        {
          id: 'lang-2',
          language_name: 'French',
          proficiency: 'Professional working proficiency',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title:
            'What Sponsors Really Pay: Reverse Termination Fees After 2022',
          publisher_or_conference: 'The Deal Counsel Quarterly',
          publication_date: '2024-03-15',
          description:
            'Analysis of reverse termination fees in 60 sponsor-backed take-privates announced in 2022 and 2023.',
        },
        {
          id: 'pub-2',
          title: 'Carve-Outs Under CFIUS Scrutiny',
          publisher_or_conference: 'Northeast M&A Institute 2025',
          publication_date: '2025-10-09',
          description:
            'Panel on timing and deal protection when a foreign buyer needs CFIUS clearance.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Dealmaker of the Year, Private Equity',
          awarding_body: 'Transaction Counsel Awards',
          date_awarded: '2024-06-06',
          description: 'For the $2.1 billion healthcare IT take-private.',
        },
        {
          id: 'award-2',
          name: 'Rising Star, Mergers & Acquisitions',
          awarding_body: 'Legal Ledger',
          date_awarded: '2019-10-17',
          description: 'Named one of 40 New York deal lawyers under 40.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Harlem Small Business Legal Clinic',
          role: 'Pro Bono Counsel',
          cause: 'Economic Development',
          start_date: '2015-01-01',
          end_date: 'Present',
          description:
            'Give free corporate legal help to small business owners in Upper Manhattan, mostly first-time founders.',
          highlights: [
            'Formed entities and drafted leases or partnership agreements for 35+ businesses',
            'Run an annual workshop on contracts and commercial leases for local entrepreneurs',
          ],
        },
      ],
    },
  },

  // 10. Samuel Mensah: Epidemiologist, Geneva (British English)
  {
    id: 'samuel-mensah',
    portrait:
      'a Ghanaian man in his late 30s with a close-cropped fade and a neat short beard, wearing a navy blazer over a white open-collar shirt and rimless glasses, with a warm, thoughtful smile',
    cv: {
      about_me: {
        full_name: 'Samuel Mensah',
        target_job_title: 'Epidemiologist',
        email: 'samuel.mensah@email.com',
        phone: '+41 79 482 36 15',
        address: 'Geneva, Switzerland',
        links: [
          {
            key: 'LinkedIn',
            value: 'https://linkedin.com/in/samuel-mensah-epi',
          },
          { key: 'GitHub', value: 'https://github.com/smensah-epi' },
        ],
      },
      summary:
        'Infectious disease epidemiologist with 14 years of experience in outbreak surveillance, from district health offices in Ghana to multi-country programmes run from Geneva. Trained at the University of Ghana and LSHTM. I build the models and dashboards that tell response teams where cases are heading, and I spend as much time training field staff as writing code.',
      experience: [
        {
          id: 'exp-1',
          job_title: 'Senior Epidemiologist, Outbreak Analytics',
          company_name: 'Global Health Surveillance Alliance',
          location: 'Geneva, Switzerland',
          start_date: '2021-06-01',
          end_date: 'Present',
          description:
            'Lead a team of four analysts supporting cholera, measles and mpox surveillance with ministries of health in 11 African countries.',
          highlights: [
            'Built a weekly cholera nowcasting model now used by response teams in nine countries',
            'Deployed to Kinshasa for six weeks in 2024 to set up mpox case and contact analysis',
            'Trained 140 field epidemiologists in R, outbreak analysis and data quality checks',
            'Secured CHF 2.3 million in donor funding for a regional early warning programme',
          ],
        },
        {
          id: 'exp-2',
          job_title: 'Postdoctoral Research Fellow',
          company_name: 'Alpine Centre for Global Health Research',
          location: 'Basel, Switzerland',
          start_date: '2019-03-01',
          end_date: '2021-05-31',
          description:
            'Worked on transmission modelling for malaria and, from March 2020, COVID-19 in sub-Saharan Africa.',
          highlights: [
            'Developed age-structured COVID-19 models used in planning by three West African ministries',
            'Published five peer-reviewed papers, three as first author',
            'Supervised two MSc students and co-taught a short course on infectious disease modelling',
          ],
        },
        {
          id: 'exp-3',
          job_title: 'Research Officer, Epidemiology',
          company_name: 'Volta Health Research Centre',
          location: 'Accra, Ghana',
          start_date: '2012-09-01',
          end_date: '2015-08-31',
          description:
            'Ran field studies and surveillance analysis on malaria and diarrhoeal disease across southern Ghana.',
          highlights: [
            'Coordinated a survey of 3,200 households across four districts using tablet-based data collection',
            'Analysed district surveillance data that flagged the 2014 cholera surge two weeks early',
          ],
        },
      ],
      education: [
        {
          id: 'edu-1',
          institution_name: 'London School of Hygiene & Tropical Medicine',
          degree_name: 'Doctor of Philosophy (PhD)',
          field_of_study: 'Epidemiology',
          start_date: '2015-09-01',
          end_date: '2019-02-28',
          description:
            'Thesis on the spatial and seasonal drivers of cholera transmission in coastal West Africa, with fieldwork in Accra and Lomé.',
        },
        {
          id: 'edu-2',
          institution_name: 'University of Ghana',
          degree_name: 'Master of Public Health (MPH)',
          field_of_study: 'Epidemiology and Disease Control',
          start_date: '2010-08-01',
          end_date: '2012-07-31',
          description:
            'Field placement with a regional disease surveillance unit in Greater Accra.',
        },
      ],
      projects: [
        {
          id: 'proj-1',
          project_name: 'Regional Cholera Early Warning Dashboard',
          role: 'Technical Lead',
          start_date: '2022-01-01',
          end_date: '2023-06-30',
          description:
            'An R Shiny dashboard that pulls weekly district data and flags areas where cholera cases are likely to rise over the next four weeks.',
          technologies_used: [
            'R',
            'Shiny',
            'Stan',
            'PostgreSQL',
            'DHIS2 API',
            'Bayesian spatial models',
          ],
          highlights: [
            'Gives response teams a four-week district-level forecast, updated every Monday',
            'Flagged 78% of district outbreaks in the 2023 season at least two weeks ahead',
          ],
        },
        {
          id: 'proj-2',
          project_name: 'Dengue Serosurvey in Coastal Ghana and Togo',
          role: 'Principal Investigator',
          start_date: '2023-09-01',
          end_date: '2025-03-31',
          description:
            'A cross-sectional serosurvey of 2,400 people to estimate how much dengue circulates undetected along the coast.',
          technologies_used: [
            'Multistage cluster sampling',
            'KoboToolbox',
            'IgG ELISA',
            'Stata',
            'R',
          ],
          highlights: [
            'Found 31% seroprevalence, roughly ten times the rate implied by reported cases',
            "Results fed into both countries' 2025 arbovirus surveillance plans",
          ],
        },
      ],
      skills: {
        summary_text:
          'Infectious disease epidemiology and outbreak analytics, combining statistical modelling with hands-on field experience.',
        categorized: [
          {
            id: 'skill-cat-1',
            category_name: 'Epidemiological Methods',
            skill_list: [
              'Outbreak investigation',
              'Surveillance system design',
              'Transmission modelling',
              'Nowcasting and forecasting',
              'Serosurveys',
              'Study design',
            ],
          },
          {
            id: 'skill-cat-2',
            category_name: 'Statistics & Data',
            skill_list: [
              'R and Shiny',
              'Stan',
              'Stata',
              'Python',
              'PostgreSQL',
              'QGIS',
            ],
          },
          {
            id: 'skill-cat-3',
            category_name: 'Field & Surveillance Tools',
            skill_list: ['DHIS2', 'KoboToolbox', 'Go.Data', 'ODK'],
          },
          {
            id: 'skill-cat-4',
            category_name: 'Communication & Leadership',
            skill_list: [
              'Team leadership',
              'Grant writing',
              'Training field staff',
              'Briefing ministries and donors',
              'Scientific writing',
            ],
          },
        ],
      },
      certifications: [
        {
          id: 'cert-1',
          name: 'Certified in Public Health (CPH)',
          issuing_organization: 'National Board of Public Health Examiners',
          date_obtained: '2020-10-15',
        },
        {
          id: 'cert-2',
          name: 'ICH Good Clinical Practice (E6 R2)',
          issuing_organization: 'Global Health Training Centre',
          date_obtained: '2025-07-10',
          expiration_date: '2028-07-10',
        },
      ],
      languages: [
        { id: 'lang-1', language_name: 'English', proficiency: 'Native' },
        { id: 'lang-2', language_name: 'Twi', proficiency: 'Native' },
        {
          id: 'lang-3',
          language_name: 'French',
          proficiency: 'Professional working proficiency (C1)',
        },
      ],
      publications: [
        {
          id: 'pub-1',
          title:
            'Real-Time Nowcasting of Cholera Incidence Across Nine African Countries',
          publisher_or_conference: 'ASTMH Annual Meeting 2024',
          publication_date: '2024-11-13',
          description:
            'Oral presentation on the forecast accuracy of the regional early warning model over two seasons.',
        },
        {
          id: 'pub-2',
          title:
            'Hidden Burden: Dengue Seroprevalence on the Gulf of Guinea Coast',
          publisher_or_conference:
            'Global Health Surveillance Alliance Technical Reports',
          publication_date: '2025-06-30',
          description:
            'Technical report presenting serosurvey findings and surveillance recommendations for Ghana and Togo.',
        },
      ],
      awards: [
        {
          id: 'award-1',
          name: 'Early Career Investigator Award',
          awarding_body: 'Pan-African Epidemiology Network',
          date_awarded: '2022-10-21',
          description:
            'For work on cholera forecasting in West and Central Africa.',
        },
        {
          id: 'award-2',
          name: 'Best Oral Presentation',
          awarding_body: 'Alpine Global Health Symposium 2020',
          date_awarded: '2020-11-26',
          description:
            'For COVID-19 modelling work with West African health ministries.',
        },
      ],
      volunteer_experience: [
        {
          id: 'vol-1',
          organization_name: 'Accra STEM Scholars Network',
          role: 'Mentor',
          cause: 'Education',
          start_date: '2017-01-01',
          end_date: 'Present',
          description:
            'Mentor Ghanaian students applying for postgraduate study in public health and the life sciences abroad.',
          highlights: [
            "Mentored 35 students, 22 of whom have gone on to funded master's or PhD places",
            'Run an online application-writing workshop every October',
          ],
        },
      ],
    },
  },
];
