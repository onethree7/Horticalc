const CACO3_MG_PER_L_PER_DKH = 17.848;

// Mirrors normalize_water_profile in src/horticalc/core.py for values in mg/L.
export function resolveWaterHelpers(values, massFor) {
  const amount = (key) => Number(values[key]) || 0;
  const convert = (mgPerL, target, source, factor = 1) => {
    const targetMass = massFor(target);
    const sourceMass = massFor(source);
    return targetMass && sourceMass ? (mgPerL * targetMass * factor) / sourceMass : 0;
  };
  const resolved = { ...values };

  const carbonate = convert(amount("CO3"), "HCO3", "CO3", 2);
  if (carbonate > 0) {
    resolved.HCO3 = amount("HCO3") + carbonate;
    resolved.CO3 = 0;
  }
  // CaCO3 and KH each state the total alkalinity, including HCO3 and CO3.
  const hardness = amount("CaCO3") || amount("KH") * CACO3_MG_PER_L_PER_DKH;
  const alkalinity = convert(hardness, "HCO3", "CaCO3", 2);
  if (alkalinity > 0) Object.assign(resolved, { HCO3: alkalinity, CO3: 0, CaCO3: 0, KH: 0 });

  // S and SO4 state the same sulfate; normalized profiles contain both.
  const sulfate = convert(amount("S"), "SO4", "S");
  if (sulfate > 0) Object.assign(resolved, { SO4: sulfate, S: 0 });
  return resolved;
}
