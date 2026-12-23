// Frontend/js/script.js
const API_BASE_URL = '/school';

let currentRole = 'student';
let currentTemplateLang = 'en';
let editLang = 'en';

let aiTranslateDebounceTimer = null;
let isTranslating = false; // ထပ်ခါတလဲလဲ မတောင်းစေရန်
let autoSaveDebounceTimer = null;
let isSavingRecord = false;
let nrcManualSyncTimer = null;
let isApplyingNrcManualSync = false;
// Several setup steps below (populating the township dropdown, restoring a
// saved draft) programmatically change fields and would otherwise trigger
// scheduleAutoSave() themselves - which, run before the draft is restored,
// would overwrite a good saved draft with blank data. Autosave stays
// suppressed until bootstrap finishes.
let isInitializing = true;

const memoryRecords = {
  student: { my: {}, en: {}, ja: {} },
  sponsor: { my: {}, en: {}, ja: {} }
};

// Draft persistence (this page has no backend-restored "load this record" flow
// like the other School Forms pages - it only ever creates/updates one via
// the Save button) - so a browser refresh before that happens used to lose
// everything. This localStorage key mirrors the pattern used elsewhere in
// School Forms (e.g. household.html's autosave draft).
const NRC_DRAFT_KEY = "notaryNrc_draft_v1";

function setSaveStatus(msg) {
  const el = document.getElementById("autosaveStatus");
  if (el) el.innerText = msg;
}

function persistDraftToLocalStorage() {
  try {
    const recIdEl = document.getElementById("recordId");
    localStorage.setItem(NRC_DRAFT_KEY, JSON.stringify({
      currentRole,
      recordId: recIdEl ? recIdEl.value : "",
      memoryRecords,
    }));
  } catch (e) { /* storage blocked/full - autosave to the server still runs */ }
}

function loadDraftFromLocalStorage() {
  let draft;
  try { draft = JSON.parse(localStorage.getItem(NRC_DRAFT_KEY) || "null"); } catch (e) { return; }
  if (!draft) return;

  if (draft.memoryRecords) {
    if (draft.memoryRecords.student) memoryRecords.student = draft.memoryRecords.student;
    if (draft.memoryRecords.sponsor) memoryRecords.sponsor = draft.memoryRecords.sponsor;
  }
  const recIdEl = document.getElementById("recordId");
  if (recIdEl && draft.recordId) recIdEl.value = draft.recordId;

  if (draft.currentRole === "sponsor") {
    switchRole("sponsor");
  } else {
    loadFormFromMemory("student");
  }
}

// Debounced auto-save, the same 1.2s-after-you-stop-typing pattern used by
// household.html/keihishibenshyou.html elsewhere in School Forms. Saves a
// local draft immediately (so a refresh never loses what's on screen) and,
// after the debounce, upserts the record on the server too.
function scheduleAutoSave() {
  if (isInitializing) return;
  persistDraftToLocalStorage();
  setSaveStatus("● Saving…");
  clearTimeout(autoSaveDebounceTimer);
  autoSaveDebounceTimer = setTimeout(saveCurrentRecordToServer, 1200);
}

// Full Myanmar township -> NRC code dataset (all 14 states/regions, 428 townships)
// Source: chuuhtetnaing/myanmar-nrc-format-dataset (MIT/free-to-use), cross-checked against
// Wikipedia and the Myanmar NRC township code reference list.
const myanmarTownshipsData = {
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

function myanmarToEnglishDigits(str = '') {
  const map = { '၀':'0', '၁':'1', '၂':'2', '၃':'3', '၄':'4', '၅':'5', '၆':'6', '၇':'7', '၈':'8', '၉':'9' };
  return String(str).replace(/[၀-၉]/g, c => map[c] || c);
}

function englishToMyanmarDigits(str = '') {
  const map = { '0':'၀', '1':'၁', '2':'၂', '3':'၃', '4':'၄', '5':'၅', '6':'၆', '7':'၇', '8':'၈', '9':'၉' };
  return String(str).replace(/[0-9]/g, c => map[c] || c);
}

function getWarekiDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const reiwaYear = year - 2018;
  return `令和${reiwaYear}年${month}月${day}日`;
}

