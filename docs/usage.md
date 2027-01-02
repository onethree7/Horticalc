# Using Horticalc

Horticalc opens as a native desktop application.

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

The settings button beside **Follow changes** selects the Solver model. It also
lists elements that older targets or settings leave out, so that they can be
taken back in.
**Automatic** needs no further settings. **Precision** adds priorities, a scale
step and a limit for NH4-N; **NNLS + tuning** offers manual tuning. The models
are described in [Solver](solver.md).

## Open and save

**Open** lists recipes, targets and Solver runs. A star keeps an entry at the
top and protects a Solver run from being deleted with older ones. **Save** stores
the mix as a recipe, or its targets, optionally with products, held doses, batch,
water and Solver settings. Edited water values have to be saved as a water
analysis first.

A recipe keeps its stock preparation together with the water analysis it was
made for. Manufacturer recipes name their source program, market or version and
phase; set your own water before using one with the neutral default water.
Sources are described in [Manufacturer imports](data-formats.md#manufacturer-imports).
Your own recipes and targets can be deleted. Deleting one that replaces a
shipped entry brings the shipped one back.

Solver runs are kept up to the number in **Settings**. Starred runs do not count
towards it. `0` stops recording and deletes all runs without a star.

## Water

Select the water in the top bar to load, edit or save an analysis. Values
describe the water before it is mixed with RO water. **RO share** is the
percentage of the batch that counts as mineral-free. The lower part converts
hardness, carbonate or sulfur from a report and shows what the water brings to
the finished batch. Saved analyses hold their phosphorus as P; separately
entered P and PO4 values add together.

## Stock

**Stock solutions** plans concentrates from the current mix and follows its
changes. Set bottle size and strength per tank and choose the tank of each
product, or **Direct** for an addition to the final batch. Check the notes on
mixing risks against the product instructions; calculated amounts do not confirm
storage stability. **Copy plan** is available once every product has a tank and
each tank holds enough for the batch.

Prepare all stocks with RO or distilled water, modelled as mineral-free. Dissolve
each product according to its instructions, then make up to the finished bottle
size. Dose the stocks separately into well-mixed water and do not pour the
concentrates together. Changing the batch volume changes the dose of each stock,
not its strength. A product that changed in the catalog since its tank was chosen
has to be confirmed before the plan can be copied. The plan does not track
bottles already mixed.

## Catalog

**List** opens one product at a time. **Table** edits many at once: contents are
percentages, Enter moves down, and cells copied from a spreadsheet can be pasted.
Changed cells are highlighted and nothing is stored before **Save changes**.
Changes are written as user overrides, so the shipped catalogue is not modified.
CSV and API compositions are mass fractions, `0.14` for 14%. A liquid product uses
its weight factor as density. **Solver limit per litre** limits the dose the Solver
may choose; empty means unlimited, `0` leaves only held doses.

## Settings

Settings hold language, appearance, interface size, units and the number of
Solver runs to keep. In the desktop window, `Ctrl`+`+`, `Ctrl`+`-` and `Ctrl`
with the mouse wheel change the interface size; `Ctrl`+`0` returns to 100%.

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
