# BlockDrive Files — An File Manager

## What Appears
The built-in explorer does not enumerate network shares. On Windows, it shows only local volumes (type 3), removable volumes (type 2), and CD/DVD optical volumes (type 5), identified by `Win32_LogicalDisk`. Optical volumes without a disc may appear and display an unavailable drive message.

Shortcuts are also shown for Desktop, Documents, Downloads, Pictures, Music, Videos, and `%USERPROFILE%\BlockDrive\games`.

Critical folders such as `Windows`, `Program Files`, `ProgramData`, `Recovery`, `$Recycle.Bin`, and `System Volume Information` are hidden and blocked. Symbolic links/junctions are not followed. Directory reading is limited to 1,500 items per folder to keep the interface responsive.

## Controller / Joystick
- Up/Down or vertical analog stick: move selection.
- A: open folder; in import mode, select the file.
- B: go back one level. On the This PC screen, closes the explorer.
- X: return to the locations/drives screen.
- Y: refresh folder.
- SELECT: return to the locations screen; on the This PC screen, close.
- On the main menu, Up focuses the bottom bar; Left/Right chooses an action; A activates it.

## Modes
- `browse`: navigates and shows image details/previews. Does not execute files.
- `select-html`: shows folders and HTML/HTM files; A selects for import.
- `select-image`: shows folders and PNG/JPG/JPEG/WEBP/GIF images; A selects as cover art.

The importer copies the chosen HTML file, creates `game.json`, and optionally copies the cover art to `%USERPROFILE%\BlockDrive\games\Game Name`. No file/game lists are stored in cookies.

## Built-In Dialogs
Confirmations for import, overwrite, removal, and power actions use BlockDrive HTML components. A: confirm; B or SELECT: cancel; Left/Right: change option. Native Windows dialog boxes are not required for these flows.

## Opening Without a Keyboard
On the main menu, press Up to highlight the bottom bar, use Left/Right to select FILES, and press A. Inside the explorer, all essential actions are mapped to the controller: Up/Down navigates, A opens/selects, B goes back, X returns to locations/drives, Y refreshes, and SELECT goes back/closes. The visual shortcuts in the sidebar are also duplicated in the main locations list so you do not need to move focus to the sidebar.

The `%USERPROFILE%\BlockDrive\games` directory is created before building the shortcuts and appears under Quick access even on a fresh installation. The explorer is intentionally read-only; the only file copying performed is the explicit import of games and cover art into the library.