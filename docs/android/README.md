# 📱 Build de l'APK Android AppDada

L'app pointe vers **https://appdada.bonnier.fr:7443** (voir `capacitor.config.json`).

## Prérequis

- **Android Studio** (avec SDK 34) + **JDK 17**
- Node.js 22

## Build

```bash
cd android
npm init -y
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap add android          # crée le projet android/
npx cap sync android         # copie le frontend + config
npx cap open android         # ouvre Android Studio
```

Dans Android Studio : **Build → Generate Signed Bundle / APK → APK** → crée une clé de signature (keystore) → Build.
L'APK est dans `android/app/build/outputs/apk/release/`.

## Test rapide sans build : PWA

Sur Android Chrome : ouvre `https://appdada.bonnier.fr:7443/` → menu ⋮ → **« Ajouter à l'écran d'accueil »** → l'app s'installe comme une vraie appli (icône, plein écran). Teste d'abord comme ça, puis fais l'APK si besoin.

## Note certificat

Le certificat Let's Encrypt (acme.sh) couvre `appdada.bonnier.fr` sur n'importe quel port → l'APK en `https://...:7443` fonctionnera avec le cadenas vert 🔒 (Android accepte les ports personnalisés).
