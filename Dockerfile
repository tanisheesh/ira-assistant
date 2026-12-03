# Lightweight Node.js 22 Alpine image for 24/7 Ira WhatsApp Worker
FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache git && corepack enable

# pnpm-workspace.yaml carries the security overrides + allowBuilds the frozen lockfile was resolved with.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile

COPY tsconfig.json ./
COPY src ./src

# Make writable for non-root UID 1000 containers
RUN mkdir -p /app/.data && chmod -R 777 /app/.data

ENV PORT=4000
ENV NODE_ENV=production
EXPOSE 4000

CMD ["node", "--import", "tsx", "src/worker/index.ts"]
