# The browser keeps web pages

EzReader opens `.html` and `.htm` files, but a browser is the normal program for them. The system lists EzReader as one of the programs for web pages, and only the user can make it the default. The Windows installer takes over each file type in `fileAssociations`, so web pages are not in that list. The app registers them itself when the user sets EzReader as the default PDF viewer.

A web page also keeps its own layout and scrolls. It does not use the A4 pages of the book reader (see 0010).

## Consequences

- Scripts, forms, and files next to the page do not load. A page that needs them looks incomplete.
- Web pages have no bookmarks, contents list or saved position.
