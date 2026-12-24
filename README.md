# Horticalc

Horticalc is a local, open-source fertilizer calculator for growers, agronomists,
and anyone working with nutrient solutions in horticulture or hydroponics. Build
your own recipe and see what it supplies with your water, or recreate a published
nutrient solution using the fertilizers you have on hand.

Scale a recipe from a small trial batch to a greenhouse reservoir by changing
the batch volume. Mix directly or prepare concentrated stocks. Save the recipe
for next time, and share the dose table or stock preparation sheet with whoever
will mix the batch.

**[Download for Windows or Linux][release]** · [Check a recipe](#first-calculation) · [Adapt a feeding schedule](#adapt-a-feeding-schedule)

- **Calculator** shows the nutrients supplied by your water and fertilizers,
  including elemental and oxide concentrations, dissolved ions, and NPK ratios.
- **Solver** finds a combination of your fertilizers that comes close to a
  published formula or a stage of a manufacturer’s feeding schedule.
- **Water analysis** lets you account for minerals already in your water and
  see what changes when you blend it with reverse-osmosis (RO) water.
- **Solution checks** show the balance between positive and negative ions and
  estimate electrical conductivity (EC).
- **Stock preparation** gives you the fertilizer amounts for each stock tank
  and the volume to draw from each one for the final batch.

> **Beta:** this branch holds the new interface. It joins Calculator and Solver
> in one view and is available as a
> [pre-release](https://github.com/onethree7/Horticalc/releases/tag/v0.8.0b1)
> that installs beside the current version. See [Using Horticalc](docs/usage.md).

![New interface with fertilizer doses, nutrient targets, and ion balance](assets/screenshots/mix.png)

![Horticalc Calculator showing the fertilizer doses, dissolved-ion concentrations, and ion balance for a 50 L batch](assets/screenshots/calculator.png)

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

## First calculation

Use **Calculator** when you already know the fertilizer amounts and want to see
what they supply in the finished solution.

1. Set the batch volume in **Configuration**.
2. In **Water analysis**, load your water profile or enter your analysis.
3. Open **Calculator**, add your fertilizers, and enter the amount of each for the batch.
4. Choose **Calculate**. Read the nutrient concentrations and estimated EC for
   the finished mix. Use **Copy to clipboard** to share the dose table and results.

## Adapt a feeding schedule

Say you want to follow the flowering stage of a manufacturer’s feeding schedule,
but you use different fertilizers. The **Solver** works out which of your
products to combine, and how much of each to use, to get close to the same
nutrient mix with your water.

Use the nutrient concentrations for that stage as your targets. If the chart
only lists doses of the original products, enter that recipe in **Calculator**
first to see what it supplies. In **Solver**, enter those concentrations or load
a target profile, select the fertilizers you have, and choose **Run solver**.
The result gives you a recipe for your batch and shows how closely it matches
the original formula.

![Solver showing nutrient targets alongside the calculated mix for the selected fertilizers](assets/screenshots/flagship/solver.png)

## Prepare stock solutions

After calculating a recipe, open **Stock solutions**. Set the finished volume
and concentration factor for each stock, then assign the fertilizers to their
tanks. The preparation sheet shows what to weigh or measure for each tank and
how much of each stock to add to your batch. Use **Copy to clipboard** to share
the sheet.

![Horticalc Stock solutions showing fertilizer assignments and preparation quantities for A and B stocks](assets/screenshots/flagship/stock-solutions.png)

<details>
<summary>Calculator theme palette</summary>

![The Calculator above a strip of color samples from the built-in themes](assets/screenshots/flagship/flagship-calculator.png)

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

- [Using Horticalc](docs/usage.md)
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
