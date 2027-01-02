export const DEFAULT_LITERS = 10;
export const DEFAULT_VOLUME_UNIT = "liter";
export const DEFAULT_SOLID_DOSE_UNIT = "gram";
export const DEFAULT_LIQUID_DOSE_UNIT = "milliliter";
export const FALLBACK_UI_SCALES = [75, 80, 90, 100, 110, 125, 150];

export const FALLBACK_VOLUME_UNITS = [
  { key: "liter", label: "Liter", symbol: "L", liters_per_unit: 1 },
  { key: "us_gallon", label: "US gallon", symbol: "US gal", liters_per_unit: 3.785411784 },
  { key: "imperial_gallon", label: "Imperial gallon", symbol: "Imp gal", liters_per_unit: 4.54609 },
  { key: "cubic_meter", label: "Cubic meter", symbol: "m³", liters_per_unit: 1000 },
];

export const FALLBACK_MASS_UNITS = [
  { key: "gram", label: "Gram", symbol: "g", grams_per_unit: 1 },
  { key: "kilogram", label: "Kilogram", symbol: "kg", grams_per_unit: 1000 },
  { key: "ounce", label: "Ounce", symbol: "oz", grams_per_unit: 28.349523125 },
  { key: "pound", label: "Pound", symbol: "lb", grams_per_unit: 453.59237 },
];

export const FALLBACK_LIQUID_VOLUME_UNITS = [
  { key: "milliliter", label: "Milliliter", symbol: "mL", milliliters_per_unit: 1 },
  { key: "liter", label: "Liter", symbol: "L", milliliters_per_unit: 1000 },
  { key: "us_fluid_ounce", label: "US fluid ounce", symbol: "US fl oz", milliliters_per_unit: 29.5735295625 },
  { key: "imperial_fluid_ounce", label: "Imperial fluid ounce", symbol: "Imp fl oz", milliliters_per_unit: 28.4130625 },
];

export const NUTRIENT_FORMATTER = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
  useGrouping: false,
});

/** The order of a copied mix. */
export const ELEMENT_ORDER = [
  "N_total", "P", "K", "Ca", "Mg", "S", "Fe", "Mn", "Cu", "Zn", "B", "Mo", "Si", "Na", "Cl", "HCO3",
];
