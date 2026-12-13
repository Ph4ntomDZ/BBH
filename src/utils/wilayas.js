const { safeNum } = require('./validate');
const TIER_FEES = [400, 500, 700, 900, 1200];

const RAW_WILAYAS =
  "Adrar|3,Chlef|2,Laghouat|3,Oum El Bouaghi|2,Batna|2,Béjaïa|2,Biskra|3,Béchar|4,Blida|1,Bouira|2,Tamanrasset|4,Tébessa|3,Tlemcen|2,Tiaret|2,Tizi Ouzou|1,Alger|0,Djelfa|3,Jijel|2,Sétif|2,Saïda|2,Skikda|2,Sidi Bel Abbès|2,Annaba|2,Guelma|2,Constantine|2,Médéa|1,Mostaganem|2,M’Sila|2,Mascara|2,Ouargla|3,Oran|2,El Bayadh|3,Illizi|4,Bordj Bou Arréridj|2,Boumerdès|1,El Tarf|2,Tindouf|4,Tissemsilt|2,El Oued|3,Khenchela|3,Souk Ahras|2,Tipaza|1,Mila|2,Aïn Defla|2,Naâma|3,Aïn Témouchent|2,Ghardaïa|3,Relizane|2,Timimoun|4,Bordj Badji Mokhtar|4,Ouled Djellal|3,Béni Abbès|4,In Salah|4,In Guezzam|4,Touggourt|3,Djanet|4,El M’Ghair|3,El Meniaa|3";

const DEFAULT_WILAYAS = RAW_WILAYAS.split(',').map((entry, idx) => {
  const [name, tier] = entry.split('|');
  const code = idx + 1;
  return {
    code,
    name,
    label: `${code} - ${name}`,
    fee: TIER_FEES[Number(tier)] ?? 700,
  };
});

function getWilayasFromDb(db) {
  const row = db.prepare("SELECT setting_value FROM settings WHERE setting_key = 'wilaya_fees'").get();
  let customFees = null;
  if (row) {
    try {
      customFees = JSON.parse(row.setting_value);
    } catch {
      customFees = null;
    }
  }
  return DEFAULT_WILAYAS.map((w) => {
    const custom = customFees && customFees[String(w.code)];
    const fee = Number.isInteger(custom) && custom >= 0 ? custom : w.fee;
    return { ...w, fee };
  });
}

function findWilaya(db, codeOrLabel) {
  const list = getWilayasFromDb(db);
  const num = safeNum(codeOrLabel);
  if (Number.isInteger(num) && num >= 1 && num <= 58) {
    return list.find((w) => w.code === num) || null;
  }
  if (typeof codeOrLabel === 'string') {
    const clean = codeOrLabel.trim().toLowerCase();
    return list.find((w) => w.label.toLowerCase() === clean || w.name.toLowerCase() === clean) || null;
  }
  return null;
}

module.exports = {
  DEFAULT_WILAYAS,
  getWilayasFromDb,
  findWilaya,
};
