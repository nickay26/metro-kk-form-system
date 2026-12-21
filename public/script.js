/* script.js - Metro IT Business College: Application Form Filler
   1. Helpers          2. Form fields <-> data (your field names are the data)    3. Tabs
   4. Students, saving and live updates (server database)    5. Excel templates and downloads
   6. Cell mapping screen */

/* ================= 1. helpers ================= */
const $ = (id) => document.getElementById(id);
const clone = (o) => JSON.parse(JSON.stringify(o));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isO = (x) => x && typeof x === "object";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const getPath = (o, p) => p.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o);
function setPath(o, p, v) { const ks = p.split("."); let a = o; for (const k of ks.slice(0, -1)) { if (!isO(a[k])) a[k] = {}; a = a[k]; } a[ks[ks.length - 1]] = v; }
const colName = (n) => { let s = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const cellRC = (ref) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); return m ? { r: +m[2], c: [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) } : null; };
function saveBlob(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }

/* ================= 2. form fields <-> data =================
   Every input with a name is a field. Fields with data-sync share one value (stored in "basic"), so
   name, nationality, sex, date of birth, email and mobile are typed once and appear on every tab.
   Other fields are stored as  <tab>.<name>, for example  appForm.birthPlace  or  academic.schoolName1. */
let FIELDS = [];
const SECTION_TITLE = {};

function blankSelects() { // filling places are empty by default
  document.querySelectorAll("#admissionForm select").forEach((s) => {
    if (![...s.options].some((o) => o.value === "")) s.insertBefore(new Option("", ""), s.firstChild);
    s.value = "";
  });
}
function labelFor(el) {
  let n = el;
  for (let i = 0; i < 4 && n; i++, n = n.parentElement) {
    const l = n.querySelector && n.querySelector("label");
    if (l) return (l.textContent.replace(/\s+/g, " ").trim() + (/^(Year|Month|Day|YYYY|MM|DD)$/i.test(el.placeholder) ? " " + el.placeholder : "")).trim(); // short hints such as Year / Month / Day tell similar fields apart
  }
  return el.placeholder || el.name;
}
function discoverFields() {
  document.querySelectorAll(".tab-btn").forEach((b) => { SECTION_TITLE[b.id.replace("tab-", "")] = b.textContent.replace(/\s+/g, " ").trim(); });
  FIELDS = [...document.querySelectorAll("#admissionForm [name]")].map((el) => {
    const section = el.closest('[id^="section-"]').id.replace("section-", "");
    return { el, name: el.name, section, shared: !!el.dataset.sync, path: el.dataset.sync ? "basic." + el.dataset.sync : section + "." + el.name,
      label: labelFor(el), options: el.tagName === "SELECT" ? [...el.options].map((o) => o.value).filter(Boolean) : [] };
  });
}
const sources = () => { const seen = new Map(); for (const f of FIELDS) if (!seen.has(f.path)) seen.set(f.path, f); return [...seen.values()]; };
// The Guarantor (Dormitory Pledge + the Pledge of Support's own "Guarantor" section) and the Financial
// Supporter used to be three separate, unsynced field groups, each with its own path. Now they share one
// value under data-sync="guarantor*" (path "basic.guarantor*"), so an Excel cell mapped to one of the
// old paths before that change would otherwise go blank forever - nothing writes to those paths any
// more. This resolves an old path to where that value actually lives now.
const PATH_ALIASES = {
  "dormPledge.dormGuarantorName": "basic.guarantorName", "finStudent.finGuarantorName": "basic.guarantorName", "finSupporter.supporterName": "basic.guarantorName",
  "dormPledge.dormGuarantorRelationship": "basic.guarantorRelationship", "finStudent.finGuarantorRelationship": "basic.guarantorRelationship",
  "dormPledge.dormGuarantorNationality": "basic.guarantorNationality", "finSupporter.supporterNationality": "basic.guarantorNationality",
  "dormPledge.dormGuarantorDOBYear": "basic.guarantorBirthYear", "finSupporter.supporterDOBYear": "basic.guarantorBirthYear",
  "dormPledge.dormGuarantorDOBMonth": "basic.guarantorBirthMonth", "finSupporter.supporterDOBMonth": "basic.guarantorBirthMonth",
  "dormPledge.dormGuarantorDOBDay": "basic.guarantorBirthDay", "finSupporter.supporterDOBDay": "basic.guarantorBirthDay",
  "dormPledge.dormGuarantorAddress": "basic.guarantorAddress", "finStudent.finGuarantorAddress": "basic.guarantorAddress", "finSupporter.supporterAddress": "basic.guarantorAddress",
  "dormPledge.dormGuarantorPhone": "basic.guarantorPhone", "finStudent.finGuarantorPhone": "basic.guarantorPhone", "finSupporter.supporterPhone": "basic.guarantorPhone",
};
const resolvePath = (path) => PATH_ALIASES[path] || path;
const fieldOf = (path) => sources().find((f) => f.path === resolvePath(path));
function bindFields() {
  FIELDS.forEach((f) => {
    if (f.el.readOnly) return;
    const h = () => setField(f.path, f.el.value, f.el);
    f.el.addEventListener("input", h); f.el.addEventListener("change", h);
  });
}
function setField(path, value, from) {
  setPath(D, path, value);
  FIELDS.forEach((x) => {
    if (x.path === path && x.el !== from && x.el.value !== value) {
      x.el.value = value;
      // Mirroring a synced NRC "Region" value onto another copy (e.g. dorm guarantor's region ->
      // financial supporter's region) only sets .value, with no "change" event - so that copy's own
      // paired "Township" dropdown needs rebuilding here too, or its options would stay empty/stale.
      if (x.el.dataset.nrcTownshipTarget) rebuildTownshipOptions($(x.el.dataset.nrcTownshipTarget), x.el.value);
    }
  });
  togglePastEntry(); save(); renderStudents();
}
function fillForm() { // show the current student in the form (a field being typed in is left alone)
  FIELDS.forEach((f) => {
    if (f.el === document.activeElement) return;
    const v = getPath(D, f.path), s = v == null ? "" : String(v);
    if (f.el.value !== s) f.el.value = s;
    // A Myanmar NRC "Region" dropdown rebuilds its paired "Township" dropdown's options before
    // FIELDS reaches that township field below (DOM order puts region before township), so the
    // saved township value has a matching <option> to select onto.
    if (f.el.dataset.nrcTownshipTarget) rebuildTownshipOptions($(f.el.dataset.nrcTownshipTarget), f.el.value);
  });
  togglePastEntry();
}

/* ================= Myanmar NRC picker (Region / Township / Type / Serial No.) =================
   Same region -> township data and dropdown-based entry as School Forms' Notary NRC page, reused
   here so a Myanmar NRC never has to be typed free-hand as one string. */
