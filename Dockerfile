# Build stage
FROM node:24-alpine AS builder

# Update base packages for security
RUN apk update && apk upgrade --no-cache

WORKDIR /app

# Copy package files
COPY package*.json ./
COPY prisma ./prisma/
COPY prisma.config.ts ./

# Install dependencies
RUN npm install --frozen-lockfile

# Generate Prisma Client (reads prisma.config.ts; needs no DATABASE_URL)
RUN npx prisma generate

# Copy only necessary source and config files to improve layer caching
COPY src ./src
COPY scripts ./scripts
COPY nest-cli.json ./
COPY tsconfig.json ./
COPY tsconfig.build.json ./

# Debug: Check what files we have before build
RUN ls -la

# Build the application
RUN npm run build

# Verify build output exists
RUN ls -la dist/
RUN find dist/ -name "*.js" | head -20

# Prune dev dependencies
RUN npm prune --production

# Production stage - Using full Debian image for complete Chromium support
FROM node:24-bookworm AS production

WORKDIR /app

# Install Google Chrome and dependencies
RUN apt-get update && apt-get install -y \
    # Download and install Chrome
    wget \
    gnupg \
    && wget -q -O - https://dl-ssl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /usr/share/keyrings/googlechrome-linux-keyring.gpg \
    && sh -c 'echo "deb [arch=amd64 signed-by=/usr/share/keyrings/googlechrome-linux-keyring.gpg] http://dl.google.com/linux/chrome/deb/ stable main" >> /etc/apt/sources.list.d/google.list' \
    && apt-get update \
    && apt-get install -y google-chrome-stable \
    # Chrome dependencies (most are already included with Chrome)
    fonts-liberation \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libatspi2.0-0 \
    libcairo2 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libgbm1 \
    libglib2.0-0 \
    libgtk-3-0 \
    libnspr4 \
    libnss3 \
    libpango-1.0-0 \
    libx11-6 \
    libxcb1 \
    libxcomposite1 \
    libxdamage1 \
    libxext6 \
    libxfixes3 \
    libxkbcommon0 \
    libxrandr2 \
    libxshmfence1 \
    # Fonts
    fonts-noto-color-emoji \
    fonts-noto-cjk \
    # Sharp dependencies
    libvips-dev \
    # Prisma dependencies
    openssl \
    # Utilities
    ca-certificates \
    dumb-init \
    && rm -rf /var/lib/apt/lists/*

# Set Puppeteer to skip downloading Chromium and use installed Chrome
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome-stable

# Test that Chrome can launch (this will fail the build if Chrome is broken)
RUN google-chrome-stable --version && \
    echo "Chrome installed successfully: $(google-chrome-stable --version)"

# Copy production dependencies from builder (already pruned)
COPY --from=builder /app/node_modules ./node_modules

# Copy package files (needed for runtime)
COPY package*.json ./

# Copy built application from builder
COPY --from=builder /app/dist ./dist

# Copy prisma schema and config (needed for migrations if run from container;
# schema.prisma has no datasource url, prisma.config.ts supplies it)
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts

# Copy scripts for administrative tasks
COPY --from=builder /app/scripts ./scripts

# Create non-root user (Debian syntax)
RUN groupadd --gid 1001 nodejs && \
    useradd --uid 1001 --gid nodejs --shell /bin/bash --create-home nestjs

# DEBUG: Verify dist contents in production image
RUN echo "=== DEBUG dist/ ===" && ls -la dist/ && \
    echo "=== DEBUG dist/src/ ===" && ls -la dist/src/ 2>/dev/null || echo "(dist/src/ not found)" && \
    echo "=== DEBUG find main.js ===" && find dist/ -name "main.js" -type f 2>/dev/null || echo "(no main.js found)"

# Create directories that need write access
RUN mkdir -p /app/logs /app/uploads /tmp/chrome-user-data /tmp/chrome-cache && \
    chown -R nestjs:nodejs /app && \
    chmod -R 777 /tmp/chrome-user-data /tmp/chrome-cache

USER nestjs

# Expose port (Cloud Run will set PORT env var dynamically)
EXPOSE 8080

# Health check with error handling
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s \
  CMD node -e "require('http').get('http://localhost:' + process.env.PORT + '/api/v1/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)}).on('error', () => process.exit(1))"

# Start the application. dumb-init is PID 1 and reaps what Chrome leaves behind:
# Node does not, so every Chrome that closed left zombie processes.
CMD ["dumb-init", "sh", "-c", "echo '=== SECRET DEBUG ===' && ls -la /secrets/ && cat /secrets/app-env > /app/.env && echo '=== .env written ===' && wc -c /app/.env && exec node dist/src/main.js"]
