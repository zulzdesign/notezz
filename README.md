# Margin

A notepad with a sketch canvas beside it. Write on the left, draw on the right, and drop a sketch under the paragraph it explains.

Margin is a Progressive Web App (PWA): it runs in the browser, can be installed like a desktop app, and works offline. Your notes are saved as ordinary files in a folder you choose, so they stay on your computer and open in any Markdown app.

## Features

- **Notes**: a rich-text editor. Type `# ` for a heading or `- ` for a list.
- **Sketch canvas**: pen, highlighter, eraser, line, arrow, rectangle, ellipse and text, in four colours and three sizes, with undo and redo.
- **Linked sketches**: click a paragraph, draw, then press **Add to note**. The sketch appears under that paragraph and updates when you change the drawing. Click it in the note to edit it again.
- **Your files, your folder**: each note is a `.md` file. Each sketch is an `.svg` image plus a `.json` file that keeps it editable.
- **Edits from other apps**: if a note changes in another app, or a sync tool updates it, Margin picks up the change when you switch back to it.
- **Offline and installable**: after the first visit, it runs without a connection.

## Getting started

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev        # development server at http://localhost:5173
```

To run the production build (which enables installing the app and offline use):

```bash
npm run build
npm run preview    # serves dist/ at http://localhost:4173
```

The first time you open Margin, it asks where to keep your notes:

- **Choose a folder**: needs Chrome, Edge or another Chromium browser on desktop. Later, the browser may ask once more for permission to open the folder.
- **Keep in this browser**: works everywhere, including Safari, Firefox and phones. Notes are kept in the browser's local storage, so use **Export backup** in the sidebar menu now and then.

To install it as an app, open the preview URL in Chrome and click the install icon in the address bar.

## Hosting on GitHub Pages

Margin is a static site: `npm run build` produces a `dist/` folder of plain HTML, JS and CSS that any static host can serve. The build uses relative paths, so it works from a sub-path such as `https://<user>.github.io/<repo>/`.

The repository includes a workflow (`.github/workflows/deploy.yml`) that builds and publishes the site on every push to `main`:

1. Create a GitHub repository and push this project to its `main` branch.
2. In the repository, go to **Settings → Pages** and set **Source** to **GitHub Actions**.
3. The **Actions** tab shows the deploy; when it finishes, the site is live at `https://<user>.github.io/<repo>/`.

GitHub Pages serves over HTTPS, which folder access and offline mode both require. Notes are never uploaded anywhere: each visitor's notes stay in the folder or browser they choose.

## Folder layout

```
My Notes/
  Bike rack.md            one Markdown file per note (file name = note title)
  Shopping.md
  sketches/
    k3j9x2ab.svg          the picture of each sketch, shown by any Markdown viewer
    k3j9x2ab.json         drawing data, so Margin can keep editing it
```

Inside a note, a sketch is a normal image link:

```markdown
![Sketch 1](sketches/k3j9x2ab.svg)
```

## Project structure

```
index.html                 page shell, fonts, manifest link
public/
  manifest.webmanifest     PWA manifest
  sw.js                    service worker (offline cache)
  icon.svg, icon-*.png     app icons
src/
  main.jsx                 entry point; registers the service worker in production
  App.jsx                  layout: sidebar, note pane, canvas pane, setup screens
  store.js                 app state, debounced saving, rescans for outside edits
  NoteEditor.jsx           TipTap editor
  SketchNode.jsx           sketch block shown inside a note
  SketchCanvas.jsx         drawing canvas and toolbar
  SketchView.jsx           renders sketch elements as SVG
  geometry.js              stroke shapes, hit testing, bounds
  markdown.js              note <-> Markdown conversion
  svgExport.jsx            sketch -> standalone .svg file
  storage/
    folderBackend.js       saves to a folder (File System Access API)
    browserBackend.js      saves to localStorage (fallback)
    idb.js                 remembers the chosen folder between visits
  styles.css
```

## Built with

React 19, Vite, TipTap, perfect-freehand and marked.
