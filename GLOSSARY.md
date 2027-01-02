# EzReader

The words EzReader uses for documents, what people do to them, and what ends up in the file.

## Language

### Documents

**Document**:
A PDF open in EzReader. Pictures opened together become one new, unsaved document.
_Avoid_: File (that is what is on the disk)

**Working copy**:
A temporary PDF that carries the page changes of a **Document** until it is saved.
_Avoid_: Temp file, draft

**Recovery copy**:
A copy of the unsaved changes of a **Document**, kept so that they can come back after a crash.
_Avoid_: Autosave (the file on the disk does not change), backup

**Protected document**:
A **Document** whose file needs a password. It can be read and printed, but not changed or copied, until the password is removed.
_Avoid_: Locked, encrypted

**Granted path**:
A file or folder the person opened or picked, and therefore the only kind EzReader may touch.
_Avoid_: Allowed file, permission

**Tab**:
One **Document**, book or page in the open files, or one **Workspace** in the title bar. A tab that is not shown is parked and keeps its unsaved changes.

**Workspace**:
A folder that the person added to EzReader. It stays in the list of workspaces from one start to the next, and its tab shows one of its files at a time.
_Avoid_: Project, library

**Home**:
The place of the files that were opened on their own, apart from every **Workspace**. Without a selected file, it shows the opening screen.
_Avoid_: Start page, dashboard

### Marks on a page

**Annotation**:
Something added on top of a page that stays editable: highlight, shape, ink, note, text, picture, signature or stamp.
_Avoid_: Comment, markup

**Brush**:
How a pencil stroke looks: ballpoint pen, fountain pen, marker, brush, pencil or airbrush.

**Look**:
How the line of a frame, a circle or an arrow is drawn: clean, fountain pen, brush, sketch, dashed or cartoon. The app shows it as *Style*.

**Annotation layer**:
The part of a page that holds the **Annotations** drawn into the page itself, such as signatures, pictures, stamps and **Covering text**.

**Covering text**:
Text that replaces text of the page. The words underneath are erased from the file.
_Avoid_: Edited text, overlay

**Drawn signature**:
An **Annotation** that shows a handwritten signature. It proves nothing about who signed.
_Avoid_: Signature on its own

**Certificate signature**:
A cryptographic signature made with a digital certificate. Any later change to the file makes it invalid.
_Avoid_: Signature on its own, digital stamp

**Bookmark**:
A page the person marked to come back to, with a name if they give it one. It is kept by EzReader and is not part of the file.
_Avoid_: Outline entry

**Outline**:
The table of contents stored in the PDF by its author.
_Avoid_: Bookmarks (as other PDF readers call it)

**Flat form**:
A page with places to fill in but no form fields in the file, for example a form exported from Word or the scan of a paper form. EzReader finds the check boxes, the letter boxes and the lines, and makes them real form fields when the **Document** is saved.
_Avoid_: Non-interactive form, static form

### Changes to pages

**Mark**:
An area chosen for **Redaction** that is not applied yet.
_Avoid_: Redaction (that is the result)

**Redaction**:
The permanent removal from the file of everything under a **Mark**. Drawing a black box is not a redaction.
_Avoid_: Hide, black out

**Picture fallback**:
A **Redaction** that replaces the whole page with a picture, used when EzReader is not sure of everything that lies under a **Mark**.
_Avoid_: Rasterization

**Straighten**:
Correcting the perspective of a photographed or skewed page.
_Avoid_: Deskew, rotate

**Text layer**:
Invisible text placed over a scanned page so that it can be searched and copied.
_Avoid_: OCR result

**Flattened copy**:
A copy in which **Annotations** and form values are part of the page and can no longer be edited.
_Avoid_: Export

### Books

**Book**:
A file read in the book reader instead of the PDF viewer: EPUB, CBZ or plain text.
_Avoid_: E-book, document

**Web page**:
An HTML file shown in its own layout, without scripts. It is not a **Book**: it has no pages.
_Avoid_: HTML book, site

**Markdown file**:
A `.md` file shown as formatted text in the same reader as a **Web page**. Its headings make the contents list.
_Avoid_: Note, Markdown document

**SVG picture**:
A `.svg` file shown sharp at every zoom in the same reader as a **Web page**, without scripts. Other pictures open as a new **Document**.
_Avoid_: Drawing, vector file

### Read aloud

**Read aloud**:
A **Voice** speaks the text of a **Document**, a **Book** or a **Markdown file**, from the page on screen to the end, and the sentence and the word it speaks are marked.
_Avoid_: Text-to-speech, narration, audiobook

**Voice**:
One of the speakers of **Read aloud**: a woman and a man for each of its seven languages, for example Victoire and Arthur for French.
_Avoid_: Speaker, model

**Mini player**:
The small black box that floats over the page while **Read aloud** speaks. It holds the controls, and the person drags it anywhere over the page.
_Avoid_: Panel, bar, widget

**Document language**:
The language in which **Read aloud** speaks. EzReader guesses it from the text, and the person changes it with the **Voice**.
_Avoid_: Interface language (that is the language of the menus)

**MP3 export**:
A sound file in which a **Voice** reads the chosen pages of a **Document** or a **Book**, without the headers, the page numbers and the notes. A **Sample** is the first 30 seconds of it, to hear the choices before the export.
_Avoid_: Audiobook, recording
