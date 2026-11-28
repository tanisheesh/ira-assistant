# Lightweight Node.js 22 Alpine image for 24/7 Ira WhatsApp Worker
# Works on HuggingFace Spaces (Docker - 7860), Oracle VPS, Render, Koyeb, Railway
FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache git

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY . .

# Default port (7860 for HuggingFace Spaces, or overridden via PORT env)
ENV PORT=7860
ENV NODE_ENV=production
EXPOSE 7860

CMD ["npm", "run", "worker"]