// Full Myanmar township -> NRC code dataset (all 14 states/regions, 428 townships)
// Source: chuuhtetnaing/myanmar-nrc-format-dataset (MIT/free-to-use), cross-checked against
// Wikipedia and the Myanmar NRC township code reference list.
const MM_TOWNSHIPS = {
  "၁/": [{ my: "ဗမန", en: "BAMANA" }, { my: "ခဖန", en: "KHAPHANA" }, { my: "ဒဖယ", en: "DAPHAYA" }, { my: "ခဘဒ", en: "KHABADA" }, { my: "ဟပန", en: "HAPANA" }, { my: "ဖကန", en: "PHAKANA" }, { my: "ကမန", en: "KAMANA" }, { my: "အဂယ", en: "AHGAYA" }, { my: "ကမတ", en: "KAMATA" }, { my: "ကပတ", en: "KAPATA" }, { my: "ခလဖ", en: "KHALAPHA" }, { my: "လဂန", en: "LAGANA" }, { my: "မခဘ", en: "MAKHABA" }, { my: "မစန", en: "MASANA" }, { my: "မကတ", en: "MAKATA" }, { my: "မညန", en: "MANYANA" }, { my: "မမန", en: "MAMANA" }, { my: "မကန", en: "MAKANA" }, { my: "မလန", en: "MALANA" }, { my: "နမန", en: "NAMANA" }, { my: "ပ၀န", en: "PAWANA" }, { my: "ပနဒ", en: "PANADA" }, { my: "ပတအ", en: "PATAAH" }, { my: "ဆဒန", en: "SADANA" }, { my: "ရဘယ", en: "YABAYA" }, { my: "ရကန", en: "YAKANA" }, { my: "ဆဘန", en: "SABATA" }, { my: "ဆပဘ", en: "SAPABA" }, { my: "တနန", en: "TANANA" }, { my: "ဆလန", en: "SALANA" }, { my: "၀မန", en: "WAMANA" }],
  "၂/": [{ my: "ဘလခ", en: "BALAKHA" }, { my: "ဒမဆ", en: "DAMASA" }, { my: "ဖဆန", en: "PHASANA" }, { my: "လကန", en: "LAKANA" }, { my: "မစန", en: "MASANA" }, { my: "ဖရဆ", en: "PHAYASA" }, { my: "ရတန", en: "YATANA" }, { my: "ရသန", en: "YATHANA" }],
  "၃/": [{ my: "ဘဂလ", en: "BAGALA" }, { my: "လဘန", en: "LABANA" }, { my: "ဘအန", en: "BAAHNA" }, { my: "ဖပန", en: "PHAPANA" }, { my: "ဘသဆ", en: "BATHASA" }, { my: "ကမမ", en: "KAMAMA" }, { my: "ကကရ", en: "KAKAYA" }, { my: "ကဆက", en: "KASAKA" }, { my: "ကဒန", en: "KADANA" }, { my: "လသန", en: "LATHANA" }, { my: "မဝတ", en: "MAWATA" }, { my: "ပကန", en: "PAKANA" }, { my: "ရရသ", en: "YAYATHA" }, { my: "စကလ", en: "SAKALA" }, { my: "သတန", en: "THATANA" }, { my: "သတက", en: "THATAKA" }, { my: "၀လမ", en: "WALAMA" }],
  "၄/": [{ my: "ကခန", en: "KAKHANA" }, { my: "ဖလန", en: "PHALANA" }, { my: "ဟခန", en: "HAKHANA" }, { my: "ကပလ", en: "KAPALA" }, { my: "မတပ", en: "MATAPA" }, { my: "မတန", en: "MATANA" }, { my: "ပလဝ", en: "PALAWA" }, { my: "ရဇန", en: "YAZANA" }, { my: "ရခဒ", en: "YAKHADA" }, { my: "ဆမန", en: "SAMANA" }, { my: "တတန", en: "TATANA" }, { my: "ထတလ", en: "HTATALA" }, { my: "တဇန", en: "TAZANA" }],
  "၅/": [{ my: "အရတ", en: "AHYATA" }, { my: "ဗမန", en: "BAMANA" }, { my: "ဘတလ", en: "BATALA" }, { my: "ခဥတ", en: "KHAOUTA" }, { my: "ဒဟန", en: "DAHANA" }, { my: "ခတန", en: "KHATANA" }, { my: "ဟမလ", en: "HAMALA" }, { my: "ထပခ", en: "HTAPAKHA" }, { my: "အတန", en: "AHTANA" }, { my: "ကလထ", en: "KALAHTA" }, { my: "ကလ၀", en: "KALAWA" }, { my: "ကဘလ", en: "KABALA" }, { my: "ကနန", en: "KANANA" }, { my: "ကသန", en: "KATHANA" }, { my: "ကလတ", en: "KALATA" }, { my: "ခပန", en: "KHAPANA" }, { my: "ခဥန", en: "KHAOUNA" }, { my: "ကမန", en: "KAMANA" }, { my: "ကလန", en: "KALANA" }, { my: "လဟန", en: "LAHANA" }, { my: "လရန", en: "LAYANA" }, { my: "မလန", en: "MALANA" }, { my: "မကန", en: "MAKANA" }, { my: "မပလ", en: "MAPALA" }, { my: "မရန", en: "MAYANA" }, { my: "မမန", en: "MAMANA" }, { my: "မမတ", en: "MAMATA" }, { my: "မသန", en: "MATHANA" }, { my: "နယန", en: "NAYANA" }, { my: "ပလန", en: "PALANA" }, { my: "ပဆန", en: "PASANA" }, { my: "ဖပန", en: "PHAPANA" }, { my: "ပလဘ", en: "PALABA" }, { my: "စကန", en: "SAKANA" }, { my: "ဆလက", en: "SALAKA" }, { my: "ရဘန", en: "YABANA" }, { my: "ဆမရ", en: "HSAMARA" }, { my: "ဒပယ", en: "DAPAYA" }, { my: "တမန", en: "TAMANA" }, { my: "တဆန", en: "TASANA" }, { my: "ထခန", en: "HTAKHANA" }, { my: "ဝလန", en: "WALANA" }, { my: "ဝသန", en: "WATHANA" }, { my: "ရဥန", en: "YAOUNA" }, { my: "ယမပ", en: "YAMAPA" }],
  "၆/": [{ my: "ဘပန", en: "BAPANA" }, { my: "ထဝန", en: "HTAWANA" }, { my: "ကရရ", en: "KAYAYA" }, { my: "ကလအ", en: "KALAAH" }, { my: "ကသန", en: "KATHANA" }, { my: "ခမက", en: "KHAMAKA" }, { my: "ကစန", en: "KASANA" }, { my: "လလန", en: "LALANA" }, { my: "မမန", en: "MAMANA" }, { my: "မတန", en: "MATANA" }, { my: "ပလတ", en: "PALATA" }, { my: "ပလန", en: "PALANA" }, { my: "ပကမ", en: "PAKAMA" }, { my: "တသရ", en: "TATHAYA" }, { my: "တနသ", en: "TANATHA" }, { my: "သရခ", en: "THAYAKHA" }, { my: "ရဖန", en: "YAPHANA" }],
  "၇/": [{ my: "ပခန", en: "PAKHANA" }, { my: "ဒဥန", en: "DAOUNA" }, { my: "ကပက", en: "KAPAKA" }, { my: "ထတပ", en: "HTATAPA" }, { my: "ကဝန", en: "KAWANA" }, { my: "ကတတ", en: "KATATA" }, { my: "ကကန", en: "KAKANA" }, { my: "ကတခ", en: "KATAKHA" }, { my: "လပတ", en: "LAPATA" }, { my: "မဒန", en: "MADANA" }, { my: "မလန", en: "MALANA" }, { my: "မညန", en: "MANYANA" }, { my: "နတလ", en: "NATALA" }, { my: "ညလပ", en: "NYALAPA" }, { my: "အဖန", en: "AHPHANA" }, { my: "အတန", en: "AHTANA" }, { my: "ပတန", en: "PATANA" }, { my: "ပခတ", en: "PAKHATA" }, { my: "ပတလ", en: "PATALA" }, { my: "ပတတ", en: "PATATA" }, { my: "ပနက", en: "PANAKA" }, { my: "ဖမန", en: "PHAMANA" }, { my: "ပမန", en: "PAMANA" }, { my: "ပတဆ", en: "PATASA" }, { my: "ရတန", en: "YATANA" }, { my: "ရကန", en: "YAKANA" }, { my: "တငန", en: "TANGANA" }, { my: "သနပ", en: "THANAPA" }, { my: "သဝတ", en: "THAWATA" }, { my: "သကန", en: "THAKANA" }, { my: "သဆန", en: "THASANA" }, { my: "ဝမန", en: "WAMANA" }, { my: "ရတရ", en: "YATAYA" }, { my: "ဇကန", en: "ZAKANA" }],
  "၈/": [{ my: "အလန", en: "AHLANA" }, { my: "ခမန", en: "KHAMANA" }, { my: "ဂဂန", en: "GAGANA" }, { my: "ကမန", en: "KAMANA" }, { my: "ကထန", en: "KAHTANA" }, { my: "မကန", en: "MAKANA" }, { my: "မဘန", en: "MABANA" }, { my: "မတန", en: "MATANA" }, { my: "မလန", en: "MALANA" }, { my: "မမန", en: "MAMANA" }, { my: "မသန", en: "MATHANA" }, { my: "နမန", en: "NAMANA" }, { my: "ငဖန", en: "NGAPHANA" }, { my: "ပခက", en: "PAKHAKA" }, { my: "ပမန", en: "PAMANA" }, { my: "ပဖန", en: "PAPHANA" }, { my: "စကန", en: "SAKANA" }, { my: "စလန", en: "SALANA" }, { my: "ဆမန", en: "SAMANA" }, { my: "ဆဖန", en: "SAPHANA" }, { my: "စတရ", en: "SATAYA" }, { my: "ဆပ၀", en: "SAPAWA" }, { my: "တတက", en: "TATAKA" }, { my: "သရန", en: "THAYANA" }, { my: "ထလန", en: "HTALANA" }, { my: "ရနခ", en: "YANAKHA" }, { my: "ရစက", en: "YASAKA" }],
  "၉/": [{ my: "အမရ", en: "AHMAYA" }, { my: "အမဇ", en: "AHMAZA" }, { my: "ခမစ", en: "KHAMASA" }, { my: "ခအဇ", en: "KHAAHZA" }, { my: "ဒခသ", en: "DAKHATHA" }, { my: "ကမန", en: "KAMANA" }, { my: "ကပတ", en: "KAPATA" }, { my: "ကဆန", en: "KASANA" }, { my: "လဝန", en: "LAWANA" }, { my: "မတရ", en: "MATAYA" }, { my: "မဟမ", en: "MAHAMA" }, { my: "မလန", en: "MALANA" }, { my: "မထလ", en: "MAHTALA" }, { my: "မကန", en: "MAKANA" }, { my: "မခန", en: "MAKHANA" }, { my: "မသန", en: "MATHANA" }, { my: "နထက", en: "NAHTAKA" }, { my: "ငသရ", en: "NGATHAYA" }, { my: "ငဇန", en: "NGAZANA" }, { my: "ညဥန", en: "NYAOUNA" }, { my: "ဥတသ", en: "AUTATHA" }, { my: "ပသက", en: "PATHAKA" }, { my: "ပဗသ", en: "PABATHA" }, { my: "ပဘန", en: "PABANA" }, { my: "ပကခ", en: "PAKAKHA" }, { my: "ပမန", en: "PAMANA" }, { my: "စကန", en: "SAKANA" }, { my: "စကတ", en: "SAKATA" }, { my: "တတဥ", en: "TATAOU" }, { my: "တကတ", en: "TAKATA" }, { my: "တကန", en: "TAKANA" }, { my: "တသန", en: "TATHANA" }, { my: "သပက", en: "THAPAKA" }, { my: "သစန", en: "THASANA" }, { my: "ဝတန", en: "WATANA" }, { my: "ရမသ", en: "YAMATHA" }, { my: "ဇဗသ", en: "ZABATHA" }, { my: "ဇယသ", en: "ZAYATHA" }],
  "၁၀/": [{ my: "ဘလန", en: "BALANA" }, { my: "ခဆန", en: "KHASANA" }, { my: "ခဇန", en: "KHAZANA" }, { my: "ကခမ", en: "KAKHAMA" }, { my: "ကမရ", en: "KAMAYA" }, { my: "ကထန", en: "KAHTANA" }, { my: "လမန", en: "LAMANA" }, { my: "မလမ", en: "MALAMA" }, { my: "မဒန", en: "MADANA" }, { my: "ပမန", en: "PAMANA" }, { my: "သဖရ", en: "THAPHAYA" }, { my: "သထန", en: "THAHTANA" }, { my: "ရမန", en: "YAMANA" }],
  "၁၁/": [{ my: "အမန", en: "AHMANA" }, { my: "ဘသတ", en: "BATHATA" }, { my: "ဂမန", en: "GAMANA" }, { my: "ကဖန", en: "KAPHANA" }, { my: "ကတန", en: "KATANA" }, { my: "ကတလ", en: "KATALA" }, { my: "မအတ", en: "MAAHTA" }, { my: "မပန", en: "MAPANA" }, { my: "မဥန", en: "MAOUNA" }, { my: "မအန", en: "MAAHNA" }, { my: "မပတ", en: "MAPATA" }, { my: "ပတန", en: "PATANA" }, { my: "ပဏက", en: "PANAKA" }, { my: "ရဗန", en: "YABANA" }, { my: "ရသတ", en: "YATHATA" }, { my: "စတန", en: "SATANA" }, { my: "တပ၀", en: "TAPAWA" }, { my: "သတန", en: "THATANA" }, { my: "တကန", en: "TAKANA" }],
  "၁၂/": [{ my: "အလန", en: "AHLANA" }, { my: "ဗဟန", en: "BAHANA" }, { my: "ဗတထ", en: "BATAHTA" }, { my: "ကကက", en: "KAKAKA" }, { my: "ဒဂန", en: "DAGANA" }, { my: "ဒဂရ", en: "DAGAYA" }, { my: "ဒဂဆ", en: "DAGASA" }, { my: "ဒလန", en: "DALANA" }, { my: "ဒပန", en: "DAPANA" }, { my: "လမန", en: "LAMANA" }, { my: "လသယ", en: "LATHAYA" }, { my: "လကန", en: "LAKANA" }, { my: "မဘန", en: "MABANA" }, { my: "ထတပ", en: "HTATAPA" }, { my: "အစန", en: "AHSANA" }, { my: "ကမရ", en: "KAMAYA" }, { my: "ကမန", en: "KAMANA" }, { my: "ခရန", en: "KHAYANA" }, { my: "ကခက", en: "KAKHAKA" }, { my: "ကတတ", en: "KATATA" }, { my: "ကတန", en: "KATANA" }, { my: "ကမတ", en: "KAMATA" }, { my: "လမတ", en: "LAMATA" }, { my: "လသန", en: "LATHANA" }, { my: "မရက", en: "MAYAKA" }, { my: "မဂတ", en: "MAGATA" }, { my: "မဂဒ", en: "MAGADA" }, { my: "ဒဂမ", en: "DAGAMA" }, { my: "ဥကမ", en: "OUKAMA" }, { my: "ပဘတ", en: "PABATA" }, { my: "ပဇတ", en: "PAZATA" }, { my: "စခန", en: "SAKHANA" }, { my: "ဆကန", en: "SAKANA" }, { my: "ရပသ", en: "YAPATHA" }, { my: "ဒဂတ", en: "DAGATA" }, { my: "ဥကတ", en: "OUKATA" }, { my: "တတထ", en: "TATAHTA" }, { my: "တကန", en: "TAKANA" }, { my: "တမန", en: "TAMANA" }, { my: "သကတ", en: "THAKATA" }, { my: "သလန", en: "THALANA" }, { my: "သဃက", en: "THAGAKA" }, { my: "သခန", en: "THAKHANA" }, { my: "တတန", en: "TATANA" }, { my: "ရကန", en: "YAKANA" }],
  "၁၃/": [{ my: "အပန", en: "AHPANA" }, { my: "အသယ", en: "AHTHAYA" }, { my: "ခရဟ", en: "KHAYAHA" }, { my: "ဟဟန", en: "HAHANA" }, { my: "ဟပန", en: "HAPANA" }, { my: "ဟမန", en: "HAMANA" }, { my: "ဟပတ", en: "HAPATA" }, { my: "သနန", en: "THANANA" }, { my: "ဆဆန", en: "SASANA" }, { my: "သပန", en: "THAPANA" }, { my: "အတန", en: "AHTANA" }, { my: "ကလန", en: "KALANA" }, { my: "ကလဒ", en: "KALADA" }, { my: "ကသန", en: "KATHANA" }, { my: "ကလထ", en: "KALAHTA" }, { my: "ကတတ", en: "KATATA" }, { my: "ကတန", en: "KATANA" }, { my: "ခလန", en: "KHALANA" }, { my: "ကကန", en: "KAKANA" }, { my: "ကဟန", en: "KAHANA" }, { my: "ကလတ", en: "KALATA" }, { my: "ကခန", en: "KAKHANA" }, { my: "ကမန", en: "KAMANA" }, { my: "ကတလ", en: "KATALA" }, { my: "လခန", en: "LAKHANA" }, { my: "လရန", en: "LAYANA" }, { my: "လကန", en: "LAKANA" }, { my: "လခတ", en: "LAKHATA" }, { my: "လလန", en: "LALANA" }, { my: "မဘန", en: "MABANA" }, { my: "မဟရ", en: "MAHAYA" }, { my: "မဖတ", en: "MAPHATA" }, { my: "မကထ", en: "MAKAHTA" }, { my: "မတတ", en: "MATATA" }, { my: "မမန", en: "MAMANA" }, { my: "မထတ", en: "MAHTATA" }, { my: "မမန", en: "MAMANA" }, { my: "မထန", en: "MAHTANA" }, { my: "မခန", en: "MAKHANA" }, { my: "မကန", en: "MAKANA" }, { my: "မငန", en: "MANGANA" }, { my: "မပတ", en: "MAPATA" }, { my: "မယန", en: "MAYANA" }, { my: "မစတ", en: "MASATA" }, { my: "မကတ", en: "MAKATA" }, { my: "မမထ", en: "MAMAHTA" }, { my: "မပထ", en: "MAPAHTA" }, { my: "မဖန", en: "MAPHANA" }, { my: "မဆန", en: "MASANA" }, { my: "မရန", en: "MAYANA" }, { my: "မခတ", en: "MAKHATA" }, { my: "မလန", en: "MALANA" }, { my: "မလတ", en: "MALATA" }, { my: "မမတ", en: "MAMATA" }, { my: "မနန", en: "MANANA" }, { my: "မနန", en: "MANATA" }, { my: "မပန", en: "MAPANA" }, { my: "မတန", en: "MATANA" }, { my: "မရတ", en: "MARATA" }, { my: "မရန", en: "MAYANA" }, { my: "မယထ", en: "MAYAHTA" }, { my: "မယတ", en: "MAYATA" }, { my: "မဆတ", en: "MASATA" }, { my: "နဖန", en: "NAPHANA" }, { my: "နခန", en: "NAKHANA" }, { my: "နဆန", en: "NAHSANA" }, { my: "နမတ", en: "NAMATA" }, { my: "နတရ", en: "NATAYA" }, { my: "နခတ", en: "NAKHATA" }, { my: "ညရန", en: "NYAYANA" }, { my: "ပလတ", en: "PALATA" }, { my: "ပလထ", en: "PALAHTA" }, { my: "ပဝန", en: "PAWANA" }, { my: "ပယန", en: "PAYANA" }, { my: "ပဆတ", en: "PASATA" }, { my: "ပဆန", en: "PASANA" }, { my: "ဖခန", en: "PHAKHANA" }, { my: "ပတယ", en: "PATAYA" }, { my: "ပလန", en: "PALATA" }, { my: "ပလန", en: "PALANA" }, { my: "ရညန", en: "YANYANA" }, { my: "တခလ", en: "TAKHALA" }, { my: "တယန", en: "TAYANA" }, { my: "တလန", en: "TALANA" }, { my: "တမည", en: "TAMANYA" }, { my: "တကန", en: "TAKANA" }, { my: "တတန", en: "TATANA" }, { my: "ရစန", en: "YASANA" }, { my: "ရငန", en: "YANGANA" }],
  "၁၄/": [{ my: "အမတ", en: "AHMATA" }, { my: "ဘကလ", en: "BAKALA" }, { my: "ဓနဖ", en: "DANAPHA" }, { my: "ဒဒရ", en: "DADAYA" }, { my: "အမန", en: "AHMANA" }, { my: "ဟကက", en: "HAKAKA" }, { my: "ဟသတ", en: "HATHATA" }, { my: "အဂပ", en: "AHGAPA" }, { my: "ကကထ", en: "KAKAHTA" }, { my: "ကလန", en: "KALANA" }, { my: "ကခန", en: "KAKHANA" }, { my: "ကကန", en: "KAKANA" }, { my: "ကပန", en: "KAPANA" }, { my: "လပတ", en: "LAPATA" }, { my: "လမန", en: "LAMANA" }, { my: "မအပ", en: "MAAHPA" }, { my: "မမက", en: "MAMAKA" }, { my: "မအန", en: "MAAHNA" }, { my: "မမန", en: "MAMANA" }, { my: "ငသခ", en: "NGATHAKHA" }, { my: "ငပတ", en: "NGAPATA" }, { my: "ငရက", en: "NGAYAKA" }, { my: "ငဆန", en: "NGASANA" }, { my: "ညတန", en: "NYATANA" }, { my: "ပတန", en: "PATANA" }, { my: "ဖပန", en: "PHAPANA" }, { my: "ပစလ", en: "PASALA" }, { my: "ယသရ", en: "YATHAYA" }, { my: "သပန", en: "THAPANA" }, { my: "ဝခမ", en: "WAKHAMA" }, { my: "ရကန", en: "YAKANA" }, { my: "ဇလန", en: "ZALANA" }],
};
function rebuildTownshipOptions(townshipEl, region) {
  if (!townshipEl) return;
  const keep = townshipEl.value;
  townshipEl.innerHTML = "";
  (MM_TOWNSHIPS[region] || []).forEach((t) => townshipEl.appendChild(new Option(`${t.my} (${t.en})`, t.my)));
  if (keep && [...townshipEl.options].some((o) => o.value === keep)) townshipEl.value = keep;
}
function wireNrcPickers() {
  document.querySelectorAll("#admissionForm select[data-nrc-township-target]").forEach((regionEl) => {
    regionEl.addEventListener("change", () => {
      const tsp = $(regionEl.dataset.nrcTownshipTarget);
      rebuildTownshipOptions(tsp, regionEl.value);
      const f = FIELDS.find((x) => x.el === tsp);
      if (f) setField(f.path, tsp.value, tsp);
    });
  });
}
function togglePastEntry() {
  const s = $("pastEntrySelect"), x = $("pastEntryExtraFields");
  if (s && x) x.style.display = s.value === "Yes" ? "block" : "none";
}

