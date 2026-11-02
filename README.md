# TalentCV Backend

An intelligent backend for an AI-powered CV and career management platform. One AI agent, Curri (built on Deep Agents), helps users build their profile and tailor and design professional CVs. See `docs/AGENT_SYSTEM.md` in the parent repo.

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

-   [Node.js](https://nodejs.org/en/) 24.15 or higher (the NestJS 12 CLI's floor; Jest needs 24.9+)
-   [Docker](https://www.docker.com/) and [Docker Compose](https://docs.docker.com/compose/)
-   An [Auth0](https://auth0.com/) tenant. Every request is authenticated against Auth0,
    and the server verifies tokens against your tenant's JWKS, so `AUTH0_ISSUER_URL` and
    `AUTH0_AUDIENCE` must be set before it will serve traffic.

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

    The `postinstall` hook runs `prisma generate` to build the typed Prisma client.
    Without it, the seed script and the server both fail with
    `@prisma/client did not initialize yet`.

3.  **Set up environment variables:**

    Copy the template, which documents every variable the server reads:
    ```bash
    cp .env.example .env
    ```

    The values that must be filled in before the server will start:

    | Variable | Purpose |
    | --- | --- |
    | `DATABASE_URL` | PostgreSQL connection string. The default already matches the Docker service in step 4. |
    | `AUTH0_ISSUER_URL` | Your Auth0 tenant URL, **with a trailing slash**. The JWKS is fetched from here. |
    | `AUTH0_AUDIENCE` | The Auth0 API identifier this server accepts tokens for. |

    At least one LLM provider key is also needed before the agent can do any work.

4.  **Start the database:**

    The `docker-compose.yml` file provides PostgreSQL with the pgvector extension.
    ```bash
    docker-compose up -d postgres_db
    ```

    It listens on port `5800`, which is what the `DATABASE_URL` in `.env.example`
    already points at.

5.  **Run database migrations:**

    Apply the database schema using Prisma Migrate.
    ```bash
    npx prisma migrate deploy
    ```

6.  **Seed the database (optional):**

    ```bash
    npx prisma db seed   # CV templates and styles
    npm run seed:demo    # a demo user with a fully populated profile
    ```

### Choosing an LLM provider

**No provider is enabled by default, and the app cannot do any agent work until
one is.** This is deliberate: a provider counts as enabled the moment its
variable holds a non-empty value, so shipping a placeholder key would list
models in the UI that fail the first time you use them.

Pick one:

| Provider | Enable with | Notes |
| --- | --- | --- |
| Ollama | `OLLAMA_BASE_URL` | Local, no account, no key. See below. |
| OpenAI | `OPENAI_API_KEY` | |
| Gemini | `GEMINI_API_KEY` or `GOOGLE_API_KEY` | |
| Anthropic | `ANTHROPIC_API_KEY` | |
| Bedrock | `AWS_REGION` plus AWS credentials | |
| Chutes | `CHUTES_API_KEY` | |
| Z.ai | `ZAI_API_KEY` | |

More than one can be enabled at once, in which case the model becomes selectable
in the UI. With none enabled the server still starts and logs a warning, and any
request that needs a model fails with a message saying so.

### Running with Ollama

The agents talk to any provider through the same adapter interface, so a local
[Ollama](https://ollama.com/) install can stand in for a hosted API and the
project needs no cloud LLM key at all.

Two models are needed: one for chat and one for embeddings. The recommended
pair, and the pair this was tested against, is:

```bash
ollama pull gpt-oss:20b         # chat, must support tool calling
ollama pull mxbai-embed-large   # embeddings, must be 1024 dimensions (~670 MB)
```

The chat model **must support tool calling**, because the agents bind tools on
every call and a model without it cannot do any real work. The embedding model
**must emit 1024 dimensions** to match the database column; `mxbai-embed-large`
is recommended for exactly that reason. See [Embeddings](#embeddings) below.

Then point the server at Ollama's OpenAI-compatible endpoint, which is the host
plus `/v1`:

```bash
# backend/.env
OLLAMA_BASE_URL=http://localhost:11434/v1
OLLAMA_EMBEDDING_MODEL=mxbai-embed-large
```

`OLLAMA_BASE_URL` is what enables the provider. If it is the only provider
configured, everything routes to it automatically. To use different local chat
models, name them explicitly:

```bash
OLLAMA_FAST_MODEL_NAME=qwen3:8b
OLLAMA_QUALITY_MODEL_NAME=qwen3:32b
```

Two things worth knowing. Local models are billed at zero cost, so the credit
balance never moves and the billing paths are effectively bypassed. And a small
local model is markedly weaker at multi-step tool use than the hosted models the
prompts were tuned against, so expect the agent to need more turns.

#### Embeddings

Semantic profile search runs on embeddings, which are generated separately from
chat completions. By default they come from Cohere Embed English v3 on AWS
Bedrock, so an install with no AWS credentials cannot produce them.

Ollama can supply them instead, which is what `OLLAMA_EMBEDDING_MODEL` above
selects. The model has to emit **1024 dimensions**, because that is the declared
width of the `content_embedding` columns and a vector of any other size cannot
be stored at all.

| Model | Dimensions | Works |
| --- | --- | --- |
| `mxbai-embed-large` | 1024 | Yes, recommended |
| `bge-m3` | 1024 | Yes |
| `nomic-embed-text` | 768 | No |

`mxbai-embed-large` is the recommendation: it is the common 1024-dimension
choice, about 670 MB, and is what this was verified against. A model of the
wrong width is rejected with an error naming it, rather than failing later at
the database.

This is optional. With no embedding provider configured, semantic search fails
and the profile search tool tells the agent to fall back to reading the profile
directly, so the app still works, just with a less precise route into a large
profile.

### Running the Application

```bash
# Development mode with watch
npm run dev

# Production mode
npm run build && npm run start:prod
```

The server listens on `PORT` (default `3001`) behind the `/api/v1` global prefix,
so it will be reachable at `http://localhost:3001/api/v1`.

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

`http://localhost:3001/api/v1/docs`

## 🏗️ Project Structure

```
.
├── prisma/      # Prisma schema, migrations, and seed scripts
├── scripts/     # Standalone utility scripts for project maintenance
├── src/         # Main application source code
│   ├── agent/       # Curri, the AI agent (agent/curri/)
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