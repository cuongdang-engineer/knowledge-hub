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
- Templates: every `.md` file in `wikis/templates/` shows in the Template list when you create a page. `{{title}}` and `{{date}}` are replaced; add your own files there.

## Graph

Nodes are pages, coloured by top-level folder and sized by number of links. Filter by folder or tag, drag nodes, scroll to zoom and click a node to open it. Each page also shows a local graph; click a node there to open it.

## Folders

- `wikis/pages/` holds all notes.
- `wikis/assets/` holds uploaded images, served at `/assets/...`.
- Pages created from a missing `[[link]]` go to `wikis/pages/notes/`.