/* ================= 3. tabs ================= */
const TAB_IDS = ["appForm", "academic", "essay", "studentPledge", "dormPledge", "finStudent", "fundsExplain", "finSupporter", "family"];
function switchTab(sectionId) {
  document.querySelectorAll(".form-section").forEach((el) => el.classList.add("hidden"));
  TAB_IDS.forEach((id) => {
    const btn = $("tab-" + id);
    if (btn) { btn.classList.remove("bg-blue-900", "text-white"); btn.classList.add("bg-gray-200", "text-gray-700"); }
  });
  const target = $("section-" + sectionId);
  if (target) target.classList.remove("hidden");
  const active = $("tab-" + sectionId);
  if (active) { active.classList.remove("bg-gray-200", "text-gray-700"); active.classList.add("bg-blue-900", "text-white"); }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ================= 4. students, saving and live updates ================= */
const DRAFT = "draft";
const emptyRecord = () => ({ basic: {} });
const norm = (d) => { const o = clone(d || {}); if (!isO(o.basic)) o.basic = {}; return o; };
let A = { cur: DRAFT, list: [{ id: DRAFT, data: emptyRecord() }] };
let D = A.list[0].data;
const cs = () => A.list.find((r) => r.id === A.cur) || A.list[0];
const SYNCED = {}, TM = {};            // each record as the server last had it; pending save timers
let DB = null, ES = null, PRES = [], AUTH = true;
let TOKEN = sessionStorage.getItem("mk_tok") || "", ROLE = sessionStorage.getItem("mk_role") || "";
const CID = "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const myName = () => localStorage.getItem("mk_name") || "";
const setStatus = (m) => { const e = $("saveStatus"); if (e) e.textContent = m; };

async function call(method, path, body, raw) {
  const r = await fetch("/api" + path, { method, headers: { ...(raw ? {} : { "content-type": "application/json" }), authorization: "Bearer " + TOKEN, "x-user": encodeURIComponent(myName()) },
    body: raw ? body : body === undefined ? undefined : JSON.stringify(body) });
  if (r.status === 401) { showLogin("Session ended. Please sign in again."); throw { code: 401 }; }
  if (!r.ok) throw { code: r.status };
  return r;
}
const api = async (method, path, body) => (await call(method, path, body)).json();

/* take over other people's changes field by field, except the fields I changed myself */
function mergeSection(mine, remote, base) {
  let ch = false;
  for (const x of new Set([...Object.keys(mine), ...Object.keys(remote)])) {
    if (!same(mine[x], base[x])) continue;
    if (!same(mine[x], remote[x])) { if (remote[x] === undefined) delete mine[x]; else mine[x] = clone(remote[x]); ch = true; }
  }
  return ch;
}
function mergeRemote(rec, remote, base) {
  let ch = false;
  for (const k of new Set([...Object.keys(rec.data), ...Object.keys(remote)])) {
    const a = rec.data[k], b = remote[k];
    if (isO(a) && isO(b)) { if (mergeSection(a, b, (base && base[k]) || {})) ch = true; }
    else { if (base && !same(a, base[k])) continue; if (!same(a, b)) { if (b === undefined) delete rec.data[k]; else rec.data[k] = clone(b); ch = true; } }
  }
  return ch;
}
function diff(base, d) { // only the fields that changed
  const patch = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(d)])) {
    const a = base[k], b = d[k];
    if (same(a, b)) continue;
    if (isO(a) && isO(b)) { const f = {}; for (const x of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[x], b[x])) f[x] = b[x] === undefined ? null : b[x]; patch[k] = f; }
    else patch[k] = b === undefined ? null : b;
  }
  return patch;
}
async function push(id, d) {
  if (!DB) { setStatus("Not connected: changes are not saved"); return; }
  try {
    const base = SYNCED[id]; let r;
    if (!base) r = await api("PUT", "/students/" + encodeURIComponent(id), clone(d));
    else {
      const patch = diff(base, d);
      if (!Object.keys(patch).length) { setStatus("Saved"); return; }
      r = await api("PATCH", "/students/" + encodeURIComponent(id), { patch, deep: true });
    }
    const remote = norm(r.data), rec = A.list.find((x) => x.id === id);
    if (rec && mergeRemote(rec, remote, base || norm(d)) && A.cur === id) afterRemote();
    SYNCED[id] = remote; setStatus("Saved");
  } catch (e) { setStatus("Save failed (" + (e && e.code) + "). It will retry on your next edit."); }
}
function save() { // saved a moment after you stop typing
  if (A.cur === DRAFT) { const rec = cs(); rec.id = "s" + Date.now().toString(36); A.cur = rec.id; localStorage.setItem("mk_student", rec.id); presence(); }
  const id = A.cur; cs().data = D; clearTimeout(TM[id]); setStatus("Saving…");
  TM[id] = setTimeout(() => { delete TM[id]; const rec = A.list.find((x) => x.id === id); if (rec) push(id, rec.data); }, 700);
}
const sortList = () => A.list.sort((a, b) => (a.data.basic.name || "").localeCompare(b.data.basic.name || ""));
function ensureCur() {
  if (!A.list.length) A.list.push({ id: DRAFT, data: emptyRecord() });
  if (!A.list.some((r) => r.id === A.cur)) { const pref = localStorage.getItem("mk_student"); A.cur = A.list.some((r) => r.id === pref) ? pref : A.list[0].id; }
  const nd = cs().data; if (nd !== D) { D = nd; return true; } return false;
}
function afterRemote() { fillForm(); renderStudents(); }
function renderStudents() {
  const q = $("studentSearch").value.trim().toLowerCase(), sel = $("studentSelect");
  sel.innerHTML = "";
  for (const r of A.list.filter((x) => x.id === A.cur || (x.data.basic.name || "").toLowerCase().includes(q))) {
    const o = document.createElement("option"); o.value = r.id; o.textContent = r.data.basic.name || "(new student)"; sel.append(o);
  }
  sel.value = A.cur;
}
function switchTo(id, persist) { A.cur = id; localStorage.setItem("mk_student", id); D = cs().data; if (persist) save(); fillForm(); renderStudents(); presence(); }
function bindStudentBar() {
  $("studentSelect").onchange = (e) => switchTo(e.target.value);
  $("studentSearch").oninput = renderStudents;
  $("newStudentBtn").onclick = () => { const id = "s" + Date.now().toString(36); A.list.push({ id, data: emptyRecord() }); $("studentSearch").value = ""; switchTo(id, true); };
  $("deleteStudentBtn").onclick = async () => {
    if (!confirm("Delete this student permanently, for everyone?")) return;
    const id = A.cur; clearTimeout(TM[id]); delete TM[id]; delete SYNCED[id];
    A.list = A.list.filter((r) => r.id !== id); ensureCur();
    try { if (DB && id !== DRAFT) await api("DELETE", "/students/" + encodeURIComponent(id)); } catch (e) { setStatus("Delete failed (" + (e && e.code) + ")"); }
    switchTo(A.cur);
  };
  $("backupBtn").onclick = async () => {
    try { saveBlob(new Blob([JSON.stringify(await api("GET", "/export"), null, 2)], { type: "application/json" }), "metro-backup-" + new Date().toISOString().slice(0, 10) + ".json"); }
    catch (e) { setStatus("Backup failed (" + (e && e.code) + ")"); }
  };
  const mn = $("myName"); let t;
  mn.oninput = () => { localStorage.setItem("mk_name", mn.value.trim()); clearTimeout(t); t = setTimeout(presence, 500); };
}

