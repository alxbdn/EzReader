# Protected documents are read-only until the password is removed

A protected file used to open as an editable copy without its password, and the password was put back on save. Several features (extract, drag out, print to PDF) then produced copies without any password. A protected document can now only be read, searched and printed. The person must remove the password to change it (#25).

## Considered Options

- **Edit, then protect again on save**: we did this and dropped it. Each new feature that made a copy was one more way to lose the password.
