# Notes

A client-side React application powered by Vite. It does not use server-side rendering.

## Getting started

Install dependencies and start the development server:

```sh
npm install
npm run dev
```

Create and locally preview a production build:

```sh
npm run build
npm run preview
```

## Deploying to GitHub Pages

The app is deployed automatically to [https://n-rosic.github.io/notes/](https://n-rosic.github.io/notes/) whenever changes are pushed to `main`. GitHub Actions builds the app and publishes the `dist` directory.

To enable deployment, open the repository's **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**. The workflow is defined in `.github/workflows/deploy.yml`.

## Syncing across devices (Firebase)

Notes sync between browsers through Firebase (Google sign-in + Firestore). Without a Firebase config, the app works as before and stores notes only in the current browser.

One-time setup:

1. Create a project at [console.firebase.google.com](https://console.firebase.google.com) (Analytics not needed).
2. **Project settings → Your apps → Web app**: register an app and copy its config into `src/firebaseConfig.js`.
3. **Authentication → Sign-in method**: enable **Google**. Under **Settings → Authorized domains**, add `n-rosic.github.io`.
4. **Firestore Database**: create a database (production mode, any region).
5. **Firestore Database → Rules**: paste the contents of `firestore.rules` and publish.

Then sign in with the same Google account on each device using the button in the top-right corner.