/* ---- live connection (Server-Sent Events) ---- */
function applyState(s) {
  const seen = new Set();
  for (const x of s.students) {
    seen.add(x.id); const remote = norm(x.data), rec = A.list.find((r) => r.id === x.id);
    if (rec) mergeRemote(rec, remote, SYNCED[x.id]); else A.list.push({ id: x.id, data: clone(remote) });
    SYNCED[x.id] = remote;
  }
  A.list = A.list.filter((r) => seen.has(r.id) || (!SYNCED[r.id] && r.id !== DRAFT)); // drop records deleted elsewhere, keep unsaved ones
  ensureCur(); sortList(); fillForm(); renderStudents(); presence(); loadTemplates();
  A.list.forEach((r) => { if (TM[r.id] || r.id === DRAFT) return; if (SYNCED[r.id] ? !same(r.data, SYNCED[r.id]) : true) TM[r.id] = setTimeout(() => { delete TM[r.id]; push(r.id, r.data); }, 300); }); // edits made while offline
  setStatus(s.students.length + " student record(s). Live: changes appear on every screen at once.");
}
function onStudent(x) {
  const remote = norm(x.data), rec = A.list.find((r) => r.id === x.id);
  if (rec) { const ch = mergeRemote(rec, remote, SYNCED[x.id]); SYNCED[x.id] = remote; if (rec.id === A.cur) { if (ch) afterRemote(); } else { sortList(); renderStudents(); } }
  else { A.list = A.list.filter((r) => r.id !== DRAFT); A.list.push({ id: x.id, data: clone(remote) }); SYNCED[x.id] = remote; const ch = ensureCur(); sortList(); if (ch) fillForm(); renderStudents(); }
}
function onDelete(x) { A.list = A.list.filter((r) => r.id !== x.id); delete SYNCED[x.id]; const ch = ensureCur(); if (ch) fillForm(); renderStudents(); }
function showPresence() {
  const others = PRES.filter((p) => p.cid !== CID), here = others.filter((p) => p.student && p.student === A.cur).map((p) => p.name), rest = others.filter((p) => !(p.student && p.student === A.cur)).map((p) => p.name);
  const e = $("presenceText"); e.className = "text-xs " + (here.length ? "text-red-600 font-semibold" : "text-gray-500");
  e.textContent = (here.length ? "Also on this student: " + here.join(", ") + ". " : "") + (rest.length ? "Online: " + rest.join(", ") : "");
}
function presence() {
  showPresence(); if (!DB) return;
  fetch("/api/presence", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + TOKEN }, body: JSON.stringify({ cid: CID, student: A.cur === DRAFT ? null : A.cur, name: myName() }) }).catch(() => {});
}
async function loadState() { try { applyState(await api("GET", "/state")); } catch (e) { if (!e || e.code !== 401) setStatus("Cannot reach the server (" + (e && e.code) + ")"); } }
function connect() {
  if (ES) ES.close();
  const q = new URLSearchParams({ cid: CID, name: myName() }); if (TOKEN) q.set("token", TOKEN);
  ES = new EventSource("/api/events?" + q);
  ES.onopen = () => loadState();                            // also after every reconnect, so nothing is missed
  ES.addEventListener("student", (e) => onStudent(JSON.parse(e.data)));
  ES.addEventListener("delete", (e) => onDelete(JSON.parse(e.data)));
  ES.addEventListener("presence", (e) => { PRES = JSON.parse(e.data); showPresence(); });
  ES.addEventListener("xltemplates", () => loadTemplates());
  ES.onerror = () => {
    if (ES && ES.readyState === 2) { setStatus("Connection closed. Reconnecting…"); setTimeout(async () => { if (!DB) return; try { await api("GET", "/state"); connect(); } catch (e) {} }, 2000); }
    else setStatus("Connection lost. Reconnecting…");
  };
}
function start() { DB = true; $("loginModal")?.classList.add("hidden"); $("deleteStudentBtn").classList.toggle("hidden", !(ROLE === "admin" || !AUTH)); connect(); }
function showLogin(msg) { DB = null; TOKEN = ""; sessionStorage.removeItem("mk_tok"); if (ES) { ES.close(); ES = null; } $("loginModal")?.classList.remove("hidden"); const le = $("loginError"); if (le) le.textContent = msg || ""; }
if ($("loginForm")) $("loginForm").onsubmit = async (e) => {
  e.preventDefault(); $("loginError").textContent = "";
  try {
    const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: $("loginName").value, password: $("loginPass").value }) });
    const j = await r.json(); if (!r.ok) throw j;
    TOKEN = j.token; ROLE = j.role; sessionStorage.setItem("mk_tok", TOKEN); sessionStorage.setItem("mk_role", ROLE); localStorage.setItem("mk_name", j.name); $("loginPass").value = ""; start();
  } catch (x) { $("loginError").textContent = x && x.error === "bad_password" ? "Wrong password." : "Could not sign in (" + ((x && x.error) || "network") + ")."; }
};

