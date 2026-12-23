# 📅 Agenda Familial Partagé - Documentation

Application web responsive + APK Android + intégration Outlook/Google Calendar pour la famille Bonnier.

## 🎯 Fonctionnalités

| Fonction | Description |
|---|---|
| 🗓️ Calendrier mensuel | Vue type Google Calendar avec événements colorés |
| 👥 3 profils | **Admin** (tous droits), **Parent** (crée/modifie ses événements), **Enfant** (événements perso uniquement) |
| 🎨 Couleur par membre | Chaque membre a sa couleur, visible dans le calendrier |
| 📱 Web responsive | Fonctionne sur PC, tablette, mobile (sidebar repliable) |
| 🤖 APK Android | Build via Capacitor (voir `android/README.md`) |
| 🔗 Lien iCal | URL `.ics` personnelle à ajouter dans Outlook ou Google Calendar |

## 👤 Comptes par défaut

| Rôle | Email | Mot de passe | Couleur |
|---|---|---|---|
| Admin | `ludovic@famille.local` | `admin123` | 🟠 Orange |
| Parent | `yula@famille.local` | `parent123` | 🔴 Rouge |
| Parent | `audrey@famille.local` | `parent123` | 🟢 Vert |
| Enfant | `enfant@famille.local` | `enfant123` | 🔵 Bleu |

## 🚀 Démarrage rapide

```bash
cd backend
npm install
npm start
# → http://localhost:3000
```

Ouvrir `http://localhost:3000` dans le navigateur.

## 🔗 Intégration Outlook / Google Calendar

1. Se connecter à l'agenda web
2. Cliquer sur **« Copier le lien iCal »** dans la barre latérale → le lien avec l'**IP locale** du PC est copié (ex: `http://172.22.x.x:3000/ics/....ics`)
3. Dans **Outlook** : clic droit sur *Mes calendriers* > **Ajouter un calendrier** > **S'abonner à partir du web** → coller l'URL → Enregistrer
4. Dans **Google Calendar** : *Autres calendriers* > **+** > **À partir de l'URL** → coller l'URL

> ⚠️ **Important** : utiliser l'URL avec l'IP réseau (`http://172.22.x.x:3000/...`), pas `localhost` — Outlook/Exchange ne peut pas accéder au `localhost` de votre PC.
>
> 🔄 Dans Outlook, forcer la synchro avec **Envoyer/Recevoir tout** (ou attendre ~1h). Les événements apparaissent en lecture seule.

## 📂 Structure du projet

```
agenda-familial/
├── backend/
│   ├── server.js       # API Express (auth, événements, admin, iCal)
│   ├── db.js           # Base SQLite + données de démo
│   └── package.json
├── frontend/
│   ├── index.html      # Interface web responsive
│   ├── style.css       # Styles (dark theme, mobile-first)
│   ├── app.js          # Logique client (calendrier, modales, API)
│   └── manifest.json   # PWA
├── android/
│   ├── capacitor.config.json
│   └── README.md       # Guide de build APK
└── docs/
    └── README.md       # Ce fichier
```

## 🔐 Règles des rôles

| Action | Admin | Parent | Enfant |
|---|---|---|---|
| Voir tous les événements | ✅ | ✅ | ✅ (ses événements) |
| Créer un événement pour tous | ✅ | ✅ | ❌ (soi uniquement) |
| Modifier/supprimer n'importe quel événement | ✅ | ❌ | ❌ |
| Modifier/supprimer ses propres événements | ✅ | ✅ | ✅ |
| Gérer les membres (ajouter, changer nom/email/rôle/couleur, supprimer) | ✅ | ❌ | ❌ |
| Voir le lien iCal personnel | ✅ | ✅ | ✅ |


## 🚀 Déploiement sur OVH (bonnier.fr)

✅ **0 €** avec ton hébergement mutualisé Perso existant (Node.js via `.ovhconfig`) : voir [deploy/DEPLOIEMENT-MUTUALISE-OVH.md](deploy/DEPLOIEMENT-MUTUALISE-OVH.md). Alternative VPS : [docs/DEPLOIEMENT-OVH.md](docs/DEPLOIEMENT-OVH.md).
