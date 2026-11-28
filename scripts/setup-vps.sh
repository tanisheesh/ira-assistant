#!/usr/bin/env bash
# ==============================================================================
# Ira — 24/7 Zero-Downtime Setup Script for Oracle Cloud Always Free Ubuntu VM
# Usage: bash scripts/setup-vps.sh
# ==============================================================================
set -e

echo "🚀 Setting up Ira 24/7 WhatsApp Worker on Ubuntu..."

# 1. Install Node.js 22 LTS if missing
if ! command -v node >/dev/null 2>&1; then
  echo "📦 Installing Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs git
fi

# 2. Install PM2 globally for 24/7 process supervision
if ! command -v pm2 >/dev/null 2>&1; then
  echo "📦 Installing PM2 process manager..."
  sudo npm install -g pm2
fi

# 3. Install project dependencies
echo "📦 Installing project dependencies..."
npm install --no-audit --no-fund

# 4. Ensure .env exists
if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "⚠️ Created .env from .env.example — please add your GROQ_API_KEY & UPSTASH_REDIS credentials in .env!"
fi

# 5. Start Ira Worker under PM2 (Single Instance) & enable startup on reboot
echo "⚡ Starting Ira Worker with PM2..."
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup || true

echo ""
echo "✅ Ira Worker is now running 24/7!"
echo "👉 View live logs & QR code: pm2 logs ira-whatsapp-worker"
echo "👉 Check health:             curl http://localhost:4000/health"
