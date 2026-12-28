Notes Together
==============

Free your mind from mundane details! Toss in text, pictures, links and files Shared from native apps. Be confident you can find any note on any device. Take control of your data with remoteStorage. Never spend time tidying up — unless you want to!

A web app for taking notes (or copied snippets of text or pictures) and recalling them by context:
any words in them, or the date.
It applies the same styles to typed and pasted text, so your notes look professional.
It really shines when you have hundreds or thousands of notes.

This is the [Ponder Source](https://pondersource.com) fork of [Notes Together by Doug Reeder](https://github.com/DougReeder/notes-together).

You don't need an account: your notes are stored in this browser. To sync them with other devices, connect a storage that you choose, with the widget in the lower left: [remoteStorage](https://remotestorage.io), Nextcloud, Solid, LWS, Dropbox, Google Drive, OneDrive, Atomic or NextGraph.
Each note is a JSON file in `documents/notes/`, in a format that Litewrite and Hyperdraft also use.


Using
-----
[Surf to https://notes-together.pondersource.com/](https://notes-together.pondersource.com/)


Development Setup
-----------------

Ensure your version of Node is v16 or later, and npm is v8 or later.

Development
-----------
cd to the project directory, then
`npm install` to retrieve dependencies

`npm run test` to run automated tests

`npm run dev` to run it locally

`npm run generate-pwa-assets` to make the icons of the installed app, before the first build

`npm run build` to build for production

`npm run lint` to check for minor source code issues

`npm run preview` to locally preview production build

`.github/workflows/pages.yml` publishes every push to `main` at `https://notes-together.pondersource.com`. (`npm run betatest` and `npm run deploy` are for the servers of the upstream author.)

# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/README.md) uses [Babel](https://babeljs.io/) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh
