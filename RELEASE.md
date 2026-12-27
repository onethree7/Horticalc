# Releases

Horticalc uses PyInstaller onedir packages. Windows publishes the onedir build
through a per-user installer and a portable ZIP; Linux publishes a portable
archive.

## Artifacts

| Platform | Artifact | Use |
| --- | --- | --- |
| Windows | `horticalc-vX.Y.Z-windows-setup.exe` | Recommended user download |
| Windows | `horticalc-vX.Y.Z-windows.zip` | Portable application directory |
| Linux x86_64 | `horticalc-vX.Y.Z-linux.tar.gz` | Portable application directory |

`Horticalc.exe` is not a standalone binary: it requires the other files in its
onedir application folder. The setup installs that folder under
`%LocalAppData%\Programs\Horticalc` without elevation. Updates and uninstall
preserve saved data and settings below `user/`. Updates clear only the embedded
WebView HTTP and code caches so new frontend assets load immediately. Uninstall
removes application files and `logs/`.

On a first install, Setup lets the user choose the destination and offers a
Start Menu shortcut (selected by default) plus an optional desktop shortcut.
It also offers an unchecked “Install without factory data” option. Selecting it
omits the bundled fertilizer catalog, water profiles, nutrient solutions, and
recipes. The molar-mass table remains installed because the application needs it
to start and calculate nutrient conversions.
Later runs offer installation of the bundled version or uninstall. Installation
suggests the registered folder and lets the user choose another one: the program
then moves, `user/` is copied to the new folder and stays in the old one as a
backup. Saved data that already exists in the new folder is used as it is.
Silent runs behave the same: without `/DIR` they keep the folder, with `/DIR`
they move. Uninstall removes the application and shortcuts but preserves
`user/`.

### Beta releases

A version such as `0.8.0b1` marks a beta. Its release is published as a
pre-release, so the latest stable release keeps its place. The Windows installer
uses its own application ID, `%LocalAppData%\Programs\Horticalc Beta` and
**Horticalc Beta** shortcuts, and leaves an installed stable version alone.

## Build locally

Install the release environment using the constraints file.

Linux:

```bash
PIP_CONSTRAINT=constraints-release.txt python -m pip install . pyinstaller
chmod +x scripts/packaging/build_linux.sh
./scripts/packaging/build_linux.sh
```

Windows PowerShell:

```powershell
$env:PIP_CONSTRAINT = "constraints-release.txt"
python -m pip install . pyinstaller
.\scripts\packaging\build_windows.ps1
.\scripts\packaging\build_windows_installer.ps1
```

The installer step requires Inno Setup 6. Set `ISCC_PATH` when `ISCC.exe` is not
in its standard installation directory. Build behavior is owned by
`scripts/packaging/horticalc.spec`, the platform build scripts, and
`scripts/packaging/horticalc.iss`.

Windows scripts check native command exit codes and stop on failed version
discovery, version-resource generation, packaging, or installer compilation.

The Linux application is written to `dist/horticalc/`; the Windows application
is written to `dist/Horticalc/`; and the installer is written to the repository
root. Launch `dist/horticalc/horticalc` or
`dist/Horticalc/Horticalc.exe` and perform the applicable checks from
[Before publishing](#before-publishing). A local build has no published checksum or
attestation and is not an official release artifact.

## Release workflow

`.github/workflows/release.yml` builds both platforms, smoke-tests each packaged
application, opens its native window on both platforms, verifies the Linux
bundle boundary, exercises the Windows installer, creates SHA-256 files and GitHub Artifact Attestations, and publishes
tagged assets only after required jobs pass.

Before tagging a release:

1. Update the package version in `src/horticalc/__init__.py`.
2. Add the matching `.github/release-notes/v<version>.md`.
3. Run `python scripts/check_release_version.py --tag v<version>` and the
   standard test suite.
4. Create the exact `v<version>` tag only after the reviewed commit is ready.

Routine releases do not require workflow or test edits. The tag supplies the
artifact version and release-note path; the version checker rejects mismatches.

Manual workflow builds use the short commit identifier in artifact names.
Tagged builds use the release tag.

## Verify a download

Compare the downloaded file with its published checksum.
Download the matching `horticalc-vX.Y.Z-windows-setup.exe.sha256`,
`horticalc-vX.Y.Z-windows.zip.sha256`, or Linux `.sha256` file beside the
artifact before running these commands.

Windows PowerShell:

```powershell
$file = ".\horticalc-vX.Y.Z-windows-setup.exe"
$expected = (Get-Content "$file.sha256").Split()[0]
$actual = (Get-FileHash -Algorithm SHA256 $file).Hash
if ($actual -ne $expected) { throw "Checksum mismatch: $file" }

$file = ".\horticalc-vX.Y.Z-windows.zip"
$expected = (Get-Content "$file.sha256").Split()[0]
$actual = (Get-FileHash -Algorithm SHA256 $file).Hash
if ($actual -ne $expected) { throw "Checksum mismatch: $file" }
```

Linux:

```bash
sha256sum -c horticalc-vX.Y.Z-linux.tar.gz.sha256
```

Verify GitHub Actions provenance with the GitHub CLI:

```bash
gh attestation verify horticalc-vX.Y.Z-windows-setup.exe --repo onethree7/Horticalc
gh attestation verify horticalc-vX.Y.Z-windows.zip --repo onethree7/Horticalc
gh attestation verify horticalc-vX.Y.Z-linux.tar.gz --repo onethree7/Horticalc
```

Checksums and attestations do not provide Authenticode publisher identity.

## Before publishing

Automated Linux GUI tests cover Ubuntu 22.04/24.04, Debian 13, and Fedora 44.
Check the release candidates once more on clean Windows 10 and 11 systems and
Linux Mint 22.3. Open Calculator and Solver, copy a result, save a preference,
launch Horticalc a second time, and confirm that closing the window stops the
application cleanly.

If you contribute to Horticalc, especially to its launcher, dependencies, or
packaging, make sure your changes do not trigger basic Windows security
heuristics. Treat a new antivirus detection or quarantine as a code or packaging
regression to investigate, never as something users should work around by
disabling protection.

The supported runtime requirements and portable ZIP recovery procedure are in
[README.md](README.md#system-requirements-and-startup-help).
