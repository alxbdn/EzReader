# Command line

## Print a PDF

```
ezreader --print file.pdf
```

Opens the file and shows the print dialog.

## Make a PDF without a window (headless)

```
ezreader --headless --print-to-pdf=out.pdf <input>...
```

The switches are the same as `chrome --headless --print-to-pdf` and `msedge --headless --print-to-pdf`. EzReader shows no window, writes the PDF, prints its full path and stops.

| Input | Examples | Systems |
| --- | --- | --- |
| Web page or link | `page.html`, `page.htm`, `page.xhtml`, `drawing.svg`, `https://example.com` | Windows, Linux |
| Text file | `notes.txt`, `README.md`, `data.csv`, `app.log` | Windows, Linux |
| Picture | `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.bmp` | Windows, macOS, Linux |
| PDF | `file.pdf` | Windows, macOS, Linux |

- Give several inputs to join them into one PDF, in the order given. Each picture is one page.
- `--print-to-pdf` without a name writes `output.pdf` in the current folder.
- Web pages and text print on A4 paper with 1 cm margins and with background colors, without header or footer.
- EzReader ignores other switches that start with `--`, such as `--disable-gpu` or `--no-pdf-header-footer`, so Chrome and Edge scripts work without changes.
- Headless runs never join an EzReader window that is already open.

### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | The PDF is written |
| 1 | An input could not be read, loaded or printed. The PDF is not written |
| 2 | The command is wrong, for example no input or an output name that does not end in `.pdf` |

Errors go to the standard error stream.

### Examples

On Windows, PowerShell does not wait for a window app. Use `Start-Process -Wait` to wait and to get the exit code:

```powershell
$run = Start-Process "$env:LOCALAPPDATA\EzReader\ezreader.exe" -ArgumentList '--headless','--print-to-pdf=C:\out\report.pdf','C:\in\report.html' -Wait -PassThru
$run.ExitCode
```

Change the path to where EzReader is installed on your computer.

Linux and macOS:

```sh
ezreader --headless --print-to-pdf=invoice.pdf invoice.html logo.png terms.pdf
```

### Limits

- On Linux, web pages and text need a display. On a server without one, run the command through `xvfb-run`.
- On macOS, web pages and text are not supported yet. Pictures and PDF files work.
- Links load in an isolated window with no access to EzReader or to your files.
