# 🚀 Déploiement sur ton hébergement web OVH mutualisé (bonnier.fr)

✅ **Bonne nouvelle** : ton offre **Perso** (déjà payée) suffit. Les hébergements web OVH exécutent nativement les applis **Node.js** — pas besoin de VPS.

---

## 1️⃣ Créer le sous-domaine `agenda.bonnier.fr`

Dans le manager OVH : **Web Cloud > Hébergements web > bonnier.fr**
- Onglet **« Mes sites »** (multisite) > **Ajouter un domaine ou sous-domaine**
- Choisir `agenda.bonnier.fr`, racine : `/` (la racine FTP) ou un sous-dossier dédié
- Valider. Le DNS se crée automatiquement.

## 2️⃣ Activer le certificat SSL (HTTPS) — obligatoire pour Outlook

- Onglet **« SSL »** > **Commander un certificat SSL gratuit (Let's Encrypt)** pour `agenda.bonnier.fr`
- Puis dans **« Mes sites »**, cocher **SSL** sur la ligne `agenda.bonnier.fr`

## 3️⃣ Uploader le code

Le plus simple : **FTP** (ou SSH si activé, onglet FTP-SSH).

Depuis ton PC, avec un client FTP (FileZilla) ou en ligne de commande :

```bash
# Se connecter au FTP OVH (cluster114, filer 596 d'après ton manager)
# Identifiants : ceux de l'hébergement web bonnier.fr

# Uploader tout le contenu du repo agendadada à la racine du site :
#   .ovhconfig          ← obligatoire, à la racine
#   backend/            ← server.js, db.js, package.json, ...
#   frontend/           ← index.html, style.css, app.js
#   android/  deploy/  docs/  README.md  .gitignore
```

Ou en SSH (si activé sur l'hébergement) :
```bash
ssh ftp-user@cluster114.hosting.ovh.net
cd www/   # ou le dossier racine du site agenda.bonnier.fr
git clone https://github.com/LudovicBonnier/agendadada.git .
cd backend && npm install --production
```

> ⚠️ Ne pas uploader `node_modules/` (trop lourd) — faire `npm install` sur le serveur en SSH, ou uploader le dossier tel quel depuis ton PC (il est déjà installé localement).

## 4️⃣ Installer les dépendances (si upload FTP sans SSH)

Si tu n'as pas SSH : uploader le dossier `backend/node_modules` depuis ton PC (déjà installé localement avec `npm install`).

Si tu as SSH :
```bash
cd /var/www/.../backend  # chemin du site sur le serveur
npm install --production
```

## 5️⃣ Redémarrer l'application

Dans le manager OVH > bonnier.fr > onglet **« Modules »** (ou **« Opérations »**) :
- Vérifier que le moteur **Node.js 22** est sélectionné
- Cliquer sur **« Redémarrer le module »** / l'application démarre automatiquement grâce au `.ovhconfig`

Ou en SSH : toucher le fichier startup, ou via le manager.

## 6️⃣ Vérifier

- `https://agenda.bonnier.fr` → page de connexion de l'agenda
- Se connecter : `ludovic@famille.local` / `admin123`
- Cliquer sur **« Copier le lien iCal »** → l'URL est maintenant :
  `https://agenda.bonnier.fr/ics/<token>.ics`
- L'ajouter dans Outlook : *Ajouter un calendrier > S'abonner à partir du web*

## 7️⃣ Mises à jour

Re-uploader les fichiers modifiés (FTP) ou en SSH :
```bash
cd <dossier du site> && git pull origin main
# puis redémarrer le module Node dans le manager OVH (onglet Modules)
```

---

## ⚠️ Points d'attention sur mutualisé OVH

| Point | Détail |
|---|---|
| **Port** | Imposé par OVH via `process.env.PORT` — le code le lit déjà ✅ |
| **Écoute** | `0.0.0.0` ✅ (déjà dans le code) |
| **Stockage** | `backend/data.json` créé automatiquement, persistant sur le FTP ✅ |
| **Redémarrage auto** | OVH relance le process Node s'il plante ✅ |
| **HTTPS** | Let's Encrypt gratuit, à activer dans l'onglet SSL ✅ |
| **Mémoire** | Limite ~128-512 Mo selon l'offre — suffisant pour un agenda familial ✅ |

## 💰 Coût

**0 €** — tout tourne sur ton hébergement Perso existant (bonnier.fr, cluster114).
