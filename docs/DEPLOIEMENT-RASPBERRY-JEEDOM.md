# 🍓 Déploiement AppDada sur Raspberry Pi coexistant avec Jeedom

AppDada tourne **à côté** de Jeedom, sans rien modifier à Jeedom :
- répertoire dédié : `/opt/appdada`
- port dédié : **3000** (Jeedom reste sur 80)
- service systemd dédié : `appdada.service`
- vhost Apache dédié (optionnel, pour un sous-domaine propre)

## 1️⃣ Prérequis (sur le Pi, en SSH : `ssh pi@192.168.1.97`)

```bash
sudo apt update
# Node.js 22 (ne touche pas à Apache/PHP de Jeedom)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt install -y nodejs
node -v   # v22.x ✅
```

## 2️⃣ Installation dans /opt/appdada (répertoire isolé)

```bash
sudo mkdir -p /opt/appdada
sudo chown pi:pi /opt/appdada
cd /opt/appdada
git clone https://github.com/<ton-compte-github>/agendadada.git .
# ou : copie manuelle du ZIP du repo
# PAS de npm install : backend 100% Node.js natif (zéro dépendance)
ls backend/server.js   # ✅ présent
```

## 3️⃣ Service systemd dédié (démarrage auto, isolé de Jeedom)

```bash
sudo tee /etc/systemd/system/appdada.service > /dev/null <<'EOF'
[Unit]
Description=AppDada - agenda familial (port 3000, isolé de Jeedom)
After=network.target

[Service]
Type=simple
User=pi
WorkingDirectory=/opt/appdada/backend
Environment=PORT=3000
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now appdada
sudo systemctl status appdada   # doit afficher "active (running)"
```

Test local :
```bash
curl -s http://127.0.0.1:3000/ | grep -o "<title>[^<]*"   # App Familiale Partagée
```

## 4️⃣ Vhost Apache DÉDIÉ (ne modifie PAS le vhost Jeedom)

Créer un **nouveau fichier** (laisser `000-default.conf` de Jeedom intact) :

```bash
sudo tee /etc/apache2/sites-available/appdada.conf > /dev/null <<'EOF'
# AppDada - vhost dédié, Jeedom reste sur le vhost par défaut (port 80)
<VirtualHost *:8080>
    ServerName app.local
    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:3000/
    ProxyPassReverse / http://127.0.0.1:3000/
</VirtualHost>
EOF

sudo a2enmod proxy proxy_http
sudo a2ensite appdada
sudo apache2ctl configtest   # Syntax OK
sudo systemctl reload apache2   # reload, PAS restart (Jeedom ne coupe pas)
```

Accès : `http://192.168.1.97:8080/` → AppDada, et `http://192.168.1.97/` → Jeedom inchangé ✅

## 5️⃣ Exposition externe (optionnel, avec domaine)

- DNS OVH : `app.bonnier.fr` → IP publique de la box
- Box : redirection **443 → 192.168.1.97:8080** (ou 443 si vhost SSL dédié)
- SSL : `sudo certbot --apache -d app.bonnier.fr` (certbot écrira son propre vhost, Jeedom intact)
- Lien iCal Outlook : `https://app.bonnier.fr/ics/<token>.ics`

## 6️⃣ Sauvegarde & pare-feu

```bash
# Backup quotidien de la BDD JSON (écriture atomique, pas de corruption)
sudo tee /etc/cron.d/appdada-backup > /dev/null <<'EOF'
0 3 * * * pi cp /opt/appdada/backend/data.json /opt/appdada/backup/data-$(date +\%F).json
EOF
sudo mkdir -p /opt/appdada/backup

# Pare-feu : 22, 80 (Jeedom), 8080 (appdada), 443
sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 8080/tcp && sudo ufw allow 443/tcp && sudo ufw enable
```

## 7️⃣ Mises à jour

```bash
sudo systemctl stop appdada
cd /opt/appdada && git pull origin main
sudo systemctl start appdada
```

## Récap isolation

| Élément | Jeedom | AppDada |
|---|---|---|
| Répertoire | (existant) | `/opt/appdada` |
| Port | 80 | 3000 (interne) / 8080 (Apache) |
| Service | jeedom | `appdada.service` |
| Vhost Apache | `000-default.conf` (inchangé) | `appdada.conf` (nouveau) |
| Données | BDD Jeedom | `/opt/appdada/backend/data.json` |
