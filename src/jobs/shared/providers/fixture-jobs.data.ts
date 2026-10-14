/**
 * Static job postings served by the dev-only fixture provider
 * (`JOBS_FIXTURE_PROVIDER=true`).
 *
 * Every company name is invented and every URL uses a reserved example
 * domain (RFC 2606), so nothing here refers to a real employer or posting.
 * The set is deliberately varied so the Jobs For You UI and the matcher can be
 * exercised end to end without calling a real job board:
 *
 * - roles across frontend, backend, full stack, data, devops and product
 * - remote and on-site, full-time, part-time and contract
 * - USD, EUR, GBP and CAD salaries, plus postings without any salary
 * - posting ages from 0 to 35 days, so every age badge colour appears
 * - descriptions with explicit requirement and nice-to-have sections
 */
export interface FixtureJob {
  id: string;
  title: string;
  company: string;
  location: string;
  isRemote: boolean;
  employmentType: 'FULLTIME' | 'PARTTIME' | 'CONTRACTOR';
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  /** Age of the posting; converted to a `postedDate` relative to "now". */
  postedDaysAgo: number;
  url: string;
  description: string;
}

export const FIXTURE_JOBS: readonly FixtureJob[] = [
  {
    id: 'fx-01',
    title: 'Senior Frontend Engineer (React, TypeScript)',
    company: 'Quillberry Health',
    location: 'Remote (US)',
    isRemote: true,
    employmentType: 'FULLTIME',
    salaryMin: 140000,
    salaryMax: 175000,
    salaryCurrency: 'USD',
    postedDaysAgo: 1,
    url: 'https://jobs.example.com/quillberry-health/senior-frontend-engineer',
    description:
      'Quillberry Health builds patient scheduling and telehealth tools used by more than 400 clinics. We are looking for a Senior Frontend Engineer to lead the rebuild of our clinician dashboard.\n\n' +
      'What you will do: own complex React features from design review to release, shape our component library, improve accessibility (WCAG 2.1 AA) and performance, and mentor two mid-level engineers.\n\n' +
      'Requirements: 5+ years of professional frontend experience; expert knowledge of React and TypeScript; solid HTML, CSS and modern JavaScript; experience with state management (Redux or Zustand) and REST APIs; strong testing habits with Jest and React Testing Library.\n\n' +
      'Nice to have: Next.js, GraphQL, Storybook, experience in healthcare or other regulated domains, and familiarity with Cypress or Playwright.',
  },
  {
    id: 'fx-02',
    title: 'Frontend Developer (Vue.js)',
    company: 'Velloria Commerce',
    location: 'Berlin, Germany',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 60000,
    salaryMax: 75000,
    salaryCurrency: 'EUR',
    postedDaysAgo: 9,
    url: 'https://careers.example.org/velloria-commerce/frontend-developer-vue',
    description:
      'Velloria Commerce runs a marketplace for independent fashion labels across Europe. Our Berlin team is hiring a Frontend Developer to work on the storefront and the seller back office.\n\n' +
      'Responsibilities: build product listing, checkout and order tracking features in Vue.js, work closely with designers on a consistent design system, and keep page load times low on mobile networks.\n\n' +
      'Requirements: 3+ years of experience building web applications; strong Vue.js (Vue 3, Composition API) and JavaScript skills; good command of CSS, responsive layouts and SCSS; experience consuming REST APIs; fluent English.\n\n' +
      'Nice to have: TypeScript, Nuxt, Pinia, Vitest, German language skills and e-commerce experience.',
  },
  {
    id: 'fx-03',
    title: 'Junior Frontend Developer',
    company: 'Oakvane Learning',
    location: 'Austin, TX',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 65000,
    salaryMax: 80000,
    salaryCurrency: 'USD',
    postedDaysAgo: 23,
    url: 'https://boards.example.net/oakvane-learning/junior-frontend-developer',
    description:
      'Oakvane Learning makes interactive reading lessons for K-8 classrooms. We are hiring a Junior Frontend Developer who wants to grow inside a supportive, pair-programming culture.\n\n' +
      'You will build lesson player features, fix bugs reported by teachers, and write tests for new components. Every new engineer gets a dedicated mentor and a learning budget.\n\n' +
      'Requirements: 1+ year of experience (internships and bootcamp projects count); working knowledge of JavaScript, HTML and CSS; some experience with React; basic Git skills; eagerness to learn and to ask questions.\n\n' +
      'Nice to have: TypeScript, accessibility basics, experience with Figma, and an interest in education technology.',
  },
  {
    id: 'fx-04',
    title: 'UI Engineer, Design Systems',
    company: 'Cobaltune Media',
    location: 'Remote (Europe)',
    isRemote: true,
    employmentType: 'FULLTIME',
    postedDaysAgo: 4,
    url: 'https://careers.example.org/cobaltune-media/ui-engineer-design-systems',
    description:
      'Cobaltune Media publishes podcasts and video series for a global audience. Our design systems team maintains the shared component library used by six product teams.\n\n' +
      'As a UI Engineer you will design component APIs, document usage in Storybook, run visual regression testing, and partner with designers on tokens, theming and dark mode.\n\n' +
      'Requirements: 4+ years of frontend experience; deep CSS knowledge including layout, animation and custom properties; React and TypeScript; experience publishing and versioning a component library; a strong eye for accessibility.\n\n' +
      'Nice to have: Figma tokens workflows, Chromatic, Web Components, and experience with media players.',
  },
  {
    id: 'fx-05',
    title: 'Lead Frontend Architect',
    company: 'Fernhollow Bank',
    location: 'London, UK',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 95000,
    salaryMax: 120000,
    salaryCurrency: 'GBP',
    postedDaysAgo: 30,
    url: 'https://jobs.example.com/fernhollow-bank/lead-frontend-architect',
    description:
      'Fernhollow Bank is a digital-first retail bank with 2 million customers. We are looking for a Lead Frontend Architect to set the technical direction for our web banking platform.\n\n' +
      'You will define frontend architecture across micro-frontends, lead a guild of 20 engineers, drive security and performance standards, and work with compliance on audit requirements.\n\n' +
      'Requirements: 8+ years of frontend engineering experience, including 2+ years in a lead or architect role; expert React and TypeScript; experience with micro-frontend architecture (Module Federation or similar); strong knowledge of web security (CSP, OAuth 2.0, OWASP); excellent stakeholder communication.\n\n' +
      'Nice to have: financial services experience, Angular, and experience scaling CI/CD for large frontend monorepos.',
  },
  {
    id: 'fx-06',
    title: 'Backend Engineer (Node.js)',
    company: 'Tidewell Energy',
    location: 'Remote (US)',
    isRemote: true,
    employmentType: 'FULLTIME',
    salaryMin: 130000,
    salaryMax: 160000,
    salaryCurrency: 'USD',
    postedDaysAgo: 2,
    url: 'https://boards.example.net/tidewell-energy/backend-engineer-node',
    description:
      'Tidewell Energy helps households manage rooftop solar and home batteries. Our backend team builds the APIs that collect device telemetry and schedule charging.\n\n' +
      'You will design and build services in Node.js and TypeScript, model data in PostgreSQL, process event streams, and take part in an on-call rotation with sensible hours.\n\n' +
      'Requirements: 4+ years of backend development experience; strong Node.js and TypeScript; experience designing REST APIs; solid SQL and PostgreSQL skills; experience with message queues (Kafka, RabbitMQ or SQS); writing automated tests.\n\n' +
      'Nice to have: NestJS, TimescaleDB, AWS (Lambda, ECS), Docker, and an interest in clean energy.',
  },
  {
    id: 'fx-07',
    title: 'Senior Python Backend Engineer',
    company: 'Pinecrest Ledger',
    location: 'New York, NY',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 165000,
    salaryMax: 200000,
    salaryCurrency: 'USD',
    postedDaysAgo: 12,
    url: 'https://jobs.example.com/pinecrest-ledger/senior-python-backend-engineer',
    description:
      'Pinecrest Ledger provides accounting automation for mid-sized companies. We are hiring a Senior Python Backend Engineer for our reconciliation engine team in New York (hybrid, three days in office).\n\n' +
      'You will own services that match millions of transactions per day, design data models for double-entry bookkeeping, and improve reliability and observability.\n\n' +
      'Requirements: 6+ years of backend experience; expert Python; Django or FastAPI; PostgreSQL performance tuning; experience with Celery or similar task queues; strong understanding of API design and data integrity.\n\n' +
      'Nice to have: fintech or accounting domain knowledge, Redis, Kubernetes, and experience with event sourcing.',
  },
  {
    id: 'fx-08',
    title: 'Java Software Engineer',
    company: 'Harborlight Insurance',
    location: 'Chicago, IL',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 110000,
    salaryMax: 140000,
    salaryCurrency: 'USD',
    postedDaysAgo: 27,
    url: 'https://careers.example.org/harborlight-insurance/java-software-engineer',
    description:
      'Harborlight Insurance is modernizing its policy administration platform. Join the claims team in Chicago to move core workflows from a legacy monolith to well-tested services.\n\n' +
      'You will build Spring Boot services, write integration tests, and work with business analysts to translate claims rules into code.\n\n' +
      'Requirements: 3+ years of professional Java experience; Spring Boot and Spring Data; SQL (Oracle or PostgreSQL); REST API design; unit and integration testing with JUnit; comfort working with legacy code and a willingness to improve it step by step.\n\n' +
      'Nice to have: Kafka, Kotlin, insurance domain experience, and AWS certification.',
  },
  {
    id: 'fx-09',
    title: 'Go Backend Developer (Contract)',
    company: 'Nimbuspoint Cloud',
    location: 'Remote',
    isRemote: true,
    employmentType: 'CONTRACTOR',
    postedDaysAgo: 17,
    url: 'https://boards.example.net/nimbuspoint-cloud/go-backend-developer-contract',
    description:
      'Nimbuspoint Cloud offers managed object storage for developers. We need a contract Go Backend Developer for six months to help ship a new billing and usage metering pipeline.\n\n' +
      'You will write high-throughput Go services, define gRPC interfaces, and work with our SRE team on rollout and monitoring.\n\n' +
      'Requirements: 4+ years of backend experience with at least 2 years of Go; gRPC and Protocol Buffers; PostgreSQL or CockroachDB; experience with distributed systems concepts such as idempotency and exactly-once processing; availability for 4 hours overlap with UTC.\n\n' +
      'Nice to have: Prometheus, OpenTelemetry, ClickHouse, and prior billing system work.',
  },
  {
    id: 'fx-10',
    title: 'Backend Engineer, Payments (Kotlin)',
    company: 'Marigold Mobility',
    location: 'Amsterdam, Netherlands',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 70000,
    salaryMax: 90000,
    salaryCurrency: 'EUR',
    postedDaysAgo: 34,
    url: 'https://jobs.example.com/marigold-mobility/backend-engineer-payments',
    description:
      'Marigold Mobility runs e-bike and scooter sharing in twelve European cities. The payments team handles wallets, trip pricing and refunds for millions of rides.\n\n' +
      'You will build payment services in Kotlin, integrate payment service providers, and make sure every euro is accounted for.\n\n' +
      'Requirements: 4+ years of backend experience; Kotlin or Java; Spring Boot or Ktor; PostgreSQL with careful transaction handling; experience integrating third-party payment APIs; understanding of PCI DSS and secure handling of financial data.\n\n' +
      'Nice to have: Kafka, event-driven architecture, Kubernetes, and Dutch language skills.',
  },
  {
    id: 'fx-11',
    title: 'Full Stack Engineer (React, Node.js)',
    company: 'Kestrelbyte',
    location: 'Remote (US, Canada)',
    isRemote: true,
    employmentType: 'FULLTIME',
    salaryMin: 120000,
    salaryMax: 150000,
    salaryCurrency: 'USD',
    postedDaysAgo: 0,
    url: 'https://careers.example.org/kestrelbyte/full-stack-engineer',
    description:
      'Kestrelbyte builds collaborative project planning software for construction firms. We are a 40-person, fully remote team and we ship to customers every day.\n\n' +
      'As a Full Stack Engineer you will build features end to end: React frontends, Node.js APIs, and the PostgreSQL schemas behind them. You will talk to customers and help decide what to build next.\n\n' +
      'Requirements: 3+ years of full stack experience; React and TypeScript; Node.js (Express or NestJS); PostgreSQL; REST API design; comfortable with product ownership and async written communication.\n\n' +
      'Nice to have: GraphQL, AWS, Docker, real-time collaboration (WebSockets, CRDTs), and construction or field-service experience.',
  },
  {
    id: 'fx-12',
    title: 'Full Stack Developer (Next.js, PostgreSQL)',
    company: 'Sablewind Games',
    location: 'Toronto, ON, Canada',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 95000,
    salaryMax: 120000,
    salaryCurrency: 'CAD',
    postedDaysAgo: 8,
    url: 'https://jobs.example.com/sablewind-games/full-stack-developer',
    description:
      'Sablewind Games is an indie studio with a community of 3 million players. We are hiring a Full Stack Developer to build our player portal, leaderboards and in-game store website.\n\n' +
      'You will work in Next.js and TypeScript on the frontend and Node.js on the backend, with PostgreSQL and Redis for storage. Releases follow our seasonal game updates.\n\n' +
      'Requirements: 2+ years of professional web development; Next.js and React; TypeScript; Node.js; PostgreSQL and SQL query design; experience with authentication flows and payments.\n\n' +
      'Nice to have: Redis, Prisma, Stripe, game industry experience, and a portfolio of shipped side projects.',
  },
  {
    id: 'fx-13',
    title: 'Software Engineer, Full Stack (Ruby on Rails)',
    company: 'Ravelly Retail',
    location: 'Denver, CO',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 115000,
    salaryMax: 140000,
    salaryCurrency: 'USD',
    postedDaysAgo: 20,
    url: 'https://boards.example.net/ravelly-retail/full-stack-rails-engineer',
    description:
      'Ravelly Retail provides point-of-sale and inventory software for independent bookstores and gift shops. Our Denver team owns the merchant web app.\n\n' +
      'You will build features in Ruby on Rails with Hotwire, improve test coverage, and work with support to fix issues merchants hit during busy seasons such as the holidays and back-to-school.\n\n' +
      'Requirements: 3+ years of experience with Ruby on Rails; JavaScript and HTML/CSS; PostgreSQL; RSpec; experience with background jobs (Sidekiq); clear communication with non-technical colleagues.\n\n' +
      'Nice to have: Hotwire (Turbo, Stimulus), React, retail or POS experience, and AWS.',
  },
  {
    id: 'fx-14',
    title: 'Senior Full Stack Engineer (TypeScript, GraphQL)',
    company: 'Glimmerstack',
    location: 'Remote',
    isRemote: true,
    employmentType: 'FULLTIME',
    postedDaysAgo: 15,
    url: 'https://careers.example.org/glimmerstack/senior-full-stack-engineer',
    description:
      'Glimmerstack is a headless CMS for marketing teams. We are looking for a Senior Full Stack Engineer to work on our content editor and the GraphQL delivery API.\n\n' +
      'You will design GraphQL schemas, build rich text editing features in React, and improve API latency for customers serving content to millions of visitors.\n\n' +
      'Requirements: 5+ years of software engineering experience; TypeScript across frontend and backend; React; Node.js; GraphQL (Apollo or similar); PostgreSQL; experience with caching strategies and CDNs.\n\n' +
      'Nice to have: ProseMirror or Slate, Kubernetes, Elasticsearch, and open source contributions.',
  },
  {
    id: 'fx-15',
    title: 'Data Engineer (Spark, Airflow)',
    company: 'Driftmark Freight',
    location: 'Remote (US)',
    isRemote: true,
    employmentType: 'FULLTIME',
    salaryMin: 135000,
    salaryMax: 165000,
    salaryCurrency: 'USD',
    postedDaysAgo: 3,
    url: 'https://jobs.example.com/driftmark-freight/data-engineer',
    description:
      'Driftmark Freight matches shippers with trucking carriers. Our data platform team builds the pipelines behind pricing, route planning and carrier scoring.\n\n' +
      'You will build batch and streaming pipelines, maintain our lakehouse, and partner with data scientists to productionize models that refresh prices every few minutes.\n\n' +
      'Requirements: 4+ years of data engineering experience; Python and SQL; Apache Spark; Apache Airflow; experience with a cloud data warehouse (Snowflake, BigQuery or Redshift); data modeling and data quality testing.\n\n' +
      'Nice to have: Kafka, dbt, Delta Lake, Terraform, and logistics domain knowledge.',
  },
  {
    id: 'fx-16',
    title: 'Data Scientist, Pricing',
    company: 'Wavecrest Travel',
    location: 'Seattle, WA',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 130000,
    salaryMax: 160000,
    salaryCurrency: 'USD',
    postedDaysAgo: 11,
    url: 'https://careers.example.org/wavecrest-travel/data-scientist-pricing',
    description:
      'Wavecrest Travel sells vacation packages online. The pricing team uses experimentation and forecasting to set fair, competitive prices.\n\n' +
      'You will build demand forecasting models, design and analyze A/B tests, and present recommendations to commercial leaders every quarter in a clear, visual way.\n\n' +
      'Requirements: 3+ years of experience as a data scientist; Python (pandas, scikit-learn); strong SQL; statistics and experimental design; time series forecasting; clear data storytelling.\n\n' +
      'Nice to have: a PhD or MSc in a quantitative field, Bayesian methods, PyMC, Spark, and travel or e-commerce experience.',
  },
  {
    id: 'fx-17',
    title: 'Machine Learning Engineer',
    company: 'Silverpine Robotics',
    location: 'Boston, MA',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 160000,
    salaryMax: 195000,
    salaryCurrency: 'USD',
    postedDaysAgo: 25,
    url: 'https://boards.example.net/silverpine-robotics/machine-learning-engineer',
    description:
      'Silverpine Robotics builds warehouse picking robots. Our perception team trains models that recognize and grasp thousands of product types.\n\n' +
      'You will train and deploy computer vision models, build data labeling and evaluation pipelines, and optimize inference on edge GPUs so robots react in under 100 milliseconds on the warehouse floor.\n\n' +
      'Requirements: 4+ years of machine learning engineering experience; Python; PyTorch; computer vision (object detection, segmentation); MLOps practices such as experiment tracking and model versioning; Docker.\n\n' +
      'Nice to have: C++, TensorRT, ROS, CUDA, and robotics experience.',
  },
  {
    id: 'fx-18',
    title: 'Analytics Engineer (dbt, SQL)',
    company: 'Orbitano Systems',
    location: 'Remote (Europe)',
    isRemote: true,
    employmentType: 'FULLTIME',
    salaryMin: 105000,
    salaryMax: 130000,
    salaryCurrency: 'USD',
    postedDaysAgo: 33,
    url: 'https://jobs.example.com/orbitano-systems/analytics-engineer',
    description:
      'Orbitano Systems sells fleet tracking hardware and software. The analytics team turns raw device and billing data into trusted metrics for every department.\n\n' +
      'You will own dbt models, define metrics with stakeholders, build dashboards, and enforce data quality with tests and documentation that the whole company can read.\n\n' +
      'Requirements: 3+ years of experience in analytics engineering or BI; expert SQL; dbt; a cloud warehouse (Snowflake or BigQuery); a BI tool such as Looker or Metabase; Git-based workflows.\n\n' +
      'Nice to have: Python, Airflow or Dagster, SaaS metrics knowledge (ARR, churn, cohorts), and IoT data experience.',
  },
  {
    id: 'fx-19',
    title: 'DevOps Engineer (AWS, Terraform)',
    company: 'Nimbuspoint Cloud',
    location: 'Remote (US)',
    isRemote: true,
    employmentType: 'FULLTIME',
    salaryMin: 125000,
    salaryMax: 155000,
    salaryCurrency: 'USD',
    postedDaysAgo: 5,
    url: 'https://careers.example.org/nimbuspoint-cloud/devops-engineer',
    description:
      'Nimbuspoint Cloud offers managed object storage for developers. Our infrastructure team keeps hundreds of services running across three AWS regions.\n\n' +
      'You will manage infrastructure as code, improve CI/CD pipelines, harden security, and help product teams ship safely and quickly with self-service tooling and good defaults.\n\n' +
      'Requirements: 4+ years of DevOps or infrastructure experience; AWS (EC2, VPC, IAM, EKS); Terraform; Docker and Kubernetes; CI/CD with GitHub Actions or GitLab CI; Linux and Bash scripting.\n\n' +
      'Nice to have: Helm, Argo CD, Prometheus and Grafana, Go or Python, and AWS certifications.',
  },
  {
    id: 'fx-20',
    title: 'Site Reliability Engineer',
    company: 'Copperloom Security',
    location: 'Dublin, Ireland',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 75000,
    salaryMax: 95000,
    salaryCurrency: 'EUR',
    postedDaysAgo: 13,
    url: 'https://jobs.example.com/copperloom-security/site-reliability-engineer',
    description:
      'Copperloom Security provides identity and access management for enterprises. Our SRE team owns availability for a platform with a 99.99% uptime commitment.\n\n' +
      'You will define SLOs, run incident response and blameless postmortems, automate toil, and improve observability across services.\n\n' +
      'Requirements: 3+ years of SRE or production operations experience; Kubernetes; Prometheus, Grafana or Datadog; strong Linux and networking fundamentals; scripting in Python or Go; on-call experience.\n\n' +
      'Nice to have: GCP, Terraform, chaos engineering, security certifications, and experience with identity protocols (SAML, OIDC).',
  },
  {
    id: 'fx-21',
    title: 'Platform Engineer (Kubernetes)',
    company: 'Tidewell Energy',
    location: 'Houston, TX',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 135000,
    salaryMax: 165000,
    salaryCurrency: 'USD',
    postedDaysAgo: 22,
    url: 'https://boards.example.net/tidewell-energy/platform-engineer',
    description:
      'Tidewell Energy helps households manage rooftop solar and home batteries. The platform team builds the internal developer platform every engineer deploys through.\n\n' +
      'You will run our Kubernetes clusters, build golden-path templates, manage service mesh and secrets, and improve developer experience.\n\n' +
      'Requirements: 5+ years of infrastructure or platform engineering experience; Kubernetes in production; Helm; Terraform; a major cloud provider (AWS or GCP); GitOps practices; strong troubleshooting skills.\n\n' +
      'Nice to have: Istio or Linkerd, Vault, Backstage, Go, and experience supporting IoT workloads.',
  },
  {
    id: 'fx-22',
    title: 'Cloud Security Engineer (Contract)',
    company: 'Brambleway Systems',
    location: 'Remote',
    isRemote: true,
    employmentType: 'CONTRACTOR',
    postedDaysAgo: 35,
    url: 'https://careers.example.org/brambleway-systems/cloud-security-engineer',
    description:
      'Brambleway Systems builds HR and payroll software for small businesses. We need a contract Cloud Security Engineer for nine months to prepare for a SOC 2 Type II audit.\n\n' +
      'You will review cloud configurations, implement guardrails, automate evidence collection, and train engineers on secure defaults.\n\n' +
      'Requirements: 4+ years of security engineering experience; AWS security services (IAM, GuardDuty, Security Hub, KMS); Terraform; experience with SOC 2 or ISO 27001 controls; threat modeling; scripting in Python.\n\n' +
      'Nice to have: Kubernetes security, SIEM tooling, CISSP or similar certification, and HR or payroll domain experience.',
  },
  {
    id: 'fx-23',
    title: 'Product Manager, Growth',
    company: 'Velloria Commerce',
    location: 'Remote (Europe)',
    isRemote: true,
    employmentType: 'FULLTIME',
    salaryMin: 80000,
    salaryMax: 100000,
    salaryCurrency: 'EUR',
    postedDaysAgo: 6,
    url: 'https://boards.example.net/velloria-commerce/product-manager-growth',
    description:
      'Velloria Commerce runs a marketplace for independent fashion labels across Europe. We are hiring a Product Manager to lead our growth squad of five engineers and a designer.\n\n' +
      'You will own the acquisition and activation funnel, run experiments, define metrics, and turn customer research into a clear roadmap.\n\n' +
      'Requirements: 3+ years of product management experience in a consumer or marketplace business; experience running A/B tests; strong analytical skills with SQL or a product analytics tool (Amplitude, Mixpanel); excellent written communication; experience working with agile teams.\n\n' +
      'Nice to have: SEO and CRM experience, fashion or e-commerce background, and German or French language skills.',
  },
  {
    id: 'fx-24',
    title: 'Senior Product Manager, Platform',
    company: 'Kestrelbyte',
    location: 'San Francisco, CA',
    isRemote: false,
    employmentType: 'FULLTIME',
    salaryMin: 170000,
    salaryMax: 210000,
    salaryCurrency: 'USD',
    postedDaysAgo: 19,
    url: 'https://jobs.example.com/kestrelbyte/senior-product-manager-platform',
    description:
      'Kestrelbyte builds collaborative project planning software for construction firms. Our platform group owns integrations, the public API and enterprise administration features.\n\n' +
      'You will define strategy for the API and integration ecosystem, work with enterprise customers on requirements, and partner with engineering leads on technical trade-offs.\n\n' +
      'Requirements: 5+ years of product management experience, including technical or platform products; experience with B2B SaaS and enterprise customers; ability to read API documentation and discuss system design; roadmap and prioritization skills; stakeholder management.\n\n' +
      'Nice to have: a software engineering background, experience with SSO and permissions models, and construction tech knowledge.',
  },
  {
    id: 'fx-25',
    title: 'Technical Product Owner (Part-time)',
    company: 'Fernhollow Bank',
    location: 'Lisbon, Portugal',
    isRemote: false,
    employmentType: 'PARTTIME',
    postedDaysAgo: 28,
    url: 'https://careers.example.org/fernhollow-bank/technical-product-owner',
    description:
      'Fernhollow Bank is a digital-first retail bank. Our Lisbon hub is looking for a part-time Technical Product Owner (24 hours per week) for the card payments team.\n\n' +
      'You will maintain the backlog, write user stories with clear acceptance criteria, coordinate releases with operations, and represent the team in quarterly planning.\n\n' +
      'Requirements: 2+ years as a product owner or business analyst in a software team; Scrum experience; ability to write precise user stories and acceptance criteria; working knowledge of REST APIs and JSON; fluent English.\n\n' +
      'Nice to have: card payments knowledge (ISO 8583, 3-D Secure), Jira and Confluence, SQL, and Portuguese language skills.',
  },
];
