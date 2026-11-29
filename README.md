# BlockDrive

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078D4.svg)](WINDOWS.md)

**BlockDrive** is an HTML5, Scratch, and TurboWarp game library frontend designed for controller use and full-screen navigation. The project is distributed as free software under the MIT license.

## Features

- Horizontal-strip HTML5 game library with cover art and `game.json` metadata.
- Importing and preparing HTML games into the library folder.
- Built-in **BlockDrive Files** explorer with joystick navigation.
- Support for controllers compatible with the Chromium Gamepad API.
- Controller shortcuts for navigating and exiting games.
- Settings, favorites, audio, and performance options.
- NSIS installer and portable executable for Windows x64.
- Scanning conventional locations and local/removable drives; optical drives depend on Windows making them available.

Some features depend on hardware, Windows version, controller, and session permissions. CPU temperature monitoring is not universal on Windows; do not treat BlockDrive as a replacement for your computer's thermal protection.

## Download for Windows

Installers and portable executables are published on the GitHub **Releases** page when a version tag is pushed.

1. Open the repository's **Releases** tab.
2. Download `BlockDrive-<version>-x64.exe` (installer) or `BlockDrive-<version>-portable.exe` (portable).
3. Check the SHA-256 hash published in `SHA256SUMS.txt` if you want to verify download integrity.

### Microsoft Defender SmartScreen Notice

Community builds are **unsigned by default**, unless maintainers configure a code-signing certificate in GitHub Actions secrets. Because of this, Windows may display an unknown publisher or low reputation warning. This neither proves the file is safe nor that it is malicious: verify that the download came from the official Releases page and validate the SHA-256 hash. Do not disable Defender or SmartScreen globally just to run the app.

A valid Authenticode signature identifies the publisher and allows verifying executable integrity, but it does not guarantee that SmartScreen will stop showing warnings immediately; download reputation is a separate mechanism.