/* ================= 5. Excel templates and downloads ================= */
let TEMPLATES = [], FORMATS = null;
const SHEETSEL = {};                                         // template id -> sheets ticked for download
const XLERR = { 401: "Please sign in again.", 403: "Only the admin can do that.", 413: "The file is too large.", 400: "That did not work. Is it a valid .xlsx or .xlsm file?", 404: "Not found (it may have been deleted).",
  501: "This server cannot do that (PDF needs LibreOffice, AI needs a key: see the README).", 502: "The conversion failed. Try again." };
const xlErr = (e) => XLERR[e && e.code] || "Something went wrong.";
const current = () => TEMPLATES.find((t) => t.id === $("templateSelect").value) || TEMPLATES[0];

async function loadTemplates() {
  if (!DB) return;
  try { TEMPLATES = (await api("GET", "/xl/templates")).list; if (!FORMATS) FORMATS = (await api("GET", "/xl/catalog")).formats; renderBanner(); } catch (e) {}
}
function renderBanner() {
  const has = TEMPLATES.length > 0, sel = $("templateSelect"), keep = localStorage.getItem("mk_tpl");
  sel.innerHTML = TEMPLATES.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("");
  if (has) sel.value = TEMPLATES.some((t) => t.id === keep) ? keep : TEMPLATES[0].id;
  const t = current();
  $("statusBanner").className = (has ? "bg-green-100 border-green-500 text-green-800" : "bg-amber-100 border-amber-500 text-amber-700") + " border-l-4 p-4 mb-6 rounded shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-3";
  $("statusIcon").className = "fa-solid text-lg " + (has ? "fa-circle-check" : "fa-triangle-exclamation");
  $("statusText").textContent = has ? `Template: ${t.filename} · ${t.mapped} cell${t.mapped === 1 ? "" : "s"} mapped${t.mapped ? "" : ". Click Map cells to choose what fills them."}` : "Please upload your Excel template (the school's .xlsx or .xlsm file) to begin.";
  const b = $("templateStatusBadge"); b.textContent = has ? (t.mapped ? "Template Ready" : "Not Mapped Yet") : "Template Not Loaded";
  b.className = "text-xs font-bold uppercase px-2 py-1 rounded " + (has && t.mapped ? "bg-green-200" : "bg-amber-200");
  ["templateSelect", "sheetPicker", "mapBtn"].forEach((id) => $(id).classList.toggle("hidden", !has));
  if (has) {
    const chosen = SHEETSEL[t.id] || (SHEETSEL[t.id] = new Set(t.sheets));
    $("sheetList").innerHTML = t.sheets.map((s) => `<label class="flex items-center gap-2"><input type="checkbox" value="${esc(s)}" ${chosen.has(s) ? "checked" : ""}> ${esc(s)}</label>`).join("");
    $("sheetList").querySelectorAll("input").forEach((i) => { i.onchange = () => (i.checked ? chosen.add(i.value) : chosen.delete(i.value)); });
  }
}
$("templateSelect").onchange = (e) => { localStorage.setItem("mk_tpl", e.target.value); renderBanner(); };

