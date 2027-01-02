# A folder gives read access to its files

People keep notes, code, books and PDFs together in one folder, and want to read them without a file dialog for each one. A **Workspace** is a folder that the person adds. It is remembered for the next start, and EzReader can read the files in it at every depth.

This widens the rule of [ADR 0002](0002-commands-only-touch-granted-paths.md), so the new access is as small as possible.

## Considered Options

- **Give the whole folder to the grants**: every command could then write into it, and a script in the window could replace a program of the person.
- **Ask again at each start**: the folders would not stay in the list, which is the point of the feature.

## Consequences

- `folders.rs` answers for every path in a folder. It refuses links and junctions, `..`, hidden streams, `.git`, `node_modules`, and any file that EzReader cannot show.
- A file opened from a folder gets a read-only grant. Only a PDF gets the usual grant, because the person can save it.
- The names of the files go to the window one level at a time. No command returns the contents of a folder that the person did not add.
- A folder removed from the list stays readable until EzReader closes, because its tab can still be open.
