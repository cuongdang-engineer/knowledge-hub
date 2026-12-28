# Knowledge Hub

Markdown notes in `wikis/pages/`, with a local web UI to read, edit and explore them as a graph.

## Run

```bash
cd app
npm install
npm start
```

Open http://localhost:4000. Use `PORT=5000 npm start` to change the port. The server listens on 127.0.0.1 only.

## Writing notes

- Any `.md` file under `wikis/pages/` is a page, in any depth of subfolders.
- File names are unique across all folders when you create, move or rename in the UI. Case, spaces and punctuation are ignored, so `Kafka Producer` and `kafka-producer` are the same name.
- Title comes from front matter `title:`, else the first `# heading`, else the file name.
- Link pages with `[[Title]]`, `[[Title|label]]` or a relative link such as `[x](../redis/caching.md)`.
- Tags: front matter `tags: [java, redis]` or inline `#tag`.
- References: list links in front matter and they show in the References box beside the page.
  ```
  references:
    - https://kafka.apache.org/documentation/
    - [Producer configs](https://kafka.apache.org/documentation/#producerconfigs)
  ```
- A link to a page that does not exist shows as a dashed red node in the graph. Click it to create the page.
- Files edited outside the UI appear after a refresh.
- Templates: every `.md` file in `wikis/templates/` shows in the Template list when you create a page. `{{title}}` is replaced; add your own files there.

## Diagrams

- Type `/excalidraw` in the editor and press Enter to draw in a window. Saving stores the diagram in `wikis/assets/` and adds its link to the page.
- To show an existing diagram, use `![Name](/assets/name.excalidraw)`, or put the link or the path `/assets/name.excalidraw` alone in a paragraph. A link inside a sentence stays a link.
- Read mode: click a diagram to pan and zoom without changing it. Escape closes the window.
- Write mode: choose Write on the diagram or in the window. Cmd/Ctrl+S saves, "Save and close" also returns to the page.
- A diagram used in several pages is one file, so an edit shows in all of them.
- `npm install` builds Excalidraw into `app/public/vendor/excalidraw/`. If diagrams do not load, run `npm run postinstall` in `app`.

## Format and check

- Format tidies the whole page: tables, lists, blank lines and trailing spaces. Use the Format button in the editor, Shift+Alt+F or `/format`. Cmd/Ctrl+Z undoes it.
- Front matter and the code inside code blocks are not changed. A page with an unclosed code block or front matter is not formatted until you close it.
- The problems button in the editor counts problems as you type. Click it for the list, and click a problem to jump to it.
- Problems are links to missing pages, files missing from `wikis/assets/`, unclosed code blocks, skipped heading levels, more than one `#` title and broken front matter. They never block saving.

## Graph

Nodes are pages, coloured by top-level folder and sized by number of links. Filter by folder or tag, drag nodes, scroll to zoom and click a node to open it. Each page also shows a local graph; click a node there to open it.

## Folders

- `wikis/pages/` holds all notes.
- `wikis/assets/` holds uploaded images and Excalidraw diagrams, served at `/assets/...`.
- Pages created from a missing `[[link]]` go to `wikis/pages/notes/`.