async function loadTemplate(event) { // "Upload Excel Template"
  const file = event.target.files[0]; event.target.value = ""; if (!file) return;
  setStatus("Uploading the template…");
  try {
    const r = await call("PUT", "/xl/templates?filename=" + encodeURIComponent(file.name), await file.arrayBuffer(), true), t = await r.json();
    localStorage.setItem("mk_tpl", t.id); await loadTemplates(); setStatus("Template uploaded. Now choose which cells get which data."); openMapper();
  } catch (e) { setStatus(xlErr(e)); alert("Upload failed: " + xlErr(e)); }
}
async function downloadForm(fmt) {
  const t = current();
  if (!t) { alert("Please upload your Excel template first (Upload Excel Template)."); return; }
  if (!t.mapped) { alert("No cells are mapped yet. Choose what fills each cell, then download."); openMapper(); return; }
  const sheets = [...(SHEETSEL[t.id] || t.sheets)];
  if (!sheets.length) { alert("Tick at least one sheet (Sheets)."); return; }
  setStatus(fmt === "pdf" ? "Making the PDF… this can take several seconds." : "Making the Excel file…");
  try {
    const r = await call("POST", `/xl/templates/${t.id}/generate?format=${fmt}`, { data: clone(D), sheets });
    const m = /filename\*=UTF-8''([^;]+)/.exec(r.headers.get("content-disposition") || "");
    saveBlob(await r.blob(), m ? decodeURIComponent(m[1]) : "form." + fmt); setStatus("Downloaded the " + fmt.toUpperCase() + ".");
  } catch (e) { setStatus(xlErr(e)); alert(xlErr(e)); }
}
const generateXLSX = () => downloadForm("xlsx");
const generatePDF = () => downloadForm("pdf");

