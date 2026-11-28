# Lightweight Node.js 22 Alpine image for 24/7 Ira WhatsApp Worker
# Optimized for HuggingFace Spaces (Docker UID 1000, port 7860), VPS, or Cloud Run
FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache git

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY tsconfig.json ./
COPY src ./src

# Make writable for non-root UID 1000 used by HuggingFace Spaces
RUN mkdir -p /app/.data && chmod -R 777 /app/.data

ENV PORT=7860
ENV NODE_ENV=production
EXPOSE 7860

CMD ["npm", "run", "worker"]
