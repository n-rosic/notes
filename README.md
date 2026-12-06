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