/* ================= 6. cell mapping screen ================= */
let MAP = null;
const BTN = "px-3 py-1 rounded text-sm font-semibold transition";
const LBL = "block text-xs font-semibold text-gray-700 mb-1";
const INP = "w-full border border-gray-300 rounded p-2 text-sm bg-white";
const mapKind = (m) => (m.source === "today" ? "date" : "text");
const labelOf = (path) => { if (path === "today") return "Today's date"; const f = fieldOf(path); return f ? `${f.label} (${f.name})` : path; };
const isDone = (m) => m.type === "text" || !!m.source;
const badge = (m) => m.type === "text" ? `"${(m.text || "").slice(0, 12)}"` : m.type === "mark" ? `✓ ${(m.source || "?").split(".").pop()}${["nonempty", "empty"].includes(m.op) ? "" : "=" + (m.equals || "")}` : (m.source || "?").split(".").pop() + (m.format ? " ·" + m.format : "");
function cellCss(st) {
  let s = `font-size:${Math.max(8, Math.round((st.sz || 11) * 1.33))}px;`;
  if (st.b) s += "font-weight:bold;"; if (st.i) s += "font-style:italic;"; if (st.col) s += `color:${st.col};`; if (st.bg) s += `background:${st.bg};`;
  for (const [k, n] of [["bl", "left"], ["br", "right"], ["bt", "top"], ["bb", "bottom"]]) if (st[k]) s += `border-${n}:1px solid #222;`;
  if (st.ha) s += `text-align:${st.ha === "centerContinuous" ? "center" : st.ha};`; if (st.va) s += `vertical-align:${st.va === "center" ? "middle" : st.va};`;
  if (st.wr) s += "white-space:pre-wrap;"; return s;
}
async function openMapper() {
  const t = current(); if (!t) { alert("Upload an Excel template first."); return; }
  let full; try { full = await api("GET", "/xl/templates/" + t.id); } catch (e) { alert(xlErr(e)); return; }
  let remapped = 0;
  const maps = full.mappings.map((m) => {
    if (m.source && PATH_ALIASES[m.source]) { remapped++; return { ...m, source: PATH_ALIASES[m.source] }; }
    return { ...m };
  });
  MAP = { t: full, sheet: 0, grids: {}, maps, sel: null, preview: false, vals: {}, dirty: remapped > 0, suggested: new Set() };
  const o = document.createElement("div"); o.id = "xlmap"; o.className = "xl-overlay";
  o.innerHTML = `<div class="bg-blue-900 text-white px-4 py-2 flex flex-wrap items-center gap-3 text-sm">
      <b>${esc(full.name)}</b>
      <label class="flex items-center gap-2">PDF scale % <input id="xlScale" type="number" min="40" max="100" placeholder="as in file" value="${full.pdfScale || ""}" class="w-24 rounded p-1 text-gray-800" title="Shrinks the printout so every form fits its pages (about 93 for the school's workbook)"></label>
      <button id="xlSug" class="${BTN} bg-blue-700 hover:bg-blue-600" title="Ask the AI to propose which cell gets which data"><i class="fa-solid fa-wand-magic-sparkles mr-1"></i> Suggest with AI</button>
      <label class="flex items-center gap-2"><input type="checkbox" id="xlPrev"> Show this student's data in the cells</label>
      <span id="xlMsg" class="text-blue-100" role="status"></span><span class="flex-1"></span>
      <label class="${BTN} bg-blue-700 hover:bg-blue-600 cursor-pointer">Replace file<input type="file" id="xlReplace" accept=".xlsx,.xlsm" class="hidden"></label>
      <button id="xlDelete" class="${BTN} bg-blue-700 hover:bg-red-600">Delete template</button>
      <button id="xlSave" class="${BTN} bg-green-600 hover:bg-green-500">Save mapping</button>
      <button id="xlClose" class="${BTN} bg-gray-200 text-gray-800 hover:bg-gray-300">Close</button></div>
    <div id="xlTabs" class="flex flex-wrap gap-2 px-4 pt-2 pb-2 border-b border-gray-200 bg-white"></div>
    <div class="xl-body"><div id="xlGrid" class="xl-grid"></div><div id="xlSide" class="xl-side"></div></div>`;
  document.body.append(o); document.body.style.overflow = "hidden";
  $("xlSave").onclick = mapSave; $("xlClose").onclick = mapClose; $("xlSug").onclick = mapSuggest;
  $("xlPrev").onchange = (e) => { MAP.preview = e.target.checked; mapPreview(); };
  $("xlScale").oninput = () => { MAP.dirty = true; };
  $("xlReplace").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const r = await (await call("PUT", `/xl/templates/${MAP.t.id}/file`, await f.arrayBuffer(), true)).json();
      MAP.t = r; MAP.grids = {};
      let replRemapped = 0;
      MAP.maps = r.mappings.map((m) => { if (m.source && PATH_ALIASES[m.source]) { replRemapped++; return { ...m, source: PATH_ALIASES[m.source] }; } return { ...m }; });
      if (replRemapped) MAP.dirty = true;
      mapTabs(); await mapSheet(0);
      mapMsg("File replaced. Mappings that still fit were kept." + (replRemapped ? ` ${replRemapped} cell(s) were updated to the merged Guarantor/Supporter field - click "Save mapping" to keep this.` : ""));
      loadTemplates();
    } catch (x) { mapMsg(xlErr(x)); }
  };
  $("xlDelete").onclick = async () => { if (!confirm(`Delete the template "${MAP.t.name}" and its mapping for everyone?`)) return; try { await call("DELETE", "/xl/templates/" + MAP.t.id); MAP.dirty = false; mapClose(); await loadTemplates(); } catch (x) { mapMsg(xlErr(x)); } };
  mapSideEvents(); mapTabs(); await mapSheet(0);
  if (remapped) mapMsg(`${remapped} cell(s) using the old separate Guarantor/Supporter fields were updated to the merged one. Click "Save mapping" to keep this.`);
}
const mapMsg = (m) => { const e = $("xlMsg"); if (e) e.textContent = m; };
function mapClose() { if (MAP && MAP.dirty && !confirm("Close without saving your changes?")) return; $("xlmap").remove(); document.body.style.overflow = ""; MAP = null; loadTemplates(); }
function mapTabs() {
  const b = $("xlTabs"); b.innerHTML = "";
  MAP.t.sheets.forEach((s, i) => { const x = document.createElement("button"); x.type = "button"; x.textContent = s; x.className = `${BTN} ` + (i === MAP.sheet ? "bg-blue-900 text-white" : "bg-gray-200 text-gray-700 hover:bg-gray-300"); x.onclick = () => mapSheet(i); b.append(x); });
}
async function mapSheet(i) {
  MAP.sheet = i; MAP.sel = null; mapTabs(); mapMsg("Loading the sheet…");
  try { if (!MAP.grids[i]) MAP.grids[i] = await api("GET", `/xl/templates/${MAP.t.id}/grid?sheet=${i}`); } catch (e) { mapMsg(xlErr(e)); return; }
  mapMsg(""); mapDraw(); mapSide(); if (MAP.preview) mapPreview();
}
function mapDraw() {
  const g = MAP.grids[MAP.sheet], cellAt = new Map(g.cells.map((c) => [c[0] * 1000 + c[1], c])), cover = new Map(), span = new Map();
  for (const m of g.merges) {
    const [a, z] = m.split(":"), A0 = cellRC(a), Z0 = cellRC(z || a); if (!A0 || !Z0) continue;
    span.set(a, { rs: Math.min(Z0.r, g.rows) - A0.r + 1, cs: Math.min(Z0.c, g.cols) - A0.c + 1 });
    for (let r = A0.r; r <= Z0.r; r++) for (let c = A0.c; c <= Z0.c; c++) if (r !== A0.r || c !== A0.c) cover.set(r + "," + c, a);
  }
  MAP.cover = cover;
  let h = `<table class="xlt"><colgroup><col style="width:34px">${g.colPx.map((w) => `<col style="width:${w}px">`).join("")}</colgroup><thead><tr><th></th>${g.colPx.map((w, i) => `<th>${colName(i + 1)}</th>`).join("")}</tr></thead><tbody>`;
  for (let r = 1; r <= g.rows; r++) {
    h += `<tr style="height:${g.rowPx[r - 1]}px"><th>${r}</th>`;
    for (let c = 1; c <= g.cols; c++) {
      if (cover.has(r + "," + c)) continue;
      const ref = colName(c) + r, cell = cellAt.get(r * 1000 + c), sp = span.get(ref), st = cell ? g.styles[cell[2]] || {} : {};
      h += `<td data-ref="${ref}"${sp && sp.rs > 1 ? ` rowspan="${sp.rs}"` : ""}${sp && sp.cs > 1 ? ` colspan="${sp.cs}"` : ""} style="${cell ? cellCss(st) : ""}">${cell ? esc(cell[3]) : ""}</td>`;
    }
    h += "</tr>";
  }
  const el = $("xlGrid"); el.innerHTML = h + "</tbody></table>";
  MAP.td = new Map([...el.querySelectorAll("td[data-ref]")].map((td) => [td.dataset.ref, td])); MAP.orig = new Map([...MAP.td].map(([k, td]) => [k, td.innerHTML]));
  el.onclick = (e) => { const td = e.target.closest("td[data-ref]"); if (td) mapSelect(td.dataset.ref); };
  mapMarks();
}
const sheetMaps = () => MAP.maps.filter((m) => m.sheet === MAP.t.sheets[MAP.sheet]);
const findMap = (ref) => MAP.maps.find((m) => m.sheet === MAP.t.sheets[MAP.sheet] && m.cell === ref);
function mapMarks() {
  if (!MAP.td) return;
  for (const [ref, td] of MAP.td) { td.classList.remove("mapped", "sugg"); td.removeAttribute("data-badge"); td.removeAttribute("title"); if (td.innerHTML !== MAP.orig.get(ref)) td.innerHTML = MAP.orig.get(ref); }
  for (const m of sheetMaps()) {
    const td = MAP.td.get(m.cell); if (!td || !isDone(m)) continue;
    td.classList.add("mapped"); if (MAP.suggested.has(m.sheet + "!" + m.cell)) td.classList.add("sugg");
    td.dataset.badge = badge(m); td.title = m.type === "text" ? "Text" : labelOf(m.source);
    if (MAP.preview) { const v = MAP.vals[m.sheet + "!" + m.cell]; td.innerHTML = esc(v == null ? "" : v); }
  }
  const sel = MAP.sel && MAP.td.get(MAP.sel); for (const td of MAP.td.values()) td.classList.toggle("sel", td === sel);
}
async function mapPreview() {
  if (!MAP.preview) { mapMarks(); return; }
  try { MAP.vals = (await api("POST", `/xl/templates/${MAP.t.id}/preview`, { data: clone(D), mappings: MAP.maps.filter(isDone) })).values; } catch (e) { mapMsg("Preview failed."); }
  mapMarks();
}
const debounce = (() => { let t; return (fn) => { clearTimeout(t); t = setTimeout(fn, 350); }; })();
function mapSelect(ref) { const p = cellRC(ref), a = MAP.cover.get(p.r + "," + p.c); MAP.sel = a || ref; mapMarks(); mapSide(); }
function sourceOptions(sel) {
  const groups = new Map();
  for (const f of sources()) { const g = f.shared ? "Shared on every tab" : SECTION_TITLE[f.section] || f.section; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(f); }
  return `<option value="">(choose a field)</option>` + [...groups].map(([g, fs]) => `<optgroup label="${esc(g)}">${fs.map((f) => `<option value="${esc(f.path)}"${f.path === sel ? " selected" : ""}>${esc(f.label.slice(0, 60))} - ${esc(f.name)}</option>`).join("")}</optgroup>`).join("")
    + `<optgroup label="Other"><option value="today"${sel === "today" ? " selected" : ""}>Today's date</option></optgroup>`;
}
function mapSide() {
  const s = $("xlSide"), g = MAP.grids[MAP.sheet], sheet = MAP.t.sheets[MAP.sheet];
  const list = sheetMaps().filter(isDone).map((m) => `<li data-go="${m.cell}"><b>${m.cell}</b> <span class="truncate">${esc(m.type === "text" ? '"' + m.text + '"' : labelOf(m.source))}</span>${m.type === "mark" ? ` <span class="text-gray-500">✓ if ${esc(m.op === "nonempty" ? "has a value" : m.op === "empty" ? "is empty" : (m.op === "ne" ? "≠ " : m.op === "in" ? "in " : "= ") + m.equals)}</span>` : ""}<button data-del="${m.cell}" class="ml-auto px-2 text-gray-500 hover:text-red-600" title="Remove">×</button></li>`).join("");
  let h = "";
  if (!MAP.sel) h = `<p class="text-xs text-gray-500">Click a cell in the form to choose what fills it. Merged cells count as one cell.</p>`;
  else {
    const m = findMap(MAP.sel) || { type: "", sheet, cell: MAP.sel }, cell = g.cells.find((c) => colName(c[1]) + c[0] === MAP.sel), f = m.source ? fieldOf(m.source) : null;
    h = `<h3 class="font-bold text-blue-900 mb-1">Cell ${MAP.sel}</h3><p class="text-xs text-gray-500 mb-3">${cell && cell[3] ? "In the template: " + esc(String(cell[3]).slice(0, 80)) : "Empty in the template"}</p>
      <div class="space-y-3"><div><label class="${LBL}">This cell shows</label><select data-f="type" class="${INP}"><option value="">Nothing (not mapped)</option><option value="value"${m.type === "value" ? " selected" : ""}>Student data</option><option value="mark"${m.type === "mark" ? " selected" : ""}>A check mark (✓) when…</option><option value="text"${m.type === "text" ? " selected" : ""}>Text (can contain fields)</option></select></div>`;
    if (m.type === "value" || m.type === "mark") h += `<div><label class="${LBL}">Data field</label><select data-f="source" class="${INP}">${sourceOptions(m.source)}</select></div>`;
    if (m.type === "value") h += `<div><label class="${LBL}">Written as</label><select data-f="format" class="${INP}">${(FORMATS || []).filter((x) => x.kinds.includes(mapKind(m))).map((x) => `<option value="${x.id}"${(m.format || "raw") === x.id ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select></div>`;
    if (m.type === "mark") {
      h += `<div><label class="${LBL}">…when the field</label><select data-f="op" class="${INP}">${[["eq", "equals"], ["ne", "is not"], ["in", "is one of (comma list)"], ["nonempty", "has a value"], ["empty", "is empty"]].map(([v, l]) => `<option value="${v}"${(m.op || "eq") === v ? " selected" : ""}>${l}</option>`).join("")}</select></div>`;
      if (!["nonempty", "empty"].includes(m.op)) h += `<div><label class="${LBL}">Value</label>${f && f.options.length && m.op !== "in" ? `<select data-f="equals" class="${INP}"><option value="">(choose)</option>${f.options.map((o) => `<option value="${esc(o)}"${m.equals === o ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>` : `<input data-f="equals" value="${esc(m.equals || "")}" placeholder="${f && f.options.length ? f.options.join(", ") : "for example Male"}" class="${INP}">`}</div>`;
      h += `<div><label class="${LBL}">Mark</label><input data-f="mark" value="${esc(m.mark || "✓")}" maxlength="4" class="${INP}"></div>`;
    }
    if (m.type === "text") h += `<div><label class="${LBL}">Text</label><textarea data-f="text" rows="3" class="${INP}">${esc(m.text || "")}</textarea></div>
      <div><label class="${LBL}">Insert a field into the text</label><select data-ins class="${INP}">${sourceOptions("")}</select><p class="text-xs text-gray-500 mt-1">For example {basic.birthYear}年{basic.birthMonth}月{basic.birthDay}日</p></div>`;
    if (m.type && m.type !== "text" && !m.source) h += `<p class="text-xs text-red-600">Choose a data field.</p>`;
    h += "</div>";
  }
  s.innerHTML = h + `<h3 class="font-bold text-blue-900 mt-5 mb-1 text-sm">Mapped on this sheet (${sheetMaps().filter(isDone).length})</h3><ul class="xl-list">${list || '<li class="text-gray-500">None yet.</li>'}</ul>`;
}
function mapSideEvents() {
  const s = $("xlSide");
  const apply = (e) => {
    if (e.target.dataset.ins !== undefined) { const ta = s.querySelector("textarea[data-f=text]"), v = e.target.value; if (ta && v) { ta.value += "{" + v + "}"; e.target.value = ""; ta.dispatchEvent(new Event("input", { bubbles: true })); } return; }
    const f = e.target.dataset.f; if (!f || !MAP.sel) return;
    const sheet = MAP.t.sheets[MAP.sheet]; let m = findMap(MAP.sel);
    if (f === "type") {
      MAP.maps = MAP.maps.filter((x) => x !== m);
      if (e.target.value) { m = { sheet, cell: MAP.sel, type: e.target.value }; if (m.type === "mark") { m.op = "eq"; m.mark = "✓"; } if (m.type === "text") m.text = ""; MAP.maps.push(m); }
      MAP.suggested.delete(sheet + "!" + MAP.sel); mapSide();
    } else if (m) {
      m[f] = e.target.value; MAP.suggested.delete(sheet + "!" + MAP.sel);
      if (f === "source") { const k = mapKind(m); if (m.format && !(FORMATS || []).find((x) => x.id === m.format && x.kinds.includes(k))) delete m.format; m.equals = ""; mapSide(); }
      if (f === "op") mapSide();
    }
    MAP.dirty = true; mapMarks(); if (MAP.preview) debounce(mapPreview);
  };
  s.addEventListener("change", apply); s.addEventListener("input", (e) => { if (e.target.tagName === "TEXTAREA" || e.target.tagName === "INPUT") apply(e); });
  s.addEventListener("click", (e) => {
    const d = e.target.closest("[data-del]");
    if (d) { const sheet = MAP.t.sheets[MAP.sheet]; MAP.maps = MAP.maps.filter((m) => !(m.sheet === sheet && m.cell === d.dataset.del)); MAP.dirty = true; mapMarks(); mapSide(); e.stopPropagation(); return; }
    const go = e.target.closest("[data-go]"); if (go) { MAP.sel = go.dataset.go; mapMarks(); mapSide(); const td = MAP.td.get(MAP.sel); if (td) td.scrollIntoView({ block: "center", inline: "center" }); }
  });
}
async function mapSave() {
  const sc = $("xlScale").value.trim();
  try {
    const r = await api("PUT", "/xl/templates/" + MAP.t.id, { mappings: MAP.maps.filter(isDone), pdfScale: sc === "" ? 0 : Number(sc) });
    MAP.t = r; MAP.maps = r.mappings.map((m) => ({ ...m })); MAP.dirty = false; MAP.suggested.clear(); mapMarks(); mapSide(); mapMsg(`Saved: ${r.mappings.length} cells mapped.`); loadTemplates();
  } catch (e) { mapMsg(xlErr(e)); }
}
async function mapSuggest() {
  const b = $("xlSug"); b.disabled = true; mapMsg("The AI is reading the form… this can take up to a minute.");
  try {
    const fields = sources().map((f) => ({ key: f.path, label: `${f.shared ? "Shared" : SECTION_TITLE[f.section] || f.section}: ${f.label} (${f.name})`, options: f.options })).concat([{ key: "today", label: "Today's date" }]);
    const r = await api("POST", `/xl/templates/${MAP.t.id}/suggest`, { fields });
    let added = 0;
    for (const m of r.suggestions) if (!MAP.maps.find((x) => x.sheet === m.sheet && x.cell === m.cell)) { MAP.maps.push({ ...m }); MAP.suggested.add(m.sheet + "!" + m.cell); added++; }
    MAP.dirty = MAP.dirty || added > 0; mapMarks(); mapSide(); if (MAP.preview) mapPreview();
    mapMsg(`The AI proposed ${r.suggestions.length} cells, ${added} new (dashed outline). Check them, fix any, then Save.`);
  } catch (e) { mapMsg(xlErr(e)); }
  b.disabled = false;
}

/* ================= start ================= */
document.addEventListener("DOMContentLoaded", async () => {
  blankSelects(); discoverFields(); bindFields(); wireNrcPickers(); bindStudentBar(); renderStudents(); fillForm();
  try { const r = await fetch("/api/config"); if (r.ok && (await r.json()).auth === false) AUTH = false; } catch (e) {}
  if (!AUTH) {
    ROLE = "admin"; $("openBar").classList.remove("hidden");
    if (!myName()) localStorage.setItem("mk_name", "Guest-" + Math.random().toString(36).slice(2, 6));
    const mn = $("myName"); mn.classList.remove("hidden"); mn.value = myName(); start();
  } else if (TOKEN) start(); else showLogin();
});