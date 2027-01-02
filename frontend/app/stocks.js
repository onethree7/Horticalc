import { buildAlignedRows, buildDoseTable } from "./formatting.js";

const instructionKeys = ["stock.waterAssumption", "stock.prepare", "stock.store", "stock.dilute", "stock.smallBatch"];
const readingSources = [
  { name: "Science in Hydroponics", url: "https://scienceinhydroponics.com/2017/09/five-things-you-should-know-when-mixing-your-own-hydroponic-liquid-nutrients.html" },
  { name: "Frontiers in Agronomy", url: "https://www.frontiersin.org/journals/agronomy/articles/10.3389/fagro.2026.1823187/full" },
];

function findingMessage(finding, t) {
  return finding.code === "pair_risk"
    ? finding.risks.map((risk) => t(`stock.risk.${risk}`)).join(" ") : t(`stock.finding.${finding.code}`);
}

function stockVolumeValue(liters, units) {
  if (liters === null) return "";
  const value = liters / units.getVolumeUnitDefinition().liters_per_unit;
  const formatted = units.formatVolumeValue(value);
  return Number(formatted) === 0 && value !== 0 ? value.toExponential(4) : formatted;
}

function volume(liters, units) {
  return `${stockVolumeValue(liters, units)} ${units.getVolumeUnitDefinition().symbol}`;
}

function batchDose(plan, t) {
  return plan.tanks.map((tank) => `${Number(tank.dose_ml.toPrecision(6))} mL ${tank.id}`).join(" + ") || t("stock.separate");
}

export function buildStockClipboardText(plan, t, units) {
  if (!plan?.exportable) return "";
  const lines = [t("stock.title"), t("stock.context", { volume: volume(plan.liters, units) })];
  for (const tank of plan.tanks) {
    lines.push("", t("stock.tankTitle", { tank: tank.id, volume: volume(tank.liters, units), factor: tank.factor }));
    lines.push(...buildAlignedRows(null, [
      [t("stock.doseLabel"), `${Number(tank.dose_ml_per_l.toPrecision(6))} mL/L`],
      [t("stock.capacityLabel"), volume(tank.capacity_liters, units)],
    ], [1]));
    lines.push("", ...buildDoseTable(
      tank.ingredients.map(({ name, stock_amount }) => ({ name, grams: stock_amount })), { t, units },
    ));
  }
  lines.push("", t("stock.batchDose", { dose: batchDose(plan, t), volume: volume(plan.liters, units) }));
  const separate = plan.ingredients.filter((item) => item.assignment === "separate");
  if (separate.length) {
    lines.push("", t("stock.separate"), ...buildDoseTable(
      separate.map(({ name, recipe_amount }) => ({ name, grams: recipe_amount })), { t, units },
    ));
  }
  lines.push("", t("stock.instructions"), ...instructionKeys.map((key) => `- ${t(key)}`), "", t("stock.guidance"));
  if (plan.findings.length) {
    lines.push("", t("stock.checks"));
    plan.findings.forEach((item) => lines.push(
      "", `${t(`stock.${item.severity}`)}${item.tank ? `: ${item.tank}` : ""}`,
      ...item.materials.map((name) => `- ${name}`), findingMessage(item, t),
    ));
  }
  lines.push("", t("stock.reading"), ...readingSources.map(({ name, url }) => `${name}: ${url}`));
  return lines.join("\n");
}