function handleMyanmarLiveInput() {
  renderTemplatesFromFields();
  triggerAITranslateDebounce();
  scheduleAutoSave();
}

document.addEventListener('DOMContentLoaded', () => {
  handleRegionChange();
  setupLiveInputListeners();
  setupManualEditListeners();
  setupFormSubmit();

  const dateEl = document.getElementById('doc_ja_trans_date');
  if (dateEl) dateEl.innerText = getWarekiDate();

  // Restore any unsaved draft before the first render, so a refreshed page
  // doesn't start out blank. loadDraftFromLocalStorage() calls
  // loadFormFromMemory()/switchRole() itself, which already renders the
  // templates - but do it again regardless in case there was no draft.
  loadDraftFromLocalStorage();
  renderTemplatesFromFields();
  isInitializing = false;
});

function handleRegionChange() {
  const regEl = document.getElementById('nrc_region');
  const tspSelect = document.getElementById('nrc_township');
  if (!regEl || !tspSelect) return;

  const reg = regEl.value;
  tspSelect.innerHTML = '';

  const list = myanmarTownshipsData[reg] || [];
  list.forEach(t => {
    const opt = document.createElement('option');
    opt.value = t.my;
    opt.innerText = t.my;
    tspSelect.appendChild(opt);
  });

  buildNRCString();
}

function buildNRCString() {
  const regEl = document.getElementById('nrc_region');
  const tspEl = document.getElementById('nrc_township');
  const typeEl = document.getElementById('nrc_type');
  const digitsEl = document.getElementById('nrc_digits');

  if (!regEl || !tspEl || !typeEl || !digitsEl) return;

  const reg = regEl.value;
  const tsp = tspEl.value;
  const type = typeEl.value;
  const digits = digitsEl.value.trim();

  const fullMy = `${reg}${tsp}${type}${digits}`;
  const nrcMyEl = document.getElementById('nrc_number_my');
  if (nrcMyEl) nrcMyEl.value = fullMy;

  const regEng = myanmarToEnglishDigits(reg).replace('/', '');
  const selTspObj = (myanmarTownshipsData[reg] || []).find(t => t.my === tsp);
  const tspEng = selTspObj ? selTspObj.en : tsp;
  const typeEng = (type === '(နိုင်)') ? '(N)' : (type === '(ဧည့်)' ? '(A)' : '(P)');
  const digitsEng = myanmarToEnglishDigits(digits);

  const fallbackEng = `${regEng}/${tspEng}${typeEng}${digitsEng}`;
  
  const nrcEnEl = document.getElementById('nrc_number_en');
  const nrcJaEl = document.getElementById('nrc_number_ja');

  if (nrcEnEl && (!nrcEnEl.value || nrcEnEl.value.includes('{{'))) nrcEnEl.value = fallbackEng;
  if (nrcJaEl && (!nrcJaEl.value || nrcJaEl.value.includes('{{'))) nrcJaEl.value = fallbackEng;

  renderTemplatesFromFields();
  triggerAITranslateDebounce();
  scheduleAutoSave();
}

function handleDateCalendarChange(type) {
  const calInput = document.getElementById(`${type === 'dob' ? 'date_of_birth' : 'issue_date'}_calendar`);
  if (!calInput || !calInput.value) return;

  const [y, m, d] = calInput.value.split('-');
  const myanmarDateStr = `${englishToMyanmarDigits(d)}.${englishToMyanmarDigits(m)}.${englishToMyanmarDigits(y)}`;
  
  const textInput = document.getElementById(type === 'dob' ? 'date_of_birth_my' : 'issue_date_my');
  if (textInput) textInput.value = myanmarDateStr;

  renderTemplatesFromFields();
  triggerAITranslateDebounce();
  scheduleAutoSave();
}

