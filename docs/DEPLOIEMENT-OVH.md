# 🚀 Déploiement d'AgendaDada sur OVH (bonnier.fr)

## ✅ Option recommandée : ton hébergement web mutualisé existant (0 €)

Ton offre **Perso** sur `bonnier.fr` (cluster114) exécute nativement Node.js grâce au fichier `.ovhconfig` à la racine du site. Le serveur OVH lance et surveille le processus automatiquement.

👉 **Guide pas à pas : [deploy/DEPLOIEMENT-MUTUALISE-OVH.md](../deploy/DEPLOIEMENT-MUTUALISE-OVH.md)**

Résumé : sous-domaine `agenda.bonnier.fr` → SSL Let's Encrypt (onglet SSL) → upload du repo (FTP ou SSH) → `npm install` → redémarrer le module Node (onglet Modules). L'appli est alors sur `https://agenda.bonnier.fr`.

---

## Option alternative : VPS OVH (~3,59 €/mois)

Si tu préfères isoler l'appli de ton site principal, un VPS + Nginx + PM2 + Certbot fonctionne aussi :

---

## 1️⃣ Commander le VPS

- [OVHcloud — VPS Starter](https://www.ovhcloud.com/fr/vps/) (~3,59 €/mois)
- Choisir **Ubuntu 24.04 LTS**
- Noter l'IP du VPS (ex: `51.xx.xx.xx`)

## 2️⃣ Configurer le DNS chez OVH (domaine bonnier.fr)

Dans l'espace client OVH > `bonnier.fr` > **Zone DNS** > ajouter :

| Type | Champ | Cible |
|---|---|---|
| A | `agenda` | `51.xx.xx.xx` (IP du VPS) |

Attendre la propagation (~5 min à 24h, souvent quelques minutes).

## 3️⃣ Se connecter au VPS et tout installer

```bash
ssh root@51.xx.xx.xx

# Node.js 22 + Nginx + Certbot + PM2 + Git
apt update && apt install -y nodejs npm nginx certbot python3-certbot-nginx git
npm install -g pm2
node -v   # vérifier v22+
```

> Si `node -v` < 22, installer NodeSource :
> `curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt install -y nodejs`

## 4️⃣ Déployer l'application

```bash
# Cloner le repo GitHub
git clone https://github.com/LudovicBonnier/agendadada.git /var/www/agendadada
cd /var/www/agendadada/backend
npm install --production

# Démarrer avec PM2
pm2 start ecosystem.config.js
pm2 save
pm2 startup systemd   # relance auto au redémarrage du VPS
```

## 5️⃣ Configurer Nginx (reverse proxy)

```bash
cp /var/www/agendadada/deploy/nginx-agenda.conf /etc/nginx/sites-available/agenda.bonnier.fr
ln -s /etc/nginx/sites-available/agenda.bonnier.fr /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

## 6️⃣ Certificat HTTPS (Let's Encrypt) — obligatoire pour Outlook

```bash
certbot --nginx -d agenda.bonnier.fr
# Suivre les instructions (email, accepter les CGU)
# Le renouvellement est automatique.
```

## 7️⃣ Vérifier

- `https://agenda.bonnier.fr` → la page de connexion s'affiche
- Se connecter avec `ludovic@famille.local / admin123`
- Cliquer sur **« Copier le lien iCal »** → l'URL est maintenant `https://agenda.bonnier.fr/ics/....ics`
- L'ajouter dans Outlook : *Ajouter un calendrier > S'abonner à partir du web*

## 8️⃣ Mises à jour (déploiement continu simplifié)

```bash
ssh root@51.xx.xx.xx
/var/www/agendadada/deploy/deploy.sh
# ou manuellement :
cd /var/www/agendadada && git pull origin main && cd backend && npm install --production && pm2 restart agendadada
```

---

## 🔐 Sécurité rapide (5 min)

```bash
# Pare-feu : autoriser seulement SSH, HTTP, HTTPS
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw enable

# Changer les mots de passe par défaut dans l'admin de l'appli (admin Ludovic)
# ou éditer backend/data.json sur le serveur
```

## 💰 Coût total

| Ressource | Prix |
|---|---|
| VPS OVH Starter | ~3,59 €/mois |
| Domaine bonnier.fr | déjà acquis |
| Certificat HTTPS Let's Encrypt | gratuit |
| **Total** | **~3,59 €/mois** |
