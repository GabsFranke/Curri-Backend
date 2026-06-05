# TalentCV Backend

An intelligent backend for an AI-powered CV and career management platform. This project leverages a sophisticated hierarchical agent system to help users build, tailor, and design professional CVs.

## ✨ Core Features

-   **Hierarchical AI Agent System**: A multi-agent system with a supervisor, coordinators, and specialists that guide users through profile creation, CV writing, and design.
-   **Comprehensive Profile Management**: Manage all aspects of a professional profile, including experience, education, skills, projects, and more.
-   **Dynamic CV Generation**: Create and render beautiful CVs from dynamic templates using Handlebars.
-   **PDF Export**: Generate high-quality PDF versions of user CVs.
-   **Template & Style System**: A flexible system for defining and applying different visual styles and layouts to CVs.
-   **Subscription & Billing**: Integrated with Lemon Squeezy for managing user subscriptions and billing.
-   **Semantic Search**: Utilizes `pgvector` for intelligent searching and matching of profile and job-related content.
-   **Secure Authentication**: User authentication and management handled via Auth0.
-   **Task & Workflow Management**: Robust system for handling asynchronous agent tasks and user workflows.

## 🚀 Tech Stack

-   **Framework**: [NestJS](https://nestjs.com/)
-   **Language**: [TypeScript](https://www.typescriptlang.org/)
-   **ORM**: [Prisma](https://www.prisma.io/)
-   **Database**: [PostgreSQL](https://www.postgresql.org/) with the [pgvector](https://github.com/pgvector/pgvector) extension
-   **Authentication**: [Auth0](https://auth0.com/)
-   **Billing**: [Lemon Squeezy](https://www.lemonsqueezy.com/)
-   **API Documentation**: [Swagger (OpenAPI)](https://swagger.io/)
-   **Testing**: [Jest](https://jestjs.io/)
-   **Containerization**: [Docker](https://www.docker.com/)

## 🏁 Getting Started

### Prerequisites

-   [Node.js](https://nodejs.org/en/) (v20 or higher recommended)
-   [Docker](https://www.docker.com/) and [Docker Compose](https://docs.docker.com/compose/)
-   A running PostgreSQL instance (can be started via the provided `docker-compose.yml`)

### Installation

1.  **Clone the repository:**
    ```bash
    git clone <repository-url>
    cd backend
    ```

2.  **Install dependencies:**
    ```bash
    npm install
    ```

3.  **Set up environment variables:**

    Create a `.env` file in the root of the backend directory. You can copy the example structure below.
    ```env
    # Application
    PORT=8080
    NODE_ENV=development

    # Database
    DATABASE_URL="postgresql://USER:PASSWORD@HOST:PORT/DATABASE?schema=user_content"

    # Auth0
    AUTH0_ISSUER_URL=
    AUTH0_AUDIENCE=
    AUTH0_CLIENT_ID=
    AUTH0_CLIENT_SECRET=
    AUTH0_DOMAIN=

    # Lemon Squeezy
    LEMON_SQUEEZY_API_KEY=
    LEMON_SQUEEZY_WEBHOOK_SECRET=
    LEMON_SQUEEZY_STORE_ID=

    # Storage (Example for local storage)
    STORAGE_PROVIDER=local
    LOCAL_STORAGE_PATH=./uploads

    # LLM Provider API Keys (example)
    OPENAI_API_KEY=
    ANTHROPIC_API_KEY=
    ```

4.  **Start the database:**

    The `docker-compose.yml` file includes a service for a PostgreSQL database.
    ```bash
    docker-compose up -d db
    ```

5.  **Run database migrations:**

    Apply the database schema using Prisma Migrate.
    ```bash
    npx prisma migrate deploy
    ```

6.  **Seed the database (Optional):**

    The project contains seed data for templates and styles.
    ```bash
    npx prisma db seed
    ```

### Running the Application

```bash
# Development mode with watch
npm run start:dev

# Production mode
npm run start:prod
```

The application will be running on the port specified in your `.env` file (default: `8080`).

## 🧪 Testing

The project uses Jest for unit, integration, and E2E tests.

```bash
# Run all unit and integration tests
npm test

# Run tests in watch mode
npm run test:watch

# Generate a test coverage report
npm run test:cov

# Run end-to-end tests
npm run test:e2e
```

## 📚 API Documentation

Once the application is running, you can access the Swagger UI for API documentation and testing at:

`http://localhost:8080/api-docs`

## 🏗️ Project Structure

```
.
├── prisma/      # Prisma schema, migrations, and seed scripts
├── scripts/     # Standalone utility scripts for project maintenance
├── src/         # Main application source code
│   ├── agent/       # Core hierarchical AI agent system
│   ├── auth/        # Authentication (Auth0, JWT)
│   ├── billing/     # Billing logic (separate from Lemon Squeezy integration)
│   ├── chat/        # Chat session and history management
│   ├── common/      # Shared utilities, filters, decorators
│   ├── config/      # Application configuration management
│   ├── cv/          # CV creation, templating, and PDF generation
│   ├── database/    # Prisma service module
│   ├── llm-proxy/   # Proxy service for communicating with LLM providers
│   ├── lemon-squeezy-integration/ # Webhooks and services for Lemon Squeezy
│   ├── profile-data/ # User profile data management
│   ├── storage/     # Abstracted file storage (local, GCS, Azure)
│   ├── subscription/# Subscription status management
│   ├── users/       # User management
│   └── waitlist/    # Waitlist management for new users
├── test/        # End-to-end tests
...
```

## 🤝 Contributing

Contributions are welcome! Please open an issue or submit a pull request for any changes.

> **Note**: This is a demo PR to verify the CI/CD and PR workflow from the automated agent environment.