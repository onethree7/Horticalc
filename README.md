# Horticalc

Horticalc is a local, open-source fertilizer calculator for growers, agronomists,
and anyone working with nutrient solutions in horticulture or hydroponics. Build
your own recipe and see what it supplies with your water, or recreate a published
nutrient solution using the fertilizers you have on hand.

Scale a recipe from a small trial batch to a greenhouse reservoir by changing
the batch volume. Mix directly or prepare concentrated stocks. Save the recipe
for next time, and share the dose table or stock preparation sheet with whoever
will mix the batch.

**[Download for Windows or Linux][release]** · **[Try it in your browser][web]** · **[Read the guide][guide]**

- **Mix** shows doses and nutrients side by side. Enter what you weigh and read
  what ends up in the water, or enter nutrient targets and let the **Solver**
  find the doses.
- **Targets** from published nutrient solutions are included, from Hoagland to
  current tomato, lettuce, and cannabis formulas.
- **Water** counts the minerals already in your water and what changes when you
  blend it with reverse-osmosis (RO) water.
- **Details** shows the ion balance, the estimated electrical conductivity (EC),
  ratios, and oxide forms.
- **Stock solutions** turns the mix into concentrates for two or more tanks.
- **Catalog** holds about 300 fertilizers. Correct them or add your own.

![Mix view with five fertilizer doses on the left, nutrients compared with Hoagland targets in the middle, and ion balance and EC on the right](assets/screenshots/mix.png)

## Quick start

Open **Assets** on the [latest release][release] and choose the installer or
portable archive for your system. `vX.Y.Z` stands for the release version.

### Windows installer (recommended)

1. Download `horticalc-vX.Y.Z-windows-setup.exe`.
2. Run the installer and choose the destination and shortcuts. It installs for
   the current user without administrator rights.
3. Start **Horticalc** from the Start Menu or desktop shortcut you selected.

### Portable Windows

1. Download `horticalc-vX.Y.Z-windows.zip`.
2. Before extracting, right-click the ZIP and open **Properties**. If Windows
   shows **Unblock** under **Security**, select it and click **Apply**.
3. Extract the complete archive to a writable folder and run `Horticalc.exe`
   from that folder.

### Linux

1. Download `horticalc-vX.Y.Z-linux.tar.gz` for x86_64.
2. Extract it to a writable directory.
3. Run `./horticalc` from the extracted directory.

To run from source, see [Contributing](CONTRIBUTING.md). To check a download’s
checksum or build provenance, see [Verify a download](RELEASE.md#verify-a-download).

### In the browser

[www.horticalc.com][web] runs the same calculator without an installation, also
on a phone.

## First calculation

The [guide][guide] explains every step with pictures. In short:

1. Set **Batch** to the volume you want to mix.
2. Open **Water** and enter your water analysis, or keep **default** for
   mineral-free water.
3. Choose **Add a fertilizer**, or compare the declared contents of all products
   under **Browse**.
4. Enter the doses. The nutrient concentrations and the EC follow as you type.

![List of fertilizers with their declared nutrient contents in percent](assets/screenshots/browse.png)

## Adapt a feeding schedule

Say you want to follow the flowering stage of a manufacturer’s feeding schedule,
but you use different fertilizers. The Solver works out which of your products
to combine, and how much of each to use, to get close to the same nutrient mix
with your water.

1. Load a published solution with **Open targets**, or enter the concentrations
   yourself. If the chart only lists doses of the original products, enter those
   first and choose **Use as targets**.
2. Select the fertilizers you have and choose **Solve doses**.
3. Read the bars. Each one ends at its target, so you see at a glance what falls
   short and what runs over.

A dose you type yourself is held, and the Solver works out the others.

## Prepare stock solutions

**Stock solutions** splits the current mix into tanks. Set the bottle size and
strength of each tank and see what to weigh for it, how much of it goes into the
batch, and which products should not meet in a concentrate. **Copy plan** puts
the whole sheet on your clipboard.

![Stock solutions with the products and amounts for tanks A and B, a mixing note, and preparation steps](assets/screenshots/stock.png)

<details>
<summary>Dark appearance</summary>

![The Mix view in the dark appearance](assets/screenshots/mix-dark.png)

</details>

## System requirements and startup help

Windows 10 and 11 require the
[Microsoft WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
Install it from Microsoft if Horticalc reports that it is missing.

The Linux build requires GTK 3 and WebKitGTK 4.1.

```bash
# Ubuntu, Debian, and Linux Mint
sudo apt update && sudo apt install -y libgirepository-1.0-1 gir1.2-webkit2-4.1

# Fedora
sudo dnf install -y webkit2gtk4.1
```

If you just extracted a blocked Windows ZIP, delete the freshly extracted copy,
unblock the original ZIP in **Properties**, and extract it again. For other startup errors, check
`logs/launcher.log` and see [Startup problems](docs/usage.md#startup-problems).

## Documentation

- [Guide with pictures][guide] and [Using Horticalc](docs/usage.md)
- [How the Solver chooses doses](docs/solver.md) and [how EC is estimated](docs/ec.md)
- [Command-line interface](docs/cli.md) and [HTTP API](docs/api.md)
- [Data formats](docs/data-formats.md) and [architecture](docs/architecture.md)

## Data and safety

Bundled fertilizer analyses and target profiles are reference data. Check each
product’s current label and technical sheet before mixing or dosing. For
concentrated stocks, also check that the products assigned to each tank can be
mixed and stored together at the planned concentration.

## Help and contributions

Use [GitHub Issues](https://github.com/onethree7/Horticalc/issues) to report bugs
or suggest improvements. See [Contributing](CONTRIBUTING.md) to work on the
project, [Releases](RELEASE.md) for packaging and verification, and
[Security](SECURITY.md) for reporting vulnerabilities.

## Thanks

- Reid Ryo Kawane ([@mrsoarer-rgb](https://github.com/mrsoarer-rgb)) for
  correcting fertilizer analyses and the carbonate conversion.
- Daniel Fernandez for [HydroBuddy](https://github.com/danielfppps/hydrobuddy)
  and his articles on [Science in Hydroponics](https://scienceinhydroponics.com/).

## License

Horticalc is licensed under [GPL-3.0-or-later](LICENSE).

[release]: https://github.com/onethree7/Horticalc/releases/latest
[web]: https://www.horticalc.com/
[guide]: https://docs.horticalc.com/
