#!/usr/bin/env bash
# ==============================================================================
# Ira — 24/7 Zero-Downtime Setup Script for Ubuntu VPS
# Usage: bash scripts/setup-vps.sh
# ==============================================================================
set -euo pipefail

echo "Setting up Ira 24/7 WhatsApp Worker on Ubuntu..."

if ! command -v node >/dev/null 2>&1; then
  echo "Installing Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs git
fi

corepack enable

if ! command -v pm2 >/dev/null 2>&1; then
  echo "Installing PM2 process manager..."
  sudo npm install -g pm2
fi

echo "Installing project dependencies with pnpm..."
pnpm install --frozen-lockfile

if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "Created .env from .env.example — fill your API keys and Redis credentials in .env."
fi

echo "Starting Ira Worker under PM2 (single instance)..."
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup || true

echo "Ira Worker is now running 24/7 (pm2 logs ira-whatsapp-worker)."