function setupLiveInputListeners() {
  const myanmarInputIds = [
    'holder_name_my', 'father_name_my', 'date_of_birth_my', 
    'issue_date_my', 'race_religion_my', 'height_my', 'blood_type',
    'distinguished_marks', 'officer_name_my', 'officer_rank_my',
    'card_sr_no', 'cert_no', 'occupation_my', 'address_my',
    'nrc_digits'
  ];

  myanmarInputIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', () => {
        renderTemplatesFromFields();
        triggerAITranslateDebounce();
        scheduleAutoSave();
      });
      el.addEventListener('change', () => {
        renderTemplatesFromFields();
        triggerAITranslateDebounce();
        scheduleAutoSave();
      });
    }
  });

  ['translator_name', 'translator_qual', 'translator_phone', 'translator_email', 'translator_address'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', () => {
      updateTranslatorDetailsLive();
      scheduleAutoSave();
    });
  });

  ['nrc_region', 'nrc_township', 'nrc_type'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', scheduleAutoSave);
  });
}

// Manual Adjustments fields that need real translation to stay in sync with
// their other-language counterpart (nrc_number is handled separately below -
// it's already kept textually identical on both sides, no translation needed).
const MANUAL_SYNC_FIELDS = [
  { key: 'holder_name', enId: 'holder_name_en', jaId: 'holder_name_ja' },
  { key: 'father_name', enId: 'father_name_en', jaId: 'father_name_ja' },
  { key: 'date_of_birth', enId: 'date_of_birth_en', jaId: 'date_of_birth_ja' },
  { key: 'issue_date', enId: 'issue_date_en', jaId: 'issue_date_ja' },
  { key: 'race_religion', enId: 'race_religion_en', jaId: 'race_religion_ja' },
  { key: 'occupation', enId: 'occupation_en', jaId: 'occupation_ja' },
  { key: 'address', enId: 'address_en', jaId: 'address_ja' },
  { key: 'officer_name', enId: 'officer_name_en', jaId: 'officer_name_ja' },
  { key: 'officer_rank', enId: 'officer_rank_en', jaId: 'officer_rank_ja' },
];

function setupManualEditListeners() {
  const editIds = [
    'nrc_number_en', 'issue_date_en', 'holder_name_en', 'father_name_en',
    'date_of_birth_en', 'race_religion_en', 'occupation_en', 'address_en',
    'officer_name_en', 'officer_rank_en',
    'nrc_number_ja', 'issue_date_ja', 'holder_name_ja', 'father_name_ja',
    'date_of_birth_ja', 'race_religion_ja', 'occupation_ja', 'address_ja',
    'officer_name_ja', 'officer_rank_ja'
  ];

  editIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', () => {
        if (isApplyingNrcManualSync) return; // this is our own programmatic fill, not a real edit
        renderTemplatesFromFields();
        scheduleAutoSave();
        scheduleManualCrossSync(id.endsWith('_ja') ? 'ja' : 'en');
      });
    }
  });
}

// The Manual Adjustments columns (EN/JA) both get filled at the same time by
// performBackgroundAITranslate() from the Myanmar source, so they start out
// matching - but hand-correcting one afterwards (a misspelled name, a reworded
// address) used to leave the other column stale. This mirrors that same edit
// into the other language, the same debounced "translate on the side you
// weren't just editing" pattern used for Tax Certificate's shared fields.
function scheduleManualCrossSync(editedLang) {
  if (isApplyingNrcManualSync) return;
  clearTimeout(nrcManualSyncTimer);
  nrcManualSyncTimer = setTimeout(() => performManualCrossSync(editedLang), 1000);
}

