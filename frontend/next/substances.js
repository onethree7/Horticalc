// What a product is made of, in words. The catalog names stay as they are, because recipes refer to them.
// Every language is searched, whatever the interface is set to. The first word of a language is the one shown.
// Only substances the maker declares belong here, never a guess from the contents.
import { fold, matchesAll } from "./search.js";

export const SUBSTANCES = [
  { products: ["5Ca(NO₃)₂·NH₄NO₃·10H₂O", "Yara Tera CALCINIT", "Haifa Cal GG Calciumnitrat 15,5% N, 26,5% CaO"],
    de: "Calciumnitrat, Kalksalpeter, Kalziumnitrat, Düngerqualität", en: "Calcium nitrate, fertilizer grade", nl: "Calciumnitraat, kalksalpeter", es: "Nitrato de calcio, nitrato cálcico", zh: "硝酸钙, 农用硝酸钙" },
  { products: ["Ca(NO₃)₂·4H₂O"],
    de: "Calciumnitrat-Tetrahydrat, Kalziumnitrat, Laborqualität", en: "Calcium nitrate tetrahydrate, lab grade", nl: "Calciumnitraat-tetrahydraat", es: "Nitrato de calcio tetrahidratado, nitrato cálcico", zh: "四水硝酸钙" },
  { products: ["CaCl₂·2H₂O"],
    de: "Calciumchlorid-Dihydrat, Kalziumchlorid", en: "Calcium chloride dihydrate", nl: "Calciumchloride-dihydraat", es: "Cloruro de calcio dihidratado, cloruro cálcico", zh: "二水氯化钙" },
  { products: ["CaSO₄·2H₂O"],
    de: "Calciumsulfat-Dihydrat, Gips, Kalziumsulfat", en: "Calcium sulfate dihydrate, gypsum, calcium sulphate", nl: "Calciumsulfaat-dihydraat, gips", es: "Sulfato de calcio dihidratado, yeso, sulfato cálcico", zh: "二水硫酸钙, 石膏" },
  { products: ["Ca(H₂PO₄)₂·H₂O"],
    de: "Monocalciumphosphat, Calciumdihydrogenphosphat, MCP", en: "Monocalcium phosphate, MCP", nl: "Monocalciumfosfaat", es: "Fosfato monocálcico", zh: "磷酸二氢钙" },
  { products: ["Ca(OH)₂"],
    de: "Calciumhydroxid, Löschkalk, Kalziumhydroxid", en: "Calcium hydroxide, slaked lime, hydrated lime", nl: "Calciumhydroxide, gebluste kalk", es: "Hidróxido de calcio, cal apagada", zh: "氢氧化钙, 熟石灰" },
  { products: ["Calciumcarbonat CaCO3"],
    de: "Calciumcarbonat, Kalk, Kalziumkarbonat", en: "Calcium carbonate, lime, chalk", nl: "Calciumcarbonaat, kalk", es: "Carbonato de calcio, carbonato cálcico", zh: "碳酸钙" },
  { products: ["KNO₃", "Yara Tera KRISTA K PLUS", "K+S soluNOP NK 13.5 (+46)", "Kaliumnitrat Multi-K RECI 13,5 - 0 - 46,5"],
    de: "Kaliumnitrat, Kalisalpeter, NOP", en: "Potassium nitrate, saltpetre, saltpeter, nitrate of potash", nl: "Kaliumnitraat, kalisalpeter", es: "Nitrato de potasio, nitrato potásico", zh: "硝酸钾" },
  { products: ["K₂SO₄", "Yara Tera KRISTA SOP", "K+S soluSOP 52 Kaliumsulfat 52 (+54)", "Haifa SOP Bio Kaliumsulfat wasserlöslich 0-0-52", "Kalisop Kaliumsulfat granuliert 50 (+53.9)"],
    de: "Kaliumsulfat, SOP", en: "Potassium sulfate, potassium sulphate, sulfate of potash", nl: "Kaliumsulfaat", es: "Sulfato de potasio, sulfato potásico", zh: "硫酸钾" },
  { products: ["KH₂PO₄", "K+S soluMKP PK 51,5-34", "Haifa Monokaliumphosphat MKP"],
    de: "Monokaliumphosphat, Kaliumdihydrogenphosphat, MKP", en: "Monopotassium phosphate, potassium dihydrogen phosphate", nl: "Monokaliumfosfaat", es: "Fosfato monopotásico", zh: "磷酸二氢钾" },
  { products: ["K₂HPO₄"],
    de: "Dikaliumphosphat, Dikaliumhydrogenphosphat, DKP", en: "Dipotassium phosphate, dipotassium hydrogen phosphate", nl: "Dikaliumfosfaat", es: "Fosfato dipotásico", zh: "磷酸氢二钾" },
  { products: ["KCl", "K+S soluMOP Kaliumchlorid 60"],
    de: "Kaliumchlorid, MOP", en: "Potassium chloride, muriate of potash", nl: "Kaliumchloride", es: "Cloruro de potasio, cloruro potásico", zh: "氯化钾" },
  { products: ["KHCO₃"],
    de: "Kaliumhydrogencarbonat, Kaliumbicarbonat, Kaliumbikarbonat", en: "Potassium bicarbonate, potassium hydrogen carbonate", nl: "Kaliumbicarbonaat, kaliumwaterstofcarbonaat", es: "Bicarbonato de potasio, bicarbonato potásico", zh: "碳酸氢钾" },
  { products: ["Kaliumcarbonat K2CO3 100%rein"],
    de: "Kaliumcarbonat, Pottasche, Kaliumkarbonat", en: "Potassium carbonate, potash", nl: "Kaliumcarbonaat, potas", es: "Carbonato de potasio, carbonato potásico", zh: "碳酸钾" },
  { products: ["KOH"],
    de: "Kaliumhydroxid, Ätzkali, Kalilauge", en: "Potassium hydroxide, caustic potash", nl: "Kaliumhydroxide, kaliloog", es: "Hidróxido de potasio, potasa cáustica", zh: "氢氧化钾" },
  { products: ["S3 Kaliwasser 28 Be"],
    de: "Kaliumsilikat, Kaliwasserglas", en: "Potassium silicate, water glass", nl: "Kaliumsilicaat, kaliwaterglas", es: "Silicato de potasio, silicato potásico", zh: "硅酸钾" },
  { products: ["MgSO₄·7H₂O", "K+S EPSO Top Bittersalz 16-39"],
    de: "Magnesiumsulfat-Heptahydrat, Bittersalz", en: "Magnesium sulfate heptahydrate, Epsom salt, magnesium sulphate", nl: "Magnesiumsulfaat-heptahydraat, bitterzout", es: "Sulfato de magnesio heptahidratado, sal de Epsom, sulfato magnésico", zh: "七水硫酸镁, 泻盐" },
  { products: ["MgSO₄·H₂O"],
    de: "Magnesiumsulfat-Monohydrat, Kieserit", en: "Magnesium sulfate monohydrate, kieserite, magnesium sulphate", nl: "Magnesiumsulfaat-monohydraat, kieseriet", es: "Sulfato de magnesio monohidratado, kieserita, sulfato magnésico", zh: "一水硫酸镁, 硫镁矾" },
  { products: ["Mg(NO₃)₂·6H₂O", "Yara Tera KRISTA MAG", "Yara Magnitra-L Magnesiumnitrat", "Haifa MAG Magnesiumnitrat 11-0-0+16MgO"],
    de: "Magnesiumnitrat", en: "Magnesium nitrate", nl: "Magnesiumnitraat", es: "Nitrato de magnesio, nitrato magnésico", zh: "硝酸镁" },
  { products: ["MgCl₂·6H₂O"],
    de: "Magnesiumchlorid-Hexahydrat", en: "Magnesium chloride hexahydrate", nl: "Magnesiumchloride-hexahydraat", es: "Cloruro de magnesio hexahidratado, cloruro magnésico", zh: "六水氯化镁" },
  { products: ["Magnesiumcarbonat MgCO3 100%rein"],
    de: "Magnesiumcarbonat, Magnesiumkarbonat", en: "Magnesium carbonate", nl: "Magnesiumcarbonaat", es: "Carbonato de magnesio, carbonato magnésico", zh: "碳酸镁" },
  { products: ["(NH₄)₂SO₄"],
    de: "Ammoniumsulfat, SSA", en: "Ammonium sulfate, ammonium sulphate, sulfate of ammonia", nl: "Ammoniumsulfaat", es: "Sulfato de amonio, sulfato amónico", zh: "硫酸铵" },
  { products: ["NH₄NO₃"],
    de: "Ammoniumnitrat, Ammonsalpeter", en: "Ammonium nitrate", nl: "Ammoniumnitraat", es: "Nitrato de amonio, nitrato amónico", zh: "硝酸铵" },
  { products: ["NH₄H₂PO₄", "Yara Tera KRISTA MAP", "K+S soluMAP NP 12+61", "Haifa MAP Monoammoniumphosphat MAP 12-61-0"],
    de: "Monoammoniumphosphat, Ammoniumdihydrogenphosphat, MAP", en: "Monoammonium phosphate, ammonium dihydrogen phosphate", nl: "Monoammoniumfosfaat", es: "Fosfato monoamónico", zh: "磷酸二氢铵, 磷酸一铵" },
  { products: ["(NH₄)₂HPO₄"],
    de: "Diammoniumphosphat, Diammoniumhydrogenphosphat, DAP", en: "Diammonium phosphate, diammonium hydrogen phosphate", nl: "Diammoniumfosfaat", es: "Fosfato diamónico", zh: "磷酸氢二铵, 磷酸二铵" },
  { products: ["NH₄Cl"],
    de: "Ammoniumchlorid, Salmiak", en: "Ammonium chloride, sal ammoniac", nl: "Ammoniumchloride, salmiak", es: "Cloruro de amonio, cloruro amónico", zh: "氯化铵" },
  { products: ["CO(NH₂)₂"],
    de: "Harnstoff, Carbamid", en: "Urea, carbamide", nl: "Ureum", es: "Urea", zh: "尿素" },
  { products: ["Harnstoffphosphat 17-44-0"],
    de: "Harnstoffphosphat", en: "Urea phosphate", nl: "Ureumfosfaat", es: "Fosfato de urea", zh: "磷酸脲" },
  { products: ["NaCl"],
    de: "Natriumchlorid, Kochsalz, Speisesalz", en: "Sodium chloride, table salt", nl: "Natriumchloride, keukenzout", es: "Cloruro de sodio, sal común", zh: "氯化钠, 食盐" },
  { products: ["Natriumcarbonat Na2CO3 100%rein"],
    de: "Natriumcarbonat, Soda, Natriumkarbonat", en: "Sodium carbonate, soda ash", nl: "Natriumcarbonaat, soda", es: "Carbonato de sodio, sosa", zh: "碳酸钠, 纯碱" },
  { products: ["FeSO₄·7H₂O"],
    de: "Eisensulfat-Heptahydrat, Eisen(II)-sulfat, Eisenvitriol", en: "Iron sulfate heptahydrate, ferrous sulfate, iron sulphate, ferrous sulphate", nl: "IJzersulfaat-heptahydraat", es: "Sulfato de hierro heptahidratado, sulfato ferroso", zh: "七水硫酸亚铁" },
  { products: ["Biolchim Eisenchelat Fe EDTA 13%", "Compo Blattgrün-Turbo Eisenchelat Fe-EDTA 13%", "Compo Fetrilon 13"],
    de: "Eisenchelat Fe-EDTA", en: "Iron chelate Fe-EDTA", nl: "IJzerchelaat Fe-EDTA", es: "Quelato de hierro Fe-EDTA", zh: "螯合铁 Fe-EDTA" },
  { products: ["Haifa Top Iron S Fe-DTPA 11%"],
    de: "Eisenchelat Fe-DTPA", en: "Iron chelate Fe-DTPA", nl: "IJzerchelaat Fe-DTPA", es: "Quelato de hierro Fe-DTPA", zh: "螯合铁 Fe-DTPA" },
  { products: ["Biolchim Eisenchelat Fe EDDHA 6%", "Compo Basafer Plus"],
    de: "Eisenchelat Fe-EDDHA", en: "Iron chelate Fe-EDDHA", nl: "IJzerchelaat Fe-EDDHA", es: "Quelato de hierro Fe-EDDHA", zh: "螯合铁 Fe-EDDHA" },
  { products: ["Yara Tera TENSO IRON 58"],
    de: "Eisenchelat Fe-HBED/EDDHMA", en: "Iron chelate Fe-HBED/EDDHMA", nl: "IJzerchelaat Fe-HBED/EDDHMA", es: "Quelato de hierro Fe-HBED/EDDHMA", zh: "螯合铁 Fe-HBED/EDDHMA" },
  { products: ["MnSO₄·H₂O"],
    de: "Mangansulfat-Monohydrat", en: "Manganese sulfate monohydrate, manganese sulphate", nl: "Mangaansulfaat-monohydraat", es: "Sulfato de manganeso monohidratado", zh: "一水硫酸锰" },
  { products: ["MnCl₂·4H₂O"],
    de: "Manganchlorid-Tetrahydrat", en: "Manganese chloride tetrahydrate", nl: "Mangaanchloride-tetrahydraat", es: "Cloruro de manganeso tetrahidratado", zh: "四水氯化锰" },
  { products: ["Phygenera Mn-EDTA 13%", "Biolchim Manganchelat Mn EDTA 13%"],
    de: "Manganchelat Mn-EDTA", en: "Manganese chelate Mn-EDTA", nl: "Mangaanchelaat Mn-EDTA", es: "Quelato de manganeso Mn-EDTA", zh: "螯合锰 Mn-EDTA" },
  { products: ["ZnSO₄·7H₂O"],
    de: "Zinksulfat-Heptahydrat, Zinkvitriol", en: "Zinc sulfate heptahydrate, zinc sulphate", nl: "Zinksulfaat-heptahydraat", es: "Sulfato de zinc heptahidratado, sulfato de cinc", zh: "七水硫酸锌" },
  { products: ["ZnSO₄·H₂O"],
    de: "Zinksulfat-Monohydrat", en: "Zinc sulfate monohydrate, zinc sulphate", nl: "Zinksulfaat-monohydraat", es: "Sulfato de zinc monohidratado, sulfato de cinc", zh: "一水硫酸锌" },
  { products: ["ZnCl₂"],
    de: "Zinkchlorid", en: "Zinc chloride", nl: "Zinkchloride", es: "Cloruro de zinc, cloruro de cinc", zh: "氯化锌" },
  { products: ["Phygenera Zn-EDTA 14.5%", "Biolchim Zinkchelat Zn EDTA 15%"],
    de: "Zinkchelat Zn-EDTA", en: "Zinc chelate Zn-EDTA", nl: "Zinkchelaat Zn-EDTA", es: "Quelato de zinc Zn-EDTA", zh: "螯合锌 Zn-EDTA" },
  { products: ["CuSO₄·5H₂O"],
    de: "Kupfersulfat-Pentahydrat, Kupfervitriol", en: "Copper sulfate pentahydrate, copper sulphate, blue vitriol", nl: "Kopersulfaat-pentahydraat", es: "Sulfato de cobre pentahidratado", zh: "五水硫酸铜, 胆矾" },
  { products: ["CuCl₂·2H₂O"],
    de: "Kupferchlorid-Dihydrat", en: "Copper chloride dihydrate", nl: "Koperchloride-dihydraat", es: "Cloruro de cobre dihidratado", zh: "二水氯化铜" },
  { products: ["Phygenera Cu-EDTA 15%", "Biolchim Kupferchelat Cu EDTA 15%"],
    de: "Kupferchelat Cu-EDTA", en: "Copper chelate Cu-EDTA", nl: "Koperchelaat Cu-EDTA", es: "Quelato de cobre Cu-EDTA", zh: "螯合铜 Cu-EDTA" },
  { products: ["H₃BO₃"],
    de: "Borsäure", en: "Boric acid", nl: "Boorzuur", es: "Ácido bórico", zh: "硼酸" },
  { products: ["Na₂B₄O₇·10H₂O"],
    de: "Borax, Natriumtetraborat-Decahydrat", en: "Borax, sodium tetraborate decahydrate", nl: "Borax, natriumtetraboraat", es: "Bórax, tetraborato de sodio", zh: "硼砂" },
  { products: ["Na₂MoO₄·2H₂O", "Phygenera Natriummolybdat-Dihydrat 39.65%"],
    de: "Natriummolybdat-Dihydrat", en: "Sodium molybdate dihydrate", nl: "Natriummolybdaat-dihydraat", es: "Molibdato de sodio dihidratado", zh: "二水钼酸钠" },
  { products: ["(NH₄)₆Mo₇O₂₄·4H₂O"],
    de: "Ammoniummolybdat, Ammoniumheptamolybdat-Tetrahydrat", en: "Ammonium molybdate, ammonium heptamolybdate tetrahydrate", nl: "Ammoniummolybdaat", es: "Molibdato de amonio", zh: "钼酸铵" },
  { products: ["Green House Feeding Ca-EDTA"],
    de: "Calciumchelat Ca-EDTA", en: "Calcium chelate Ca-EDTA", nl: "Calciumchelaat Ca-EDTA", es: "Quelato de calcio Ca-EDTA", zh: "螯合钙 Ca-EDTA" },
  { products: ["Salpetersäure 5%", "Salpetersäure 38%", "Salpetersäure 65%"],
    de: "Salpetersäure, HNO3", en: "Nitric acid", nl: "Salpeterzuur", es: "Ácido nítrico", zh: "硝酸" },
  { products: ["Phosphorsäure 15%", "Phosphorsäure 85%"],
    de: "Phosphorsäure, H3PO4", en: "Phosphoric acid", nl: "Fosforzuur", es: "Ácido fosfórico", zh: "磷酸" },
  { products: ["Schwefelsäure 20%", "Schwefelsäure 96%"],
    de: "Schwefelsäure, H2SO4", en: "Sulfuric acid, sulphuric acid", nl: "Zwavelzuur", es: "Ácido sulfúrico", zh: "硫酸" },
  { products: ["Salzsäure 37%"],
    de: "Salzsäure, HCl", en: "Hydrochloric acid, muriatic acid", nl: "Zoutzuur", es: "Ácido clorhídrico", zh: "盐酸" },
];

export const LANGUAGES = ["de", "en", "nl", "es", "zh"];
const byProduct = new Map(SUBSTANCES.flatMap((substance) => {
  const words = LANGUAGES.map((language) => substance[language]).join(" ");
  return substance.products.map((name) => [name.trim(), { substance, words }]);
}));

/** A product is found by its name and by the common names of its substance. */
export const matchesProduct = (name, query) => matchesAll(`${name} ${byProduct.get(name.trim())?.words ?? ""}`, query);

/** The exact name first, then products with the words in their own name, then those known by another name. */
export function byName(query) {
  const rank = ({ name }) => (fold(name).trim() === fold(query).trim() ? 0 : matchesAll(name, query) ? 1 : 2);
  return (left, right) => rank(left) - rank(right);
}

/** The common name in one language, or nothing when the product name already says it. */
export function substanceName(name, language) {
  const { substance } = byProduct.get(name.trim()) ?? {};
  const label = substance?.[language]?.split(", ")[0] ?? "";
  return fold(name).includes(fold(label)) ? "" : label;
}

/** Formulas such as KNO₃ never have two small letters in a row, brand names do. */
export const isFormula = (name) => !/[a-zà-ÿ]{2}/.test(name);
