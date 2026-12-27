# 🚀 Déploiement sur ton hébergement web OVH mutualisé (bonnier.fr)

✅ **Bonne nouvelle** : ton offre **Perso** (déjà payée) suffit. Les hébergements web OVH exécutent nativement les applis **Node.js** — pas besoin de VPS.

> ⚠️ **IMPORTANT — tu as déjà WordPress sur www.bonnier.fr** : on déploie l'app dans un **sous-dossier isolé** `/app/` avec son propre sous-domaine `app.bonnier.fr`. **Ne rien uploader à la racine du FTP** (là où est WordPress) : le `.ovhconfig` Node.js ne doit exister que dans `/app/`, sinon tu risques de basculer tout le site en Node et de casser WordPress.

---

## 1️⃣ Créer le sous-domaine `app.bonnier.fr` avec un dossier dédié

Dans le manager OVH : **Web Cloud > Hébergements web > bonnier.fr**
- Onglet **« Mes sites »** (multisite) > **Ajouter un domaine ou sous-domaine**
- Domaine : `app.bonnier.fr`
- **Racine du site** : choisir **« Créer un nouveau dossier »** et le nommer `app`
  (⚠️ ne PAS pointer vers la racine `/` où est WordPress)
- Valider. Le DNS se crée automatiquement.

## 2️⃣ Activer le certificat SSL (HTTPS) — obligatoire pour Outlook

- Onglet **« SSL »** > **Commander un certificat SSL gratuit (Let's Encrypt)** pour `app.bonnier.fr`
- Puis dans **« Mes sites »**, cocher **SSL** sur la ligne `app.bonnier.fr`

## 3️⃣ Uploader le code DANS LE DOSSIER /app/ (méthode FTP — sans SSH)

✅ **Aucune installation nécessaire** : backend 100% Node.js natif (zéro dépendance npm).

**Méthode recommandée sans SSH — FTP manuel avec FileZilla (gratuit)** :

1. Télécharger le repo : GitHub → ` <ton-compte-github>/appdada` → **Code (vert) → Download ZIP** → dézipper
2. FileZilla → connecte-toi au FTP de l'hébergement (identifiants dans l'onglet **FTP-SSH**, partie FTP — l'offre Perso a FTP même sans SSH)
   - Hôte : `ftp.cluster114.hosting.ovh.net` (ou l'hôte indiqué), utilisateur = login FTP, port 21
3. Côté distant, aller dans **`app/`** (le dossier racine du site app)
4. Uploader tout le contenu du ZIP dans `app/` :

```
app/
├── .ovhconfig          ← Node.js 22, démarrage backend/server.js
├── backend/            ← server.js, db.js, package.json  (PAS de npm install !)
├── frontend/           ← index.html, style.css, app.js, manifest.json
├── android/  deploy/  docs/  README.md  .gitignore
```

**Alternative si tu rends le repo GitHub public** : dans « Mes sites » > app > **Git**, mets `https://github.com/<ton-compte-github>/appdada.git` + branche `main` → OVH clone tout seul. ⚠️ Le repo public expose le code source (pas les données — `data.json` est exclu du repo).

## 4️⃣ Vérifier le moteur Node sur le sous-domaine

- Onglet **« Modules »** (ou Multisite > config du sous-domaine) : vérifier que `app.bonnier.fr` utilise bien le moteur **Node.js 22**
- Le `.ovhconfig` dans `/app/` s'applique uniquement à ce dossier ; WordPress à la racine reste en PHP ✅
- Cliquer sur **redémarrer** le module si besoin

## 5️⃣ Vérifier

- `https://www.bonnier.fr` → WordPress fonctionne toujours ✅
- `https://app.bonnier.fr` → page de connexion de l'app ✅
- Login : `admin@famille.local` (lien magique reçu par email)
- **« Copier le lien iCal »** → `https://app.bonnier.fr/ics/<token>.ics` → à coller dans Outlook

## 6️⃣ Mises à jour

Re-uploader les fichiers modifiés par FTP dans `/app/` (ou re-dézipper), puis **redémarrer le module Node** (onglet Modules). Si le repo GitHub est public et le déploiement Git configuré, chaque `git push` redéploie automatiquement.

## 7️⃣ Premier lancement — première connexion ⚠️

L'application se connecte par **lien magique envoyé par email** (rien à mémoriser) :

1. Renseigne la configuration SMTP dans **⚙️ Administration** → onglet **Réglages** (serveur, port, identifiant, adresse expéditrice)
2. Connecte-toi avec `admin@famille.local` : demande un lien magique, puis clique sur le lien reçu par email
3. Depuis **⚙️ Administration** → onglet **Membres**, envoie un lien magique à chaque membre pour qu'il puisse se connecter

---

## ⚠️ Points d'attention

| Point | Détail |
|---|---|
| **WordPress protégé** | `.ovhconfig` Node uniquement dans `/app/` ; la racine reste en PHP ✅ |
| **Sous-domaine** | `app.bonnier.fr` → dossier `app` (jamais la racine `/`) ✅ |
| **Port** | Imposé par OVH via `process.env.PORT` — le code le lit ✅ |
| **Stockage** | `backend/app.db` (SQLite) ou `data.json` créé dans `/app/backend/`, persistant ✅ |
| **HTTPS** | Let's Encrypt gratuit sur le sous-domaine, à activer dans l'onglet SSL ✅ |
| **Coût** | **0 €** — hébergement Perso existant |

