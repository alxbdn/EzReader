# Redaction replaces the page with a picture when it is not sure

Redaction removes only what lies under the marks, so that the rest of the page keeps its text (#349). When EzReader cannot tell what lies there (a nested form, an inline picture, a font without widths), it replaces the whole page with a picture instead of doing its best. A page that loses its text is a nuisance. A redaction that leaves the data in the file is a leak that nobody notices (#359).

## Considered Options

- **Always replace the page with a picture**: we did this until 1.7.6. It is safe, but the page loses its text and its sharpness.
- **Remove what we can and draw a black box**: rejected. The first version did this in some cases and left the original images in the file.

## Consequences

- Code that meets something it does not understand under a mark must ask for the picture. It must never continue.
- Attached files and XFA form data are removed whole, whatever the marks. They can repeat the redacted words (an electronic invoice carries its data as XML), and EzReader cannot search every format.
- An object may stay in the file only if a page still draws it. Being listed in the resources of a page is not a reason to keep it.