async function performManualCrossSync(editedLang) {
  const getVal = (id) => (document.getElementById(id) ? document.getElementById(id).value.trim() : '');
  const setValIfDifferent = (id, val) => {
    const el = document.getElementById(id);
    if (el && val !== undefined && val !== null && val !== '' && el.value !== val) {
      el.value = val;
    }
  };

  // nrc_number isn't translated - the two sides should just read the same, so
  // mirror whichever one the user actually edited straight across.
  const nrcSourceId = editedLang === 'en' ? 'nrc_number_en' : 'nrc_number_ja';
  const nrcTargetId = editedLang === 'en' ? 'nrc_number_ja' : 'nrc_number_en';
  const nrcSourceVal = getVal(nrcSourceId);

  const sourceTexts = {};
  MANUAL_SYNC_FIELDS.forEach((field) => {
    const sourceId = editedLang === 'en' ? field.enId : field.jaId;
    sourceTexts[field.key] = getVal(sourceId);
  });
  const hasAnyText = Object.values(sourceTexts).some((v) => v);

  if (!hasAnyText && !nrcSourceVal) return;

  isApplyingNrcManualSync = true;
  try {
    if (nrcSourceVal) setValIfDifferent(nrcTargetId, nrcSourceVal);

    if (hasAnyText) {
      const badge = document.getElementById('autosaveStatus');
      const prevBadgeText = badge ? badge.innerText : null;
      if (badge) badge.innerText = '↔ Syncing EN/JA…';

      const direction = editedLang === 'en' ? 'en-to-ja' : 'ja-to-en';
      const res = await fetch(`${API_BASE_URL}/api/translate-nrc-manual`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direction, texts: sourceTexts })
      });
      const data = await res.json();
      if (data && data.success && data.translated) {
        MANUAL_SYNC_FIELDS.forEach((field) => {
          const targetId = editedLang === 'en' ? field.jaId : field.enId;
          setValIfDifferent(targetId, data.translated[field.key]);
        });
      }
      if (badge) badge.innerText = prevBadgeText || '● Saved';
    }

    renderTemplatesFromFields();
    scheduleAutoSave();
  } catch (err) {
    console.warn('NRC manual-adjustment cross-sync failed:', err.message);
  } finally {
    isApplyingNrcManualSync = false;
  }
}

// စာရိုက်ပြီး ၁ စက္ကန့် စောင့်ပြီးမှ AI ကို တစ်ကြိမ်သာ တောင်းဆိုရန် ထိန်းချုပ်ခြင်း
function triggerAITranslateDebounce() {
  clearTimeout(aiTranslateDebounceTimer);
  aiTranslateDebounceTimer = setTimeout(() => {
    performBackgroundAITranslate();
  }, 1000);
}

