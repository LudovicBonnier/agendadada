#!/bin/bash
# ============================================================
# Déploiement automatique d'AgendaDada sur un VPS OVH
# Usage : ./deploy.sh   (à exécuter sur le serveur, en root)
# ============================================================
set -e

REPO="https://github.com/LudovicBonnier/agendadada.git"
APP_DIR="/var/www/agendadada"
LOG_DIR="/var/log/agendadada"

echo "📦 Mise à jour du code depuis GitHub..."
if [ -d "$APP_DIR/.git" ]; then
    cd "$APP_DIR"
    git fetch origin
    git reset --hard origin/main
else
    git clone "$REPO" "$APP_DIR"
    cd "$APP_DIR"
fi

echo "📥 Installation des dépendances..."
cd "$APP_DIR/backend"
npm install --production

echo "🚀 (Re)démarrage avec PM2..."
mkdir -p "$LOG_DIR"
if pm2 describe agendadada >/dev/null 2>&1; then
    pm2 restart agendadada
else
    pm2 start ecosystem.config.js
fi
pm2 save

echo "✅ AgendaDada déployé sur https://agenda.bonnier.fr"
