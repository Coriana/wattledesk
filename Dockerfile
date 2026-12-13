# Build stage for frontend
FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install all dependencies (including dev for build)
RUN npm ci

# Copy source files
COPY . .

# Build frontend with API URL pointing to same origin (relative path)
ENV VITE_API_URL=/api
RUN npm run build
RUN ./node_modules/.bin/tsc -p tsconfig.server.json --outDir build-server

# Production stage
FROM node:20-alpine AS runtime-deps

WORKDIR /app

# Copy package files
COPY package*.json ./

# Keep runtime dependencies pinned to the same lockfile as the builder.
RUN npm ci --omit=dev --no-audit --no-fund

FROM runtime-deps

# Copy built frontend from builder stage
COPY --from=builder /app/dist ./dist

# Keep compiled server files out of the public web root.
COPY --from=builder /app/build-server ./server
COPY server/db/*.sql ./server/db/

# Create data directory (will be overwritten by volume mount)
RUN mkdir -p /app/data /app/server/uploads

# Expose port
EXPOSE 3001

# Environment variables with defaults
ENV NODE_ENV=production
ENV API_PORT=3001
ENV DATABASE_PATH=/app/data/app.db
# JWT_SECRET is REQUIRED at runtime - the operator must supply a strong,
# unique value (e.g. `docker run -e JWT_SECRET=...`). There is no baked-in
# default: the server refuses to start in production without one (see
# server/index.ts). Do not set a placeholder value here.
# CORS_ORIGIN must be supplied by the operator (comma-separated list of
# trusted origins). It intentionally has no default here - defaulting to
# "*" would allow requests from any origin.

HEALTHCHECK --interval=20s --timeout=4s --start-period=5s --retries=3 \
 CMD wget -q --spider "http://127.0.0.1:${API_PORT}/api/health" || exit 1

CMD ["node", "server/index.js"]