async function performBackgroundAITranslate() {
  if (isTranslating) return; // ယခင် Request မပြီးသေးလျှင် စောင့်မည်

  const nameEl = document.getElementById('holder_name_my');
  const nrcEl = document.getElementById('nrc_number_my');

  const nameMy = nameEl ? nameEl.value.trim() : '';
  const nrcMy = nrcEl ? nrcEl.value.trim() : '';

  if (!nameMy && !nrcMy) {
    renderTemplatesFromFields();
    return;
  }

  const getVal = (id) => (document.getElementById(id) ? document.getElementById(id).value.trim() : '');

  const payload = {
    holder_name_my: nameMy,
    father_name_my: getVal('father_name_my'),
    nrc_number_my: nrcMy,
    date_of_birth_my: getVal('date_of_birth_my'),
    issue_date_my: getVal('issue_date_my'),
    race_religion_my: getVal('race_religion_my'),
    address_my: getVal('address_my'),
    occupation_my: getVal('occupation_my'),
    officer_name_my: getVal('officer_name_my'),
    officer_rank_my: getVal('officer_rank_my')
  };

  const badge = document.querySelector('.live-badge');
  if (badge) {
    badge.innerText = '⚡ AI Translating...';
    badge.style.background = '#fef3c7';
    badge.style.color = '#b45309';
  }

  isTranslating = true;

  try {
    const res = await fetch(`${API_BASE_URL}/api/ai-translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json();

    if (data.success && data.translations) {
      const en = data.translations.en || {};
      const ja = data.translations.ja || {};

      const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el && val !== undefined && val !== null) {
          el.value = val;
        }
      };

      // English Fields
      setVal('holder_name_en', en.holder_name);
      setVal('father_name_en', en.father_name);
      setVal('nrc_number_en', en.nrc_number);
      setVal('date_of_birth_en', en.date_of_birth);
      setVal('issue_date_en', en.issue_date);
      setVal('race_religion_en', en.race_religion);
      setVal('address_en', en.address);
      setVal('occupation_en', en.occupation);
      setVal('officer_name_en', en.officer_name);
      setVal('officer_rank_en', en.officer_rank);

      // Japanese Fields
      setVal('holder_name_ja', ja.holder_name);
      setVal('father_name_ja', ja.father_name);
      setVal('nrc_number_ja', ja.nrc_number);
      setVal('date_of_birth_ja', ja.date_of_birth);
      setVal('issue_date_ja', ja.issue_date);
      setVal('race_religion_ja', ja.race_religion);
      setVal('address_ja', ja.address);
      setVal('occupation_ja', ja.occupation);
      setVal('officer_name_ja', ja.officer_name || en.officer_name);
      setVal('officer_rank_ja', ja.officer_rank || '入国管理局 郡担当官');

      memoryRecords[currentRole].en = en;
      memoryRecords[currentRole].ja = ja;

      renderTemplatesFromFields();
    }
  } catch (err) {
    console.error('AI Translate Background Network Error:', err);
  } finally {
    isTranslating = false;
    if (badge) {
      badge.innerText = '● Live Synced';
      badge.style.background = '#dcfce7';
      badge.style.color = '#16a34a';
    }
  }
}

function updateTranslatorDetailsLive() {
  const getVal = (id) => (document.getElementById(id) ? document.getElementById(id).value : '');
  const setTxt = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.innerText = txt;
  };

  setTxt('doc_ja_trans_name', getVal('translator_name'));
  setTxt('doc_ja_trans_qual', getVal('translator_qual') ? `(${getVal('translator_qual')})` : '');
  setTxt('doc_ja_trans_org', getVal('translator_address'));
  setTxt('doc_ja_trans_phone', getVal('translator_phone'));
  setTxt('doc_ja_trans_email', getVal('translator_email'));
}

function renderTemplatesFromFields() {
  const getVal = (id) => {
    const el = document.getElementById(id);
    return el ? el.value.trim() : '';
  };

  const setDoc = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.innerText = val || '';
  };

  // The EN/JA preview panes used to read only their own *_en/*_ja field, which
  // the AI translation fills in asynchronously (~1s debounce + a network
  // round trip) - so typing in the Myanmar field had a visible lag before
  // anything showed up on the right. Falling back to the raw Myanmar value
  // means the preview updates the instant you type, and gets replaced by the
  // real translation moments later once performBackgroundAITranslate() returns.
  const getValEn = (base) => getVal(`${base}_en`) || getVal(`${base}_my`);
  const getValJa = (base) => getVal(`${base}_ja`) || getVal(`${base}_my`);

  const height = getVal('height_my') || "5' 4\"";
  const blood = getVal('blood_type') || "B";
  const marks = getVal('distinguished_marks') || "None";
  const srNo = getVal('card_sr_no') || "1234";
  const certNo = getVal('cert_no') || "5678";

  // English Template
  setDoc('doc_en_nrc', getVal('nrc_number_en'));
  setDoc('doc_en_issued', getValEn('issue_date'));
  setDoc('doc_en_name', getValEn('holder_name'));
  setDoc('doc_en_father', getValEn('father_name'));
  setDoc('doc_en_dob', getValEn('date_of_birth'));
  setDoc('doc_en_race', getValEn('race_religion'));
  setDoc('doc_en_height', height);
  setDoc('doc_en_blood', blood);
  setDoc('doc_en_marks', marks);

  setDoc('doc_en_officer_name', getValEn('officer_name') || 'U Win Naing');
  setDoc('doc_en_officer_rank', getValEn('officer_rank') || 'Township Immigration Officer');

  setDoc('doc_en_sr_no', srNo);
  setDoc('doc_en_cert_no', certNo);
  setDoc('doc_en_job', getValEn('occupation') || 'Student');
  setDoc('doc_en_address', getValEn('address'));

  // Japanese Template
  setDoc('doc_ja_nrc', getVal('nrc_number_ja') || getVal('nrc_number_en'));
  setDoc('doc_ja_issued', getValJa('issue_date'));
  setDoc('doc_ja_name', getValJa('holder_name'));
  setDoc('doc_ja_father', getValJa('father_name'));
  setDoc('doc_ja_dob', getValJa('date_of_birth'));
  setDoc('doc_ja_race', getValJa('race_religion') || 'ビルマ族 / 仏教');
  setDoc('doc_ja_height', height);
  setDoc('doc_ja_blood', blood);
  setDoc('doc_ja_marks', (marks === 'None' || marks === 'မှဲ့ရှိ') ? 'なし' : marks);

  setDoc('doc_ja_officer_name', getValJa('officer_name') || 'ウー・ウィン・ナイン');
  setDoc('doc_ja_officer_rank', getValJa('officer_rank') || '入国管理局 郡担当官');

  setDoc('doc_ja_sr_no', srNo);
  setDoc('doc_ja_cert_no', certNo);
  setDoc('doc_ja_job', getValJa('occupation') || '学生');
  setDoc('doc_ja_address', getValJa('address'));

  updateTranslatorDetailsLive();
}

function switchTemplateTab(lang) {
  currentTemplateLang = lang;

  const pillEn = document.getElementById('pillEn');
  const pillJa = document.getElementById('pillJa');
  const viewEn = document.getElementById('templateViewEn');
  const viewJa = document.getElementById('templateViewJa');

  if (pillEn) pillEn.classList.toggle('active', lang === 'en');
  if (pillJa) pillJa.classList.toggle('active', lang === 'ja');
  if (viewEn) viewEn.classList.toggle('active', lang === 'en');
  if (viewJa) viewJa.classList.toggle('active', lang === 'ja');

  renderTemplatesFromFields();
}

function switchEditLang(lang) {
  editLang = lang;
  const btnEn = document.getElementById('btnEditEn');
  const btnJa = document.getElementById('btnEditJa');
  const grpEn = document.getElementById('editGroupEn');
  const grpJa = document.getElementById('editGroupJa');

  if (btnEn) btnEn.classList.toggle('active', lang === 'en');
  if (btnJa) btnJa.classList.toggle('active', lang === 'ja');
  if (grpEn) grpEn.classList.toggle('active', lang === 'en');
  if (grpJa) grpJa.classList.toggle('active', lang === 'ja');
}

function switchRole(role) {
  saveFormToMemory(currentRole);
  persistDraftToLocalStorage();
  currentRole = role;

  const btnStudent = document.getElementById('btnStudentRole');
  const btnSponsor = document.getElementById('btnSponsorRole');
  if (btnStudent) btnStudent.classList.toggle('active', role === 'student');
  if (btnSponsor) btnSponsor.classList.toggle('active', role === 'sponsor');

  const title = document.getElementById('formTitle');
  if (role === 'student') {
    if (title) title.innerText = '၁။ ကျောင်းသား NRC အချက်အလက် ထည့်သွင်းရန်';
    loadFormFromMemory('student');
  } else {
    if (title) title.innerText = '၁။ ထောက်ပံ့သူ/မိဘ NRC အချက်အလက် ထည့်သွင်းရန်';

    if (!memoryRecords.sponsor.my.address_my && memoryRecords.student.my.address_my) {
      memoryRecords.sponsor.my.address_my = memoryRecords.student.my.address_my;
      memoryRecords.sponsor.my.race_religion_my = memoryRecords.student.my.race_religion_my || 'ဗမာ/ဗုဒ္ဓ';
      if (memoryRecords.student.my.father_name_my) {
        memoryRecords.sponsor.my.holder_name_my = memoryRecords.student.my.father_name_my;
      }
    }
    loadFormFromMemory('sponsor');
  }
}

function saveFormToMemory(role) {
  const getVal = (id) => (document.getElementById(id) ? document.getElementById(id).value : '');

  memoryRecords[role] = {
    my: {
      nrc_region: getVal('nrc_region'),
      nrc_township: getVal('nrc_township'),
      nrc_type: getVal('nrc_type'),
      nrc_digits: getVal('nrc_digits'),
      nrc_number_my: getVal('nrc_number_my'),
      holder_name_my: getVal('holder_name_my'),
      father_name_my: getVal('father_name_my'),
      date_of_birth_my: getVal('date_of_birth_my'),
      issue_date_my: getVal('issue_date_my'),
      race_religion_my: getVal('race_religion_my'),
      height_my: getVal('height_my'),
      blood_type: getVal('blood_type'),
      distinguished_marks: getVal('distinguished_marks'),
      officer_name_my: getVal('officer_name_my'),
      officer_rank_my: getVal('officer_rank_my'),
      card_sr_no: getVal('card_sr_no'),
      cert_no: getVal('cert_no'),
      occupation_my: getVal('occupation_my'),
      address_my: getVal('address_my')
    },
    en: {
      nrc_number: getVal('nrc_number_en'),
      issue_date: getVal('issue_date_en'),
      holder_name: getVal('holder_name_en'),
      father_name: getVal('father_name_en'),
      date_of_birth: getVal('date_of_birth_en'),
      race_religion: getVal('race_religion_en'),
      occupation: getVal('occupation_en'),
      address: getVal('address_en'),
      officer_name: getVal('officer_name_en'),
      officer_rank: getVal('officer_rank_en')
    },
    ja: {
      nrc_number: getVal('nrc_number_ja'),
      issue_date: getVal('issue_date_ja'),
      holder_name: getVal('holder_name_ja'),
      father_name: getVal('father_name_ja'),
      date_of_birth: getVal('date_of_birth_ja'),
      race_religion: getVal('race_religion_ja'),
      occupation: getVal('occupation_ja'),
      address: getVal('address_ja'),
      officer_name: getVal('officer_name_ja'),
      officer_rank: getVal('officer_rank_ja')
    }
  };
}

function loadFormFromMemory(role) {
  const d = memoryRecords[role].my || {};
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val || '';
  };

  if (d.nrc_region) {
    setVal('nrc_region', d.nrc_region);
    handleRegionChange();
    setVal('nrc_township', d.nrc_township);
    setVal('nrc_type', d.nrc_type);
    setVal('nrc_digits', d.nrc_digits);
  }
  setVal('holder_name_my', d.holder_name_my);
  setVal('father_name_my', d.father_name_my);
  setVal('date_of_birth_my', d.date_of_birth_my);
  setVal('issue_date_my', d.issue_date_my || '၁၀.၀၃.၂၀၁၈');
  setVal('race_religion_my', d.race_religion_my || 'ဗမာ/ဗုဒ္ဓ');
  setVal('height_my', d.height_my || "5' 4\"");
  setVal('blood_type', d.blood_type || 'B');
  setVal('distinguished_marks', d.distinguished_marks || 'None');
  setVal('officer_name_my', d.officer_name_my || 'ဦးဝင်းနိုင်');
  setVal('officer_rank_my', d.officer_rank_my || 'မြို့နယ်ဦးစီးမှူး');
  setVal('card_sr_no', d.card_sr_no || '1234');
  setVal('cert_no', d.cert_no || '5678');
  setVal('occupation_my', d.occupation_my || (role === 'student' ? 'ကျောင်းသား' : 'မှီခို'));
  setVal('address_my', d.address_my);

  renderTemplatesFromFields();
}

// Builds the save payload and POSTs it to /api/records. Shared by the manual
// "Save" button (form submit, below) and the debounced autosave
// (scheduleAutoSave -> here) so there's exactly one save implementation.
// Passes the existing recordId (if any) so repeated autosaves update the same
// row instead of inserting a new one every time.
async function saveCurrentRecordToServer(options = {}) {
  const { silent = true } = options;
  if (isSavingRecord) return; // a save is already in flight; the next debounce will catch any newer edits
  isSavingRecord = true;

  saveFormToMemory(currentRole);
  persistDraftToLocalStorage();

  const getVal = (id) => (document.getElementById(id) ? document.getElementById(id).value : '');
  const recIdEl = document.getElementById('recordId');

  const payload = {
    id: recIdEl && recIdEl.value ? recIdEl.value : undefined,
    role_type: currentRole,
    ...memoryRecords[currentRole].my,
    translations: {
      en: {
        nrc_number_trans: getVal('nrc_number_en'),
        issue_date_trans: getVal('issue_date_en'),
        holder_name_trans: getVal('holder_name_en'),
        father_name_trans: getVal('father_name_en'),
        date_of_birth_trans: getVal('date_of_birth_en'),
        race_religion_trans: getVal('race_religion_en'),
        address_trans: getVal('address_en')
      },
      ja: {
        nrc_number_trans: getVal('nrc_number_ja'),
        issue_date_trans: getVal('issue_date_ja'),
        holder_name_trans: getVal('holder_name_ja'),
        father_name_trans: getVal('father_name_ja'),
        date_of_birth_trans: getVal('date_of_birth_ja'),
        race_religion_trans: getVal('race_religion_ja'),
        address_trans: getVal('address_ja')
      }
    }
  };

  try {
    const res = await fetch(`${API_BASE_URL}/api/records`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      if (recIdEl) recIdEl.value = data.recordId;
      persistDraftToLocalStorage();
      setSaveStatus('● Saved');
      return true;
    }
    setSaveStatus('⚠ Save failed');
    return false;
  } catch (err) {
    console.error('NRC autosave network error:', err);
    setSaveStatus('⚠ Save failed (offline?)');
    return false;
  } finally {
    isSavingRecord = false;
  }
}

function setupFormSubmit() {
  const form = document.getElementById('nrcLiveForm');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearTimeout(autoSaveDebounceTimer); // the explicit Save below supersedes any pending autosave
    const ok = await saveCurrentRecordToServer();
    if (ok) {
      alert(`✓ ${currentRole.toUpperCase()} NRC ဒေတာနှင့် AI ဘာသာပြန်ချက်များအား သိမ်းဆည်းပြီးပါပြီ။`);
    } else {
      alert('ချိတ်ဆက်မှု အမှား - ဒေတာ မသိမ်းဆည်းနိုင်ပါ။');
    }
  });
}

function resetCurrentForm() {
  const form = document.getElementById('nrcLiveForm');
  if (form) form.reset();
  const recId = document.getElementById('recordId');
  if (recId) recId.value = '';
  memoryRecords[currentRole] = { my: {}, en: {}, ja: {} };
  handleRegionChange();
  renderTemplatesFromFields();
}

function exportDocument(format) {
  const recIdEl = document.getElementById('recordId');
  const recordId = recIdEl ? recIdEl.value : '';
  if (!recordId) {
    alert('စာရွက်စာတမ်း ထုတ်ယူရန်အတွက် ဦးစွာ [💾 ဒေတာသိမ်းဆည်းမည်] ခလုတ်ကို နှိပ်ပေးပါ။');
    return;
  }
  window.open(`${API_BASE_URL}/api/export/nrc/${recordId}?lang=${currentTemplateLang}&format=${format}&role=${currentRole}`, '_blank');
}