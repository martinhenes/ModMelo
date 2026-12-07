# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org)

The Windows installer (`ModMelo-Setup-<version>.exe`) and the portable program
(`ModMelo-<version>-portable.exe`) are signed by SignPath Foundation. Signing happens in the project's
GitHub Actions workflow ([`.github/workflows/build.yml`](.github/workflows/build.yml)): every signed file is
built on GitHub-hosted runners from the source code in this repository at the release tag, and nothing is
signed that was built anywhere else.

## What is signed

- Only ModMelo's own programs, built from this repository.
- The third-party open-source libraries ModMelo plays music with (libopenmpt, libsidplayfp, Game Music Emu,
  AdPlug and the others listed in the [README](README.md#native-players-native)) are compiled from their
  published sources into ModMelo's WebAssembly files; they are not signed separately.
- Every release is approved by hand before it is signed.

## Team and roles

| Role | Members |
| --- | --- |
| Committers and reviewers | [Martin Henes](https://github.com/martinhenes) |
| Approvers | [Martin Henes](https://github.com/martinhenes) |

Changes from people outside the team are reviewed before they are merged. Everyone in the team uses
multi-factor authentication for GitHub and SignPath.

## Privacy

This program will not transfer any information to other networked systems unless specifically requested by
the user or the person installing or operating it. What it connects to when you ask it to (streams, radios,
online archives, the optional Google sync) is described in the [privacy policy](PRIVACY.md).
