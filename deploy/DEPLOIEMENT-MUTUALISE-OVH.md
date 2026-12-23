# 🚀 Déploiement sur ton hébergement web OVH mutualisé (bonnier.fr)

✅ **Bonne nouvelle** : ton offre **Perso** (déjà payée) suffit. Les hébergements web OVH exécutent nativement les applis **Node.js** — pas besoin de VPS.

> ⚠️ **IMPORTANT — tu as déjà WordPress sur www.bonnier.fr** : on déploie l'agenda dans un **sous-dossier isolé** `/agenda/` avec son propre sous-domaine `agenda.bonnier.fr`. **Ne rien uploader à la racine du FTP** (là où est WordPress) : le `.ovhconfig` Node.js ne doit exister que dans `/agenda/`, sinon tu risques de basculer tout le site en Node et de casser WordPress.

---

## 1️⃣ Créer le sous-domaine `agenda.bonnier.fr` avec un dossier dédié

Dans le manager OVH : **Web Cloud > Hébergements web > bonnier.fr**
- Onglet **« Mes sites »** (multisite) > **Ajouter un domaine ou sous-domaine**
- Domaine : `agenda.bonnier.fr`
- **Racine du site** : choisir **« Créer un nouveau dossier »** et le nommer `agenda`
  (⚠️ ne PAS pointer vers la racine `/` où est WordPress)
- Valider. Le DNS se crée automatiquement.

## 2️⃣ Activer le certificat SSL (HTTPS) — obligatoire pour Outlook

- Onglet **« SSL »** > **Commander un certificat SSL gratuit (Let's Encrypt)** pour `agenda.bonnier.fr`
- Puis dans **« Mes sites »**, cocher **SSL** sur la ligne `agenda.bonnier.fr`

## 3️⃣ Uploader le code DANS LE DOSSIER /agenda/ uniquement

✅ **Aucune installation nécessaire** : le backend est 100% Node.js natif (zéro dépendance npm), donc le déploiement Git OVH suffit.

**Méthode recommandée — déploiement Git automatique (onglet « Mes sites » > agenda > Git)** :
- Dépôt : `https://github.com/LudovicBonnier/agendadada.git`
- Branche : `main`
- Appliquer → OVH clone le repo dans `/agenda/`
- Pour les mises à jour auto : copier le **webhook** affiché et l'ajouter dans GitHub (repo agendadada > Settings > Webhooks)

**Méthode FTP manuelle** : uploader le contenu du repo dans `agenda/` :

```
agenda/
├── .ovhconfig          ← Node.js 22, démarrage backend/server.js (uniquement ici !)
├── backend/            ← server.js, db.js, package.json  (PAS de npm install nécessaire)
├── frontend/           ← index.html, style.css, app.js, manifest.json
├── android/  deploy/  docs/  README.md  .gitignore
```

> 💾 Les données sont stockées dans `agenda/backend/data.json` (créé automatiquement, écriture atomique).

## 4️⃣ Vérifier le moteur Node sur le sous-domaine

- Onglet **« Modules »** (ou Multisite > config du sous-domaine) : vérifier que `agenda.bonnier.fr` utilise bien le moteur **Node.js 22**
- Le `.ovhconfig` dans `/agenda/` s'applique uniquement à ce dossier ; WordPress à la racine reste en PHP ✅
- Cliquer sur **redémarrer** le module si besoin

## 5️⃣ Vérifier

- `https://www.bonnier.fr` → WordPress fonctionne toujours ✅
- `https://agenda.bonnier.fr` → page de connexion de l'agenda ✅
- Login : `ludovic@famille.local` / `admin123`
- **« Copier le lien iCal »** → `https://agenda.bonnier.fr/ics/<token>.ics` → à coller dans Outlook

## 6️⃣ Mises à jour

Si déploiement Git configuré : `git push` sur GitHub → OVH redéploie automatiquement (webhook).
Sinon : re-uploader les fichiers modifiés par FTP dans `/agenda/` puis redémarrer le module Node (onglet Modules).

---

## ⚠️ Points d'attention

| Point | Détail |
|---|---|
| **WordPress protégé** | `.ovhconfig` Node uniquement dans `/agenda/` ; la racine reste en PHP ✅ |
| **Sous-domaine** | `agenda.bonnier.fr` → dossier `agenda` (jamais la racine `/`) ✅ |
| **Port** | Imposé par OVH via `process.env.PORT` — le code le lit ✅ |
| **Stockage** | `backend/agenda.db` (SQLite) ou `data.json` créé dans `/agenda/backend/`, persistant ✅ |
| **HTTPS** | Let's Encrypt gratuit sur le sous-domaine, à activer dans l'onglet SSL ✅ |
| **Coût** | **0 €** — hébergement Perso existant |

