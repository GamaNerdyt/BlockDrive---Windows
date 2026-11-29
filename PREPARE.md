# BlockDrive para Windows

## Requisitos
- Windows 10 ou Windows 11, 64 bits*.
*It depends on which game you're going to play. Games with low-quality effects use few resources, unlike games with complex logical processing. A version for Ubuntu-based Linux distributions, for low-performance hardware, will be released soon*.



O instalador permite escolher a pasta, cria atalhos no Menu Iniciar e na Área de Trabalho. Para uso diário, recomendamos o instalador NSIS. O autostart é configurado pela opção do próprio BlockDrive e usa o mecanismo de inicialização de sessão do Windows.

## Biblioteca de jogos
A pasta gerenciada é:

```text
%USERPROFILE%\BlockDrive\games\
```

Também são procurados jogos em `Games\BlockDrive`, `Games\blockdrive`, `Documents\BlockDrive\games`, na pasta `games` ao lado do executável (útil para Portable), nos recursos `resources\games` incluídos no instalador e em pastas `BlockDrive\games`, `Games\BlockDrive`, `Games\blockdrive`, `BlockDrive\Games` ou `games` na raiz de unidades com letra (incluindo pendrives). É possível definir `BLOCKDRIVE_GAMES_DIR` para usar uma pasta personalizada. Veja `GAMES-WINDOWS.md` para exemplos.

O botão IMPORTAR JOGO na barra inferior abre o BlockDrive Files e cria `game.html`, `game.json` e, opcionalmente, `cover.*` na biblioteca principal.

## Controls and Fullscreen

The launcher and game window use Electron's kiosk/fullscreen mode. Window shortcuts reaching the app, such as Alt+F4 during gameplay, are handled by BlockDrive; global shortcuts registered by Electron are also applied when Windows allows.

## Restart and Shut Down

The buttons use shutdown.exe with /r /t 0 and /s /t 0, after confirmation in BlockDrive. Final permission is controlled by Windows.

## Notes

- Electron graphics acceleration remains enabled.
- USB controllers use the Chromium Gamepad API; the browser may take a moment to emit gamepadconnected after reconnecting a controller.
- The Windows package can be built on Windows to generate an installer/portable build with the best compatibility. The source code can also be run with npm start.

## Interface (build 1.1.3)
- A biblioteca agora é uma faixa horizontal única, centralizada e com rolagem suave para manter o jogo selecionado no centro.
- A marca BlockDrive permanece no topo.
- Os comandos DESLIGAR, CONFIGURAÇÕES e IMPORTAR JOGO ficam na barra inferior.
- A abertura de um jogo e o retorno ao launcher usam transições visuais.
- START no controle abre o painel CONFIGURAÇÕES no menu; SELECT fecha o painel. Ao voltar de um jogo por START+SELECT, os comandos são ignorados até que todos os botões sejam soltos.
- Ao retornar de um jogo, o launcher ignora botões que ainda estejam pressionados e reconsulta o gamepad durante alguns segundos para evitar comandos acidentais.


## Interface (build 1.1.3)

- The library is now a single horizontal strip, centered and smoothly scrolled to keep the selected game in the center.
- The BlockDrive branding remains at the top.
- The SHUT DOWN, SETTINGS, and IMPORT GAME commands sit on the bottom bar.
- Launching a game and returning to the launcher use visual transitions.
- START on the controller opens the SETTINGS panel in the menu; SELECT closes the panel. When returning from a game via START+SELECT, inputs are ignored until all buttons are released.
- Upon returning from a game, the launcher ignores buttons that are still held down and re-polls the gamepad for a few seconds to avoid accidental inputs.

## Main Library and Game Removal (build 1.1.3)

The IMPORT GAME button copies files to %USERPROFILE%\BlockDrive\games\Game Name\. Games are not stored in cookies or localStorage. To remove a game, open SETTINGS with START, go to MANAGE / REMOVE GAMES, choose the item, and confirm twice. Deletion only affects the main library; games on USB drives, external folders, and installed resources are not removed.

## BlockDrive Files (Release 1.3.0)

The FILES button on the bottom bar opens an internal explorer. Native Windows dialogs are not used to browse/import games or to confirm quitting/restarting/shutting down/removing games. The explorer enumerates local disks (DriveType 3), removable drives (DriveType 2), and CD/DVD optical drives (DriveType 5), excluding network drives. It also provides shortcuts to Desktop, Documents, Downloads, Pictures, Music, Videos, and the BlockDrive library. Critical Windows folders and symbolic links/junctions are neither shown nor traversed.

### Explorer Controls

- Up/Down or vertical analog stick: move selection.
- A: open folder; in import modes, select the file.
- B: go back one level; on the This PC screen, close.
- X: return to the locations/drives list.
- Y: refresh current folder.
- SELECT: return to the locations screen or close when already there.
- On the main menu, Up focuses the bottom bar; Left/Right chooses SHUT DOWN, FILES, SETTINGS, or IMPORT GAME; A activates it. START still opens Settings directly.

Confirmations for quitting, restarting, shutting down, removing games, and overwriting imports are drawn by BlockDrive itself and accept joystick input (A to confirm; B/SELECT to cancel). Explorer navigation is read-only; the only write it performs is explicitly copying games/cover art to %USERPROFILE%\BlockDrive\games

## BlockDrive Files 1.3.0 — Internal Explorer and Joystick

The FILES utility and the importer use the same internal HTML explorer. It browses fixed/local, removable, and optical (CD/DVD) volumes, excluding network drives. The %USERPROFILE%\BlockDrive\games directory is created automatically and appears under Quick access. On the home screen, the explorer can also be opened with the joystick: press Up to highlight the bottom bar, move Left/Right to FILES, and press A.

Inside the explorer: Up/Down selects; A opens folders or chooses the file in import mode; B goes back one folder; X returns to the drive list; Y refreshes; SELECT returns to the drive list and, when already there, closes. In normal mode, files are not executed and the explorer does not offer deletion/renaming: navigation is read-only. Importing copies the HTML file and cover art into the main library.

Confirmations for importing, removing, quitting, restarting, and shutting down are drawn by BlockDrive and can be operated with the joystick (A confirms, B/SELECT cancels, Left/Right chooses). Access to critical Windows folders is blocked; symbolic links/junctions and network drives are not traversed. Optical drives without media may appear, but will return a read error until a disc is available.