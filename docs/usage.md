# Using Horticalc

Horticalc opens as a native desktop application. The interface used up to 0.7 is
still included as the [classic interface](#classic-interface) and uses the same
catalogue, recipes, targets, water analyses and Solver runs. Open it at the
bottom of **Settings**; its **Configuration** leads back.

On the first start a welcome window explains the idea and links to the
[guide](https://docs.horticalc.com/), which shows the interface in pictures. The
guide stays available in the top bar and in **Settings**.

## Mix

**Mix** holds fertilizers on one side and nutrients on the other.

1. Set the batch volume and the water in the bar at the top.
2. Add products. The field lists the ones you use most, and **Browse** compares
   all declared contents and filters by nutrient or brand. Common names such as
   "calcium nitrate" or "Epsom salt" work in every language and also find the
   brands made of that substance.
3. Enter doses, or enter nutrient targets in mg/L and choose **Solve doses**.

With targets set, a dose you type or change with the plus and minus buttons is
held, shown by a closed lock. The Solver sets the remaining doses. Clear the
checkbox of a product to leave it out without removing it. **Follow changes**
solves again after every edit; only **Solve doses** adds a run to the history.

Every bar ends at the target of its nutrient. Beyond it the scale is compressed,
and from twice the target the difference is shown as a factor. Main nutrients
count as on target within 3 %, trace elements have more room. Hover a bar to see
what comes from the water and from each product, and a difference to see its
limit. Select **Off by** to switch between percent and mg/L. Select a nutrient
symbol to find products that contain it.

**Use as targets** turns the values of the current mix into targets, for example
to rebuild a product line with other fertilizers. **Details** shows the ion
balance, EC, ratios of your choice and oxide forms. **Copy** puts the mix on the
clipboard as text.

**New** starts an empty mix and keeps the water and batch volume. **Undo** takes
back up to 100 edits.

### Solver settings

The settings button beside **Follow changes** selects the Solver model.
**Automatic** needs no further settings. **Precision** adds priorities, a scale
step and a limit for NH4-N; **NNLS + tuning** offers manual tuning. The models
are described in [Solver](solver.md).

## Open and save

**Open** lists recipes, targets and Solver runs. A star keeps an entry at the
top and protects a Solver run from being deleted with older ones. **Save** stores
the mix as a recipe, or its targets, optionally with products, held doses, batch,
water and Solver settings. Edited water values have to be saved as a water
analysis first.

## Water

Select the water in the top bar to load, edit or save an analysis. Values
describe the water before it is mixed with RO water. **RO share** is the
percentage of the batch that counts as mineral-free. The lower part converts
hardness, carbonate or sulfur from a report and shows what the water brings to
the finished batch.

## Stock

**Stock solutions** plans concentrates from the current mix and follows its
changes. Set bottle size and strength per tank and choose the tank of each
product, or **Direct** for an addition to the final batch. Check the notes on
mixing risks against the product instructions; calculated amounts do not confirm
storage stability. **Copy plan** is available once every product has a tank and
each tank holds enough for the batch.

## Catalog

**List** opens one product at a time. **Table** edits many at once: contents are
percentages, Enter moves down, and cells copied from a spreadsheet can be pasted.
Changed cells are highlighted and nothing is stored before **Save changes**.
Changes are written as user overrides, so the shipped catalogue is not modified.

## Settings

Settings hold language, appearance, interface size, units and the number of
Solver runs to keep. In the desktop window, `Ctrl`+`+`, `Ctrl`+`-` and `Ctrl`
with the mouse wheel change the interface size; `Ctrl`+`0` returns to 100%.
Language and interface size are shared with the classic interface. Appearance is
separate from its themes.

## Classic interface

Calculator, Solver, water analysis, fertilizer editing and stock preparation
share the same batch volume, water, fertilizer catalogue, units, and saved
profiles.

### Calculator

Use **Calculator** when fertilizer doses are already known.

1. Set the batch volume in **Configuration**.
2. Choose a water profile or enter the water analysis.
3. Add fertilizer components and their doses.
4. Select **Calculate**.

The fertilizer field searches the complete catalogue name as you type, so a
product fragment such as `haka`, `313`, or `special` works without knowing the
manufacturer. Select a component row and use minus to remove that exact row;
plus adds and selects a new row.

The result separates fertilizer and water contributions and reports elemental
and oxide concentrations, ions, ion balance, EC, and NPK ratios. Changing a
display unit converts the visible quantity without changing the stored batch or
dose. The sidebar shows nitrate, ammonium and urea shares as **NO3:NH4:UR
(%)**, calculated from their nitrogen contributions.

**Copy to clipboard** always includes nitrate-N, ammonium-N and urea-N below
nitrogen total, even when those columns are collapsed on screen. The export ends
with the ratios shown in the sidebar.

Batch-volume changes scale doses without rounding the stored quantities.
Display formatting does not limit the precision of small trace doses.

Saved calculator recipes contain their batch, fertilizer doses, water profile,
RO-water proportion, urea setting, optional solver configuration, and any stock
preparation settings. The star
beside the recipe selector marks favorites and moves them to the top of the
list without changing their files.

Manufacturer recipes identify their source program, market/version and phase.
Separate entries retain substrate choices and printed dose-range endpoints.
Set your water analysis before using a recipe with the neutral default water.
Sources and remaining imports are described in
[Manufacturer imports](data-formats.md#manufacturer-imports).

### Stock solutions

Calculate a recipe, then open **Stock solutions** in the main menu directly
below **Calculator**. Without a calculated recipe, preparation shows a prompt
to calculate one first. The **Make stock solutions** action on a
current Solver result transfers its recipe to Calculator and opens preparation.
**Back to recipe** returns to the normal Calculator tables.

Start with the finished volume of each stock and a concentration factor. The
defaults are 1 L and 100×. At 100×, dose **10 mL of each stock per litre of final
nutrient solution**: A and B together contribute 20 mL/L. The displayed batch
doses include every populated stock. Empty containers are omitted.

Choose **Suggest tank assignments** to fill open assignments from the existing
fertilizer composition, or assign products yourself. Suggestions compare
different products; an existing manufacturer blend stays together. They leave
liquids, products without composition and products that do not fit unresolved.
Existing choices are preserved. Add C if useful, or choose a separate addition
to the final batch. At least one container must remain. All ingredients need
an assignment and each populated container must hold enough stock for the batch
before copying. Changed product data require explicit review through
**Assignment reviewed**; recalculating alone leaves the finding visible.
Potential mixing risks remain visible after manual assignment;
absence of a finding does not establish compatibility.

Under **Preparation details**, set different volumes or factors per stock.
Prepare all stocks with RO/distilled water, modeled as mineral-free. The water
analysis and its RO proportion still describe the final nutrient batch. For a
complete plan, the nutrient display includes the adjusted water contribution:
stocks displace some batch water, using an additive-volume estimate.
Fertilizer doses are unchanged.

Dissolve each product according to its instructions, then make up to the stated
**finished stock volume**. Dose the stocks separately into well-mixed water and
make up to the **final batch volume**. Do not pour concentrates together. Follow
product-specific preparation and storage instructions, particularly for
silicates and chelates. A small trial under the intended storage conditions is
useful; initial clarity does not establish shelf stability.

Check assignments and preparation conditions against the product instructions.
Calculated amounts do not confirm storage stability. **Stock solutions and
fertilizer compatibility** opens the Science in Hydroponics article and the
Frontiers in Agronomy review in the external browser from the desktop app.
When using the UI in a browser, allow popups to open both articles.
Use **Copy to clipboard** for aligned fertilizer tables per stock, with an
explicit concentration factor, dosing rate, yield and doses for the current
batch. Preparation and review notes follow the tables. The stock export omits
the batch-water analysis and RO proportion. Ordinary text selection
over the stock panel copies plain text instead of hidden HTML form options.

Save through the existing recipe controls to keep the stock settings and source
water analysis. A saved stock-bearing recipe restores that water snapshot,
including unsaved analysis edits. Changing the batch volume scales recipe doses
and automatically recalculates an open stock view after the recipe calculation.
Stock volumes and concentration factors stay as configured: doubling the batch
doubles its stock dose, while the amounts for a fixed stock container remain
unchanged. Increase stock volume yourself if the larger batch exceeds its
capacity. Other recipe or preparation edits make the sheet stale; choose
**Update plan** before using or exporting new quantities.
The feature plans preparation; it does not track bottles already mixed.

### Water analysis

Use **Water analysis** to load, edit, and save the water used by Calculator and
Solver. Values describe the source water before reverse-osmosis mixing.

Loaded profiles show their combined phosphorus as P and set PO4 to zero, so
loading or saving a profile does not count the same phosphorus twice. Separately
entered P and PO4 values add together.

A pending load is ignored if a different profile is selected before it finishes.
This also applies to recipe and Solver target-profile loading.

The **RO-water proportion** is the percentage of the final batch modelled as
pure RO water with `0 mg/L` dissolved input. At 25%, Horticalc uses 75% of every
entered source-water concentration.

### Fertilizer editor

Use **Fertilizer editor** to search and edit the effective catalogue. Composition
values are entered as percentages: enter `14` for 14%. CSV and API composition
values remain mass fractions (`0.14` for the same analysis). A liquid product uses
its weight factor as density when converting the displayed volume dose.

Select an editor row and use minus to delete it from the editable list.
The table fills the remaining workspace height at the selected interface scale;
scroll inside it to reach further products while keeping the controls visible.

**Solver max / L** limits the variable dose the Solver may select. An empty
value means unlimited; `0` prevents variable selection while still allowing a
fixed dose. Changes are written as user overrides, so the shipped catalogue is
not modified.

### Solver

Use **Solver** when nutrient targets are known but fertilizer doses are not.

1. Load a target profile or enter elemental targets in `mg/L`.
2. Select the fertilizers the Solver may use.
3. Add fixed amounts for doses that must not change.
4. Choose a solver model and, if needed, its advanced settings.
5. Select **Calculate** and compare target, achieved, and difference values.
6. Apply the result to Calculator or save it as a fertilizer recipe.

**Automatic** is the default model and needs no further settings. **NNLS +
tuning** offers manual tuning. **Precision** is experimental: it
uses the priorities next to each target and can also respect a maximum NH4-N
concentration and the step of your scale under **Advanced**. Their
mathematical behavior is described in [Solver](solver.md).

A target profile normally stores nutrient targets only. Enable **Save/load
Solver setup** to include batch volume, water profile, RO-water proportion,
allowed fertilizers, fixed doses, urea mode, and solver settings. Loading with
the option disabled changes only the targets. Horticalc checks referenced water
and fertilizer names before replacing the current setup.

Changing or scaling targets clears the previous result. Calculate again before
copying, saving, applying, or preparing stocks from the new targets.

The target-profile star is independent of recipe favorites. Delete is available
only for user-saved recipes and target profiles. Deleting a user override of a
shipped profile reveals the shipped profile again.

### Solver history

Successful API Solver runs appear in the collapsible history card. Select a row
to inspect or restore its inputs; restoring does not run the Solver. A star pins
a run above normal history and protects it from retention and the regular clear
action. The history limit counts unpinned runs; setting it to `0` retains pins
but stops normal history recording.

Closing a history dialog or opening another run discards pending responses for
the old dialog. Copy and Restore use the run currently displayed.

### Preferences and languages

Configuration controls volume, solid-dose and liquid-dose display units, theme,
language, UI scale, and Solver-history retention. Use `Ctrl`+`+` and `Ctrl`+`-`
to change the UI scale or `Ctrl`+`0` to return to 100%. `Ctrl` plus the mouse
wheel uses the same scale steps. Horticalc provides German, English, Dutch,
Spanish, and Simplified Chinese UI text. Data keys, element symbols, file
formats, and API fields remain unchanged when the language changes.

Changing language preserves the selected water profile and its analysis.
Preference save failures are reported. Appearance and unit changes remain active
for the session; failed history-limit and favorite changes return to their last
confirmed values.

## Files and backups

Horticalc keeps shipped defaults in `data/` and `recipes/`. Your edits,
preferences, profiles, recipes, and Solver history are stored below `user/`;
logs are stored below `logs/`. These directories sit beside the executable in
a packaged application and below the repository root in development.

Back up `user/` to preserve your work. To test a clean state, close Horticalc,
rename `user/`, and start the application again. Restore the original directory
only while Horticalc is closed.

## Startup problems

- **Unknown publisher on Windows:** obtain the installer from the official
  GitHub release and verify it as described in [Releases](../RELEASE.md).
- **Portable ZIP blocked:** if the original ZIP's **Properties** shows
  **Unblock**, select it before extraction. Files already extracted from a
  blocked ZIP must be deleted and extracted again.
- **Missing desktop renderer:** install WebView2 on Windows or GTK/WebKitGTK on
  Linux using the commands in [README.md](../README.md#system-requirements-and-startup-help).
- **Application folder is not writable:** move the complete portable folder to
  a writable location; do not run it inside an archive or protected system Folders.
- **Unexpected startup failure:** inspect `logs/launcher.log` and include the
  relevant excerpt when reporting the issue.
