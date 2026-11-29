# Biblioteca de jogos no Windows

## Game Library on Windows

BlockDrive keeps imported games in:

```text
%USERPROFILE%\BlockDrive\games\Game Name\
````
Importing copies files to disk (it does not use cookies or localStorage to store games):

```text
Game Name/
├── game.html
├── game.json
└── cover.png   (opcional)
```

Exemplo de `game.json`:

```json
{
  "title": "Game Name",
  "version": "1.0",
  "entry": "game.html",
  "cover": "cover.png"
}
```

Interface preferences may be stored in Electron's local storage, while the library and game files remain in the main folder.

## Removing Games

Open Settings > Manage / Remove Games. Select a game and confirm removal in both confirmation dialogs. Removal is limited to the main library `%USERPROFILE%\BlockDrive\games`. Games on USB drives, external libraries, or in the installation's resources folder are not deleted by this tool.