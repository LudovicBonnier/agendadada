# 📱 Application Android - Guide de build APK

L'application Android est basée sur **Capacitor** (recommandé) qui encapsule la version web responsive dans une WebView native.

## Prérequis

1. **Node.js** installé
2. **Android Studio** installé avec le SDK Android
3. **Java JDK 17**

## Étapes de build

```bash
# 1. Installer les dépendances du backend
cd backend
npm install

# 2. Installer Capacitor dans le dossier android
cd ../android
npm init -y
npm install @capacitor/core @capacitor/cli @capacitor/android

# 3. Initialiser le projet Android
npx cap add android

# 4. Copier le frontend dans le projet Android
npx cap copy android

# 5. Ouvrir dans Android Studio
npx cap open android

# 6. Dans Android Studio : Build > Generate Signed Bundle / APK
#    Choisir "APK", créer une clé de signature, puis Build
```

## Configuration importante

Dans `capacitor.config.json`, modifier l'URL du serveur :

- **Mode développement local** : `http://192.168.1.x:3000` (IP locale du PC qui héberge le backend)
- **Mode production** : `https://agenda.votredomaine.fr` (si hébergé en ligne)

> ⚠️ Pour que l'APK fonctionne, le téléphone et le serveur doivent être sur le même réseau WiFi, ou le backend doit être hébergé en ligne (HTTPS obligatoire en production).

## Alternative : PWA installable

Sans APK, l'agenda est déjà installable comme application :
- Sur Android Chrome : menu ⋮ > « Ajouter à l'écran d'accueil »
- L'agenda apparaîtra alors comme une vraie appli avec icône
