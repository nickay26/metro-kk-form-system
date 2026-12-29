// Schoolform API routes — ported from the original CommonJS server.js into an
// ESM Express Router so it can be mounted inside the combined server at /school/api/*.
import express from "express";
import mysql from "mysql2";
import mysqlPromise from "mysql2/promise";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";

const SCHOOL_DIR = path.dirname(fileURLToPath(import.meta.url));

const router = express.Router();
router.use(express.json({ limit: "2mb" }));

// ===================================
// GEMINI CONFIGURATION
// ===================================
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
// GEMINI_MODEL can be a single model or a comma-separated list, tried in
// order (e.g. "gemini-4-hydrogen,gemini-3.6-flash"). The first one is still
// the preferred model; the rest are only used if it's overloaded/unavailable.
const GEMINI_MODELS = (process.env.GEMINI_MODEL || "gemini-3.6-flash")
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);
const GEMINI_MODEL = GEMINI_MODELS[0]; // kept for the /status endpoint etc. below

async function callGeminiModel(model, prompt) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
      }),
    }
  );
  const result = await response.json();
  return { ok: response.ok, status: response.status, result };
}

// Tries each model in GEMINI_MODELS in order. On an overload (503), rate
// limit (429), or "model not found" (404), it waits briefly and falls
// through to the next model instead of failing the whole request. Any other
// error (bad API key, bad request, etc.) stops immediately since switching
// models wouldn't fix it.
async function callGeminiWithFallback(prompt) {
  let lastError = null;
  for (let i = 0; i < GEMINI_MODELS.length; i++) {
    const model = GEMINI_MODELS[i];
    let callResult;
    try {
      callResult = await callGeminiModel(model, prompt);
    } catch (networkErr) {
      console.error(`[school] Gemini request to "${model}" failed:`, networkErr.message);
      lastError = networkErr;
      if (i < GEMINI_MODELS.length - 1) await new Promise((r) => setTimeout(r, 400));
      continue;
    }
    const { ok, status, result } = callResult;
    if (ok) {
      if (i > 0) console.log(`[school] Gemini: fell back to "${model}" after "${GEMINI_MODELS[0]}" was unavailable.`);
      return result;
    }
    console.error(`[school] Gemini API Error from "${model}" (status ${status}):`, result?.error?.message || result);
    lastError = new Error(result?.error?.message || `Gemini API request failed (status ${status})`);
    const isRetryable = status === 503 || status === 429 || status === 404;
    if (!isRetryable) throw lastError;
    if (i < GEMINI_MODELS.length - 1) await new Promise((r) => setTimeout(r, 400));
  }
  throw lastError || new Error("Gemini API request failed");
}

// ===================================
// MYSQL DATABASE CONNECTION
// Shares the same database as Metro System (MYSQL_URL) when set, so both
// halves of the app read/write one combined database. Falls back to the
// older separate DB_HOST/DB_USER/DB_PASSWORD/DB_NAME vars if MYSQL_URL isn't set.
// ===================================
const db = process.env.MYSQL_URL
  ? mysql.createConnection(process.env.MYSQL_URL)
  : mysql.createConnection({
      host: process.env.DB_HOST || "localhost",
      user: process.env.DB_USER || "root",
      password: process.env.DB_PASSWORD || "",
      database: process.env.DB_NAME || "schoolformdb",
    });

db.connect((err) => {
  if (err) {
    console.error("[school] MySQL Connection Error:", err.message);
    return;
  }
  console.log("[school] MySQL Connected Successfully!");
});

// A second, promise-based pool to the SAME database, used by the Notary
// endpoints below (NRC / Household / Business License / Tax).
const pool = process.env.MYSQL_URL
  ? mysqlPromise.createPool(process.env.MYSQL_URL)
  : mysqlPromise.createPool({
      host: process.env.DB_HOST || "localhost",
      user: process.env.DB_USER || "root",
      password: process.env.DB_PASSWORD || "",
      database: process.env.DB_NAME || "schoolformdb",
    });

// Extracts the JSON object Gemini returned, same parsing rules the /translate
// endpoint above already uses (used by the Notary endpoints below).
function extractGeminiJSON(result) {
  const candidate = result?.candidates?.[0];
  if (!candidate) throw new Error(result?.promptFeedback?.blockReason || "Gemini returned no content");
  const rawText = candidate.content?.parts?.map((p) => p.text || "").join("").trim();
  if (!rawText) throw new Error("Gemini returned empty text");
  let cleanJSON = rawText.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = cleanJSON.indexOf("{");
  const end = cleanJSON.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) throw new Error("Invalid JSON returned by Gemini");
  cleanJSON = cleanJSON.substring(start, end + 1);
  return JSON.parse(cleanJSON);
}

async function callGeminiJSON(prompt) {
  const result = await callGeminiWithFallback(prompt);
  return extractGeminiJSON(result);
}

// ===================================
// Generic JSON-record storage — one table (school_records) for every form
// type below, instead of a separate rigid table per form. Mirrors Metro's
// own `students` table (id, data JSON, timestamps).
// ===================================
// When `id` is given and still refers to a row of this same form_type, this
// UPDATEs that row in place (used for auto-save, so repeated saves of the
// same form edit one record instead of inserting a new one every time).
// Otherwise (first save, or a stale/unknown id) it INSERTs a new row.
async function saveRecord(formType, data, id) {
  if (id) {
    const [result] = await pool.query(
      "UPDATE school_records SET data = ? WHERE id = ? AND form_type = ?",
      [JSON.stringify(data), id, formType]
    );
    if (result.affectedRows > 0) {
      return { recordId: id, recordUid: null, updated: true };
    }
    // id was stale/unknown — fall through and insert a fresh row below.
  }
  const recordUid = `${formType.toUpperCase()}-${Date.now()}`;
  const [result] = await pool.query(
    "INSERT INTO school_records (record_uid, form_type, data) VALUES (?, ?, ?)",
    [recordUid, formType, JSON.stringify(data)]
  );
  return { recordId: result.insertId, recordUid, updated: false };
}

// Small Japanese-number-to-words + date helpers for the Tax Receipt docx
// (plain JS, no AI call needed).
function numberToJapaneseWords(numStr) {
  let num = parseInt(String(numStr || "0").replace(/,/g, ""), 10);
  if (isNaN(num) || num === 0) return "零";
  const units = ["", "十", "百", "千"];
  const bigUnits = ["", "万", "億", "兆"];
  const digits = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  let result = "";
  let bigUnitIdx = 0;
  while (num > 0) {
    let chunk = num % 10000;
    if (chunk > 0) {
      let chunkStr = "";
      for (let i = 0; i < 4; i++) {
        const d = chunk % 10;
        if (d > 0) {
          const digitStr = d === 1 && i > 0 && !(i === 3 && bigUnitIdx > 0) ? "" : digits[d];
          chunkStr = digitStr + units[i] + chunkStr;
        }
        chunk = Math.floor(chunk / 10);
      }
      result = chunkStr + bigUnits[bigUnitIdx] + result;
    }
    num = Math.floor(num / 10000);
    bigUnitIdx++;
  }
  return result;
}

function formatJapaneseDate(dateStr) {
  if (!dateStr) return "";
  const months = { jan: "1", feb: "2", mar: "3", apr: "4", may: "5", jun: "6", jul: "7", aug: "8", sep: "9", oct: "10", nov: "11", dec: "12" };
  const match = String(dateStr).match(/(\d+)(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(\d{4})/i);
  if (match) {
    const day = parseInt(match[1], 10);
    const month = months[match[2].toLowerCase().slice(0, 3)] || match[2];
    const year = match[3];
    return `${year}年${month}月${day}日`;
  }
  return dateStr;
}

async function geminiTranslateFieldsToJapanese(formData = {}) {
  const fields = {
    sponsor_kana: formData.sponsor_name || "",
    biz_name_ja: formData.biz_name || "",
    biz_type_ja: formData.biz_type || "",
    biz_address_ja: formData.biz_address || "",
    bank_branch_ja: formData.bank_branch || "",
    taxpayer_no_ja: formData.taxpayer_no || "",
  };
  const prompt = `Translate the following Myanmar/English tax receipt fields into natural, accurate Japanese for a Japanese tax/business receipt.
Rules:
- Person names & foreign brand/place names without standard kanji: use natural Katakana.
- Business types (like Rice Trading): use natural Japanese business terms (e.g., 精米販売業).
- Keep numbers/years/codes accurate.
- Return ONLY a valid JSON object with the exact same keys. No markdown, no extra text.

Input:
${JSON.stringify(fields, null, 2)}`;

  const translated = await callGeminiJSON(prompt);
  return {
    sponsor_kana: translated.sponsor_kana || formData.sponsor_name || "",
    biz_name_ja: translated.biz_name_ja || formData.biz_name || "",
    biz_type_ja: translated.biz_type_ja || formData.biz_type || "",
    biz_address_ja: translated.biz_address_ja || formData.biz_address || "",
    bank_branch_ja: translated.bank_branch_ja || formData.bank_branch || "",
    taxpayer_no_ja: translated.taxpayer_no_ja || formData.taxpayer_no || "",
    receipt_date_ja: formatJapaneseDate(formData.receipt_date),
    tax_words_ja: numberToJapaneseWords(formData.tax_amount),
  };
}

// ===================================
// GEMINI TRANSLATION API
// ===================================
router.post("/translate", async (req, res) => {
  try {
    const { targetLang, texts } = req.body || {};

    const languages = { my: "Myanmar", en: "English", ja: "Japanese" };

    if (!languages[targetLang]) {
      return res.status(400).json({ success: false, error: "Invalid target language" });
    }

    if (!texts || typeof texts !== "object" || Array.isArray(texts)) {
      return res.status(400).json({ success: false, error: "Invalid texts object" });
    }

    if (!GEMINI_API_KEY) {
      return res.status(500).json({ success: false, error: "Gemini API key is missing. Check your .env file." });
    }

    const cleanTexts = {};
    for (const [key, value] of Object.entries(texts)) {
      cleanTexts[key] = typeof value === "string" ? value.trim() : "";
    }

    if (!Object.values(cleanTexts).some((value) => value !== "")) {
      return res.json({ success: true, translated: cleanTexts });
    }

    const prompt = `
You are a professional translator.

Translate every non-empty value in the following JSON object
into ${languages[targetLang]}.

Rules:
1. Translate all non-empty text values.
2. Keep all JSON keys exactly unchanged.
3. Preserve names, dates, phone numbers and amounts.
4. Do not summarize.
5. Do not explain.
6. Return only a valid JSON object.
7. Keep empty values as empty strings.
8. Preserve the original meaning accurately.

JSON:
${JSON.stringify(cleanTexts)}
`;

    let result;
    try {
      result = await callGeminiWithFallback(prompt);
    } catch (geminiErr) {
      return res.status(502).json({ success: false, error: geminiErr.message || "Gemini API request failed" });
    }

    const candidate = result?.candidates?.[0];
    if (!candidate) {
      throw new Error(result?.promptFeedback?.blockReason || "Gemini returned no translation");
    }

    const rawText = candidate.content?.parts?.map((part) => part.text || "").join("").trim();
    if (!rawText) throw new Error("Gemini returned empty text");

    let cleanJSON = rawText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    const start = cleanJSON.indexOf("{");
    const end = cleanJSON.lastIndexOf("}");
    if (start === -1 || end === -1 || end < start) throw new Error("Invalid JSON returned by Gemini");
    cleanJSON = cleanJSON.substring(start, end + 1);

    const translatedResults = JSON.parse(cleanJSON);

    const finalResults = {};
    for (const key of Object.keys(cleanTexts)) {
      const translatedValue = translatedResults[key];
      finalResults[key] = typeof translatedValue === "string" ? translatedValue : cleanTexts[key];
    }

    return res.json({ success: true, translated: finalResults });
  } catch (error) {
    console.error("[school] Translation Error:", error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// ===================================
// METRO STUDENT LOOKUP (so School Forms can pull the applicant's name
// straight from the Metro System's own record, instead of retyping it).
// Reads the same shared "students" table Metro itself writes to.
// ===================================
router.get("/metro-students", (req, res) => {
  db.query("SELECT id, data FROM students ORDER BY updated_at DESC", (err, rows) => {
    if (err) {
      console.error("[school] metro-students list error:", err.message);
      return res.status(500).json({ success: false, error: err.message });
    }
    const students = (rows || []).map((r) => {
      let data = {};
      try { data = JSON.parse(r.data); } catch { /* malformed row, skip its fields */ }
      const basic = data.basic || {};
      return { id: r.id, name: basic.name || "(unnamed)", nationality: basic.nationality || "" };
    });
    res.json({ success: true, students });
  });
});

router.get("/metro-students/:id", (req, res) => {
  db.query("SELECT data FROM students WHERE id = ?", [req.params.id], (err, rows) => {
    if (err) {
      console.error("[school] metro-students lookup error:", err.message);
      return res.status(500).json({ success: false, error: err.message });
    }
    if (!rows || !rows.length) return res.status(404).json({ success: false, error: "Student not found" });
    let data = {};
    try { data = JSON.parse(rows[0].data); } catch { /* malformed row */ }
    res.json({ success: true, basic: data.basic || {} });
  });
});

// ===================================
// SAVE SUPPORTER DOCUMENT (keihishibenshyou.html)
// ===================================
router.post("/save-supporter-doc", async (req, res) => {
  const data = req.body || {};
  const record = {
    nationality: data.nationality || "MYANMAR",
    applicant_name: data.applicant_name || "",
    dob: data.dob || "",
    reason_for_support: data.reason_for_support || "",
    supporter_name_inline: data.supporter_name_inline || data.supporter_name || "",
    tuition: data.tuition || "780,000",
    living: data.living || "90,000",
    method_of_support: data.method_of_support || "",
    date_year: data.date_year || "2026",
    date_month: data.date_month || "10",
    date_day: data.date_day || "23",
    address: data.address || "",
    phone: data.phone || "",
    supporter_name: data.supporter_name || "",
    relationship: data.relationship || "",
    signature: data.signature || "",
  };

  try {
    const { recordId, recordUid } = await saveRecord("supporter_document", record, data.id);
    res.json({ success: true, message: "Data saved successfully!", insertId: recordId, recordId, recordUid });
  } catch (err) {
    console.error("[school] Save Supporter Document Error:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ===================================
// SAVE MYANMAR SUPPORTER FORM (Supporterfull.html)
// ===================================
router.post("/save-myanmar-form", async (req, res) => {
  const data = req.body || {};
  const record = {
    reason_for_support: data.reason_for_support || "",
    method_of_support: data.method_of_support || "",
    signature: data.signature || "",
    supporter_name: data.supporter_name || "",
    relationship: data.relationship || "",
    address: data.address || "",
    phone: data.phone || "",
    form_date: data.form_date || "",
    // Guided Q&A answers behind reason_for_support/method_of_support (merged in
    // from the old separate Supporter Q&A page) - kept alongside the composed
    // paragraphs above so they can be edited again later instead of just the
    // flattened text.
    q11_reason: data.q11_reason || "",
    q12_school: data.q12_school || "",
    q13_exams: data.q13_exams || "",
    q14_purpose: data.q14_purpose || "",
    q21_support_type: data.q21_support_type || "",
    q22_payment_method: data.q22_payment_method || "",
    q23_initial_cash: data.q23_initial_cash || "",
    q24_business: data.q24_business || "",
    q25_remittance: data.q25_remittance || "",
  };

  try {
    const { recordId, recordUid } = await saveRecord("myanmar_form", record, data.id);
    res.json({ success: true, message: "Myanmar supporter form saved successfully!", insertId: recordId, recordId, recordUid });
  } catch (err) {
    console.error("[school] Save Myanmar Form Error:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ===================================
// SAVE SUPPORTER Q&A FORM (Supporter.html)
// ===================================
router.post("/save-supporter-qa", async (req, res) => {
  const data = req.body || {};
  const record = {
    q11_reason: data.q11_reason || "",
    q12_school: data.q12_school || "",
    q13_exams: data.q13_exams || "",
    q14_purpose: data.q14_purpose || "",
    q21_support_type: data.q21_support_type || "",
    q22_payment_method: data.q22_payment_method || "",
    q23_initial_cash: data.q23_initial_cash || "",
    q24_business: data.q24_business || "",
    q25_remittance: data.q25_remittance || "",
    signature: data.signature || "",
    name: data.name || "",
    relation: data.relation || "",
    address1: data.address1 || "",
    address2: data.address2 || "",
    phone: data.phone || "",
    date: data.date || "",
  };

  try {
    const { recordId, recordUid } = await saveRecord("supporter_qa", record, data.id);
    res.json({ success: true, message: "Supporter Q&A form saved successfully!", insertId: recordId, recordId, recordUid });
  } catch (err) {
    console.error("[school] Save Supporter Q&A Error:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ===================================
// TEST ROUTE
// ===================================
router.get("/status", (req, res) => {
  res.json({
    success: true,
    message: "School Forms API is running",
    model: GEMINI_MODEL,
    apiKeyLoaded: Boolean(GEMINI_API_KEY),
  });
});

// ===================================
// SAVE TAX CERTIFICATE FORM (Japanese & English)
// ===================================
router.post("/save-tax-certificate", async (req, res) => {
  const data = req.body || {};
  const record = {
    cert_lang: data.form_type || "japanese", // "japanese" or "english" form variant
    township: data.township || "",
    region: data.region || "",
    letter_short: data.letter_short || "",
    letter_code: data.letter_code || "",
    cert_date: data.cert_date || "",
    business_name: data.business_name || "",
    business_type: data.business_type || "",
    sponsor_name: data.sponsor_name || "",
    sponsor_nrc: data.sponsor_nrc || "",
    fy_phrase: data.fy_phrase || "",
    fy_count: data.fy_count || "3",
    fy1_label: data.fy1_label || "", fy1_income: data.fy1_income || "", fy1_tax: data.fy1_tax || "",
    fy2_label: data.fy2_label || "", fy2_income: data.fy2_income || "", fy2_tax: data.fy2_tax || "",
    fy3_label: data.fy3_label || "", fy3_income: data.fy3_income || "", fy3_tax: data.fy3_tax || "",
    officer_name: data.officer_name || "",
    translator_info: data.translator_info || "",
  };

  try {
    const { recordId, recordUid } = await saveRecord("tax_certificate", record, data.id);
    res.json({ success: true, message: "Tax certificate saved to database successfully!", insertId: recordId, recordId, recordUid });
  } catch (err) {
    console.error("[school] Save Tax Certificate Error:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ===================================
// SAVE LEARNING PERIOD CERTIFICATE
// ===================================
router.post("/save-learning-cert", async (req, res) => {
  const data = req.body || {};
  const record = {
    student_status: data.student_status || "graduated",
    student_name: data.student_name || "",
    course_name: data.course_name || "",
    student_id: data.student_id || "",
    dob: data.dob || "",
    period_of_study: data.period_of_study || "",
    class_hours: data.class_hours || "",
    total_hours: data.total_hours || "",
    estimated_hours: data.estimated_hours || "",
    attendance_rate: data.attendance_rate || "",
    closed_days: data.closed_days || "",
    teaching_materials: data.teaching_materials || "",
    issued_date: data.issued_date || "",
    principal_name: data.principal_name || "",
    center_name: data.center_name || "",
  };

  try {
    const { recordId, recordUid } = await saveRecord("learning_cert", record, data.id);
    res.json({ success: true, message: "Certificate saved successfully!", insertId: recordId, recordId, recordUid });
  } catch (err) {
    console.error("[school] Save Learning Cert Error:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ===================================================================
// NOTARY TRANSLATION SYSTEM
// (NRC, Household Register, Business License, Tax Receipt)
// Uses Gemini (with the same multi-model fallback as /translate above).
// ===================================================================

// --- 1. NRC translation ---
router.post("/ai-translate", async (req, res) => {
  const source = req.body || {};
  const nameMy = (source.holder_name_my || "").trim();
  const nrcMy = (source.nrc_number_my || "").trim();
  if (!nameMy && !nrcMy) return res.json({ success: false, message: "Empty input" });

  const prompt = `You are a certified professional legal translator for Myanmar National Registration Cards (NRC/CSC).
Translate the following Myanmar identity document data into English and Japanese for an official Notary document.

Input:
- Holder Name: "${nameMy}"
- Father's Name: "${(source.father_name_my || "").trim()}"
- NRC Number: "${nrcMy}"
- Date of Birth: "${(source.date_of_birth_my || "").trim()}"
- Date of Issue: "${(source.issue_date_my || "").trim()}"
- Race & Religion: "${(source.race_religion_my || "ဗမာ/ဗုဒ္ဓ").trim()}"
- Address: "${(source.address_my || "").trim()}"
- Occupation: "${(source.occupation_my || "ကျောင်းသား").trim()}"
- Officer Name: "${(source.officer_name_my || "ဦးဝင်းနိုင်").trim()}"
- Officer Rank: "${(source.officer_rank_my || "မြို့နယ်ဦးစီးမှူး").trim()}"

Instructions:
1. Translate ANY Myanmar name dynamically based on Burmese phonetics:
   - English: Natural Romanized spelling with proper capitalization.
   - Japanese: Katakana transliteration with middle dot separator "・".
2. Format NRC Number to standard Roman format (e.g., 9/AhMaRa(N)121590).
3. Return ONLY a single raw valid JSON object:
{
  "en": { "holder_name":"...", "father_name":"...", "nrc_number":"...", "date_of_birth":"...", "issue_date":"...", "race_religion":"...", "address":"...", "occupation":"...", "officer_name":"...", "officer_rank":"Township Immigration Officer" },
  "ja": { "holder_name":"...", "father_name":"...", "nrc_number":"...", "date_of_birth":"...", "issue_date":"...", "race_religion":"...", "address":"...", "occupation":"...", "officer_name":"...", "officer_rank":"入国管理局 郡担当官" }
}`;

  try {
    const parsed = await callGeminiJSON(prompt);
    console.log(`[NRC AI Success] EN: "${parsed.en?.holder_name}" | JA: "${parsed.ja?.holder_name}"`);
    return res.json({ success: true, translations: parsed });
  } catch (err) {
    console.error("[NRC AI Error]:", err.message);
    return res.status(500).json({ success: false, message: "AI Translation Error. Check API keys and network." });
  }
});

// --- 2. Household Register translation (Form 66/6) ---
router.post("/ai-translate-household", async (req, res) => {
  const source = req.body || {};
  const prompt = `You are a certified professional legal translator for Myanmar Household Registers (Form 66/6).
Translate the following Myanmar household and family members data into English and Japanese for an official Notary Document.

Input Data:
- Household Info: ${JSON.stringify(source.hh || {})}
- Family Members List: ${JSON.stringify(source.members || [])}

Instructions:
1. Translate all geographic locations (Region, Township, Ward, Street, Village Tract, Police Station) accurately into standard English and Japanese.
2. Translate all personal names, parents' names, occupations, relationships, race, citizen, and religion phonetically (English: Proper Romanized; Japanese: Katakana with "・").
3. Format NRC Numbers to standard Roman format (e.g., 9/AhMaRa(N)121590).
4. Return STRICT RAW JSON ONLY matching this structure:
{
  "en": { "hh": { "region_en":"...", "township_en":"...", "ward_en":"...", "street_en":"...", "police_en":"...", "village_tract_en":"..." },
          "members": [ { "name":"...","father":"...","mother":"...","relation":"...","job":"...","nrc":"...","race":"...","citizen":"...","religion":"..." } ] },
  "ja": { "hh": { "region_ja":"...", "township_ja":"...", "ward_ja":"...", "street_ja":"...", "police_ja":"...", "village_tract_ja":"..." },
          "members": [ { "name":"...","father":"...","mother":"...","relation":"...","job":"...","nrc":"...","race":"...","citizen":"...","religion":"..." } ] }
}`;

  try {
    const parsed = await callGeminiJSON(prompt);
    console.log(`[Household AI Success] Family No: "${source.hh?.family_no || "N/A"}"`);
    return res.json({ success: true, translations: parsed });
  } catch (err) {
    console.error("[Household AI Error]:", err.message);
    return res.status(500).json({ success: false, message: "Household Translation failed" });
  }
});

// --- 3. Business License translation ---
router.post("/ai-translate-biz", async (req, res) => {
  const source = req.body || {};
  const bizName = (source.biz_name_my || "").trim();
  const ownerName = (source.owner_name_my || "").trim();
  const licNo = (source.lic_no_my || "").trim();
  const bizType = (source.biz_type_my || "").trim();
  const ownerNrc = (source.owner_nrc_my || "").trim();
  const bizAddr = (source.biz_addr_my || "").trim();

  const prompt = `You are a certified professional legal translator for Myanmar Business Licenses.
Translate the following Myanmar text into English and Japanese for an official Notary Document.

Data to translate:
- Enterprise Name: "${bizName}"
- Business Type: "${bizType}"
- Owner/Proprietor Name: "${ownerName}"
- Owner NRC: "${ownerNrc}"
- License No: "${licNo}"
- File No: "${source.file_no_my || ""}"
- Business Address: "${bizAddr}"
- Issue Date: "${source.issue_date_my || ""}"
- Expiry Date: "${source.expiry_date_my || ""}"

Rules:
1. Translate the exact Owner Name "${ownerName}" phonetically. Do NOT invent or hardcode other names.
2. Translate Enterprise Name "${bizName}" and Business Type "${bizType}" accurately.
3. Romanize NRC: e.g. "၉/အမရ(နိုင်)၁၂၃၄၅၆" -> "9/AhMaRa(N)123456".
4. Convert dates to standard format (EN: "DD Month YYYY", JA: "YYYY年M月D日").
5. Return STRICT RAW JSON ONLY:
{
  "en": { "lic_no":"...","file_no":"...","biz_name":"...","biz_type":"...","owner_name":"...","owner_nrc":"...","biz_addr":"...","issue_date":"...","expiry_date":"..." },
  "ja": { "lic_no":"...","file_no":"...","biz_name":"...","biz_type":"...","owner_name":"...","owner_nrc":"...","biz_addr":"...","issue_date":"...","expiry_date":"..." }
}`;

  try {
    const parsed = await callGeminiJSON(prompt);
    console.log(`[Biz AI Success] Owner: "${parsed.en?.owner_name}"`);
    return res.json({ success: true, translations: parsed });
  } catch (err) {
    console.error("[Biz AI Error]:", err.message);
    return res.status(500).json({ success: false, message: "Translation failed" });
  }
});

// --- 3b. Tax Certificate EN <-> JP cross-language field sync ---
// The EN and JP Tax Certificate pages share values for fields that describe the same
// real-world fact (township, region, business name/type, officer name, certificate date,
// fiscal-years phrase) via sync-tax-certificate.js — but those fields are proper nouns and
// prose, not raw data, so copying the Latin text as-is into the Japanese document (or vice
// versa) is wrong: a Japanese certificate should show the township/officer name in Katakana
// and the date/phrase in Japanese convention, not untranslated English. This does that
// conversion. (Numbers/codes shared between the two pages — Letter Short No., Sponsor NRC,
// the fiscal-year labels/income/tax figures — need no translation and are copied directly by
// sync-tax-certificate.js without calling this endpoint at all.)
router.post("/translate-tax-certificate", async (req, res) => {
  const { direction, texts } = req.body || {};
  if (direction !== "en-to-ja" && direction !== "ja-to-en") {
    return res.status(400).json({ success: false, error: "Invalid direction" });
  }
  if (!texts || typeof texts !== "object" || Array.isArray(texts)) {
    return res.status(400).json({ success: false, error: "Invalid texts object" });
  }

  const cleanTexts = {};
  for (const [key, value] of Object.entries(texts)) {
    cleanTexts[key] = typeof value === "string" ? value.trim() : "";
  }
  if (!Object.values(cleanTexts).some((v) => v !== "")) {
    return res.json({ success: true, translated: cleanTexts });
  }

  const instructions =
    direction === "en-to-ja"
      ? `Convert the following English Tax Certificate field values into Japanese, for an official
Japanese-language document (this mirrors how this same certificate's other proper nouns —
e.g. the officer's name — are already shown in Katakana elsewhere in the document):
1. "township" and "region" are Myanmar place names romanized in English (e.g. "ChanMyaTharSi",
   "Mandalay") — transliterate them into Katakana, the way they're conventionally written in
   Japanese official documents (e.g. "チャンミャターシー", "マンダレー"), not literal word-for-word
   translation.
2. "officer" and "sponsor_name" are people's names — transliterate them into Katakana the
   same way.
3. "biz_name" (business/enterprise name) — transliterate into Katakana if it's a proper name;
   if it's a generic descriptive name, translate it naturally into Japanese instead.
4. "biz_type" (type of business, e.g. "Trading", "Retail Shop") — translate into natural
   Japanese business terminology.
5. "cert_date" — convert into Japanese date format "YYYY年M月D日" regardless of the input format.
6. "fy_phrase" (a short caption about the fiscal year(s) covered) — translate into natural
   Japanese phrasing.`
      : `Convert the following Japanese Tax Certificate field values into English, for the English
version of this same official document:
1. "township" and "region" are Myanmar place names written in Katakana — romanize them into
   standard English spelling (e.g. "チャンミャターシー" -> "ChanMyaTharSi", "マンダレー" -> "Mandalay").
2. "officer" and "sponsor_name" are people's names written in Katakana — romanize them into
   standard English spelling.
3. "biz_name" — romanize if it's a transliterated proper name; translate naturally into English
   if it's a generic descriptive name.
4. "biz_type" — translate into natural English business terminology.
5. "cert_date" — convert into English date format "Month D, YYYY" regardless of the input format.
6. "fy_phrase" — translate into natural English phrasing.`;

  const prompt = `You are a professional translator for official Myanmar/Japan immigration documents.

${instructions}

Rules:
- Only convert the fields listed above; every key in the input JSON object must appear in your
  output, translated per its own rule.
- Leave a field's value as an empty string if it was already empty.
- Return only a valid JSON object with the same keys as the input, no explanation, no markdown.

Input JSON:
${JSON.stringify(cleanTexts)}`;

  try {
    const translatedResults = await callGeminiJSON(prompt);
    const finalResults = {};
    for (const key of Object.keys(cleanTexts)) {
      const v = translatedResults[key];
      finalResults[key] = typeof v === "string" && v ? v : cleanTexts[key];
    }
    return res.json({ success: true, translated: finalResults });
  } catch (error) {
    console.error("[school] Tax Certificate Translation Error:", error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// --- NRC Manual Adjustments: keep the EN/JA "Manual Adjustments" columns of
// pages/notary-nrc.html in sync with each other. Those two columns both start
// out filled by performBackgroundAITranslate() (translated from the Myanmar
// source simultaneously, so they already match each other at that point) -
// this route handles the case the user reported: hand-correcting one language
// column afterwards didn't update the other at all. "nrc_number" isn't
// included here - it's already kept identical on both sides client-side
// (buildNRCString()'s romanized fallback), no AI translation needed. ---
router.post("/translate-nrc-manual", async (req, res) => {
  const { direction, texts } = req.body || {};
  if (direction !== "en-to-ja" && direction !== "ja-to-en") {
    return res.status(400).json({ success: false, error: "Invalid direction" });
  }
  if (!texts || typeof texts !== "object" || Array.isArray(texts)) {
    return res.status(400).json({ success: false, error: "Invalid texts object" });
  }

  const cleanTexts = {};
  for (const [key, value] of Object.entries(texts)) {
    cleanTexts[key] = typeof value === "string" ? value.trim() : "";
  }
  if (!Object.values(cleanTexts).some((v) => v !== "")) {
    return res.json({ success: true, translated: cleanTexts });
  }

  const instructions =
    direction === "en-to-ja"
      ? `Convert the following English NRC (National Registration Card) field values into
Japanese, for the Japanese-language column of an official notarized translation document:
1. "holder_name", "father_name", and "officer_name" are people's names romanized in English
   (e.g. "Aung Aung", "U Win Naing") - transliterate them into Katakana, the way names are
   conventionally written in Japanese official documents (e.g. "アウンアウン", "ウー・ウィン・ナイン").
2. "date_of_birth" and "issue_date" - convert into Japanese date format "YYYY年M月D日"
   regardless of the input format.
3. "race_religion" (e.g. "Bamar / Buddhist") - translate into natural Japanese
   (e.g. "ビルマ族 / 仏教").
4. "occupation" (e.g. "Student") - translate into natural Japanese (e.g. "学生").
5. "address" - translate into natural Japanese, keeping any romanized place names
   transliterated into Katakana rather than translated word-for-word.
6. "officer_rank" (e.g. "Township Immigration Officer") - translate into natural Japanese
   official terminology (e.g. "郡入国管理官").`
      : `Convert the following Japanese NRC (National Registration Card) field values into
English, for the English column of this same official notarized translation document:
1. "holder_name", "father_name", and "officer_name" are people's names written in Katakana -
   romanize them into standard English spelling.
2. "date_of_birth" and "issue_date" - convert into English date format "Month D, YYYY"
   regardless of the input format.
3. "race_religion" - translate into natural English (e.g. "Bamar / Buddhist").
4. "occupation" - translate into natural English (e.g. "Student").
5. "address" - translate into natural English, romanizing any transliterated place names.
6. "officer_rank" - translate into natural English official terminology
   (e.g. "Township Immigration Officer").`;

  const prompt = `You are a professional translator for official Myanmar/Japan immigration documents.

${instructions}

Rules:
- Only convert the fields listed above; every key in the input JSON object must appear in your
  output, translated per its own rule.
- Leave a field's value as an empty string if it was already empty.
- Return only a valid JSON object with the same keys as the input, no explanation, no markdown.

Input JSON:
${JSON.stringify(cleanTexts)}`;

  try {
    const translatedResults = await callGeminiJSON(prompt);
    const finalResults = {};
    for (const key of Object.keys(cleanTexts)) {
      const v = translatedResults[key];
      finalResults[key] = typeof v === "string" && v ? v : cleanTexts[key];
    }
    return res.json({ success: true, translated: finalResults });
  } catch (error) {
    console.error("[school] NRC Manual Adjustment Translation Error:", error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// --- 4. Tax Receipt docx generation ---
const val = (v) => (v === undefined || v === null ? "" : String(v).trim());

router.post("/generate-tax-docx", async (req, res) => {
  const { lang = "en", formData } = req.body || {};
  const dataObj = formData && typeof formData === "object" ? formData : req.body || {};

  try {
    const templateFile = lang === "ja" ? "Tax_ja.docx" : "Tax_en.docx";
    const templatePath = path.join(SCHOOL_DIR, "pages", "templates", templateFile);
    if (!fs.existsSync(templatePath)) {
      return res.status(404).json({ success: false, message: `${templateFile} not found at ${templatePath}` });
    }

    const content = fs.readFileSync(templatePath, "binary");
    const zip = new PizZip(content);
    const doc = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true, delimiters: { start: "{", end: "}" }, nullGetter: () => "" });

    const cleanInput = {
      book_no: val(dataObj.book_no), receipt_ref: val(dataObj.receipt_ref), tax_amount: val(dataObj.tax_amount),
      tax_year: val(dataObj.tax_year), sponsor_name: val(dataObj.sponsor_name), biz_name: val(dataObj.biz_name),
      biz_type: val(dataObj.biz_type), biz_address: val(dataObj.biz_address), taxpayer_no: val(dataObj.taxpayer_no),
      tax_words_en: val(dataObj.tax_words_en), bank_branch: val(dataObj.bank_branch), receipt_date: val(dataObj.receipt_date),
    };

    let jaData = { sponsor_kana: "", biz_name_ja: "", biz_type_ja: "", biz_address_ja: "", bank_branch_ja: "", taxpayer_no_ja: "", receipt_date_ja: "", tax_words_ja: "" };
    if (lang === "ja") {
      try {
        jaData = await geminiTranslateFieldsToJapanese(cleanInput);
      } catch (jaErr) {
        console.warn("[Tax JA translate failed, using blanks]:", jaErr.message);
      }
    }

    const renderData = {
      book_no: cleanInput.book_no, receipt_ref: cleanInput.receipt_ref, tax: cleanInput.tax_amount,
      tax_amount: cleanInput.tax_amount, tax_year: cleanInput.tax_year, label: cleanInput.tax_year,
      sponsor_name: cleanInput.sponsor_name, biz_name: cleanInput.biz_name, biz_type: cleanInput.biz_type,
      biz_address: cleanInput.biz_address, taxpayer_no: cleanInput.taxpayer_no, tax_words_en: cleanInput.tax_words_en,
      bank_branch: cleanInput.bank_branch, paid: cleanInput.receipt_date,
      sponsor_kana: val(jaData.sponsor_kana), biz_name_ja: val(jaData.biz_name_ja), biz_type_ja: val(jaData.biz_type_ja),
      biz_address_ja: val(jaData.biz_address_ja), bank_branch_ja: val(jaData.bank_branch_ja), taxpayer_no_ja: val(jaData.taxpayer_no_ja),
      receipt_date_ja: val(jaData.receipt_date_ja), tax_words_ja: val(jaData.tax_words_ja),
      y: { tax: cleanInput.tax_amount, taxpayer_no_en: cleanInput.taxpayer_no, bank_branch_en: cleanInput.bank_branch, paid_en: cleanInput.receipt_date, receipt_date_en: cleanInput.receipt_date, paid_ja: val(jaData.receipt_date_ja), label: cleanInput.tax_year },
      sponsor: { name_en: cleanInput.sponsor_name, kana: val(jaData.sponsor_kana) },
      biz: { name_en: cleanInput.biz_name, type_en: cleanInput.biz_type, address_en: cleanInput.biz_address, name_ja: val(jaData.biz_name_ja), type_ja: val(jaData.biz_type_ja), address_ja: val(jaData.biz_address_ja) },
    };

    doc.render(renderData);
    const buf = doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" });
    const safeBookNo = cleanInput.book_no || "Receipt";

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    res.setHeader("Content-Disposition", `attachment; filename="Tax_Receipt_${lang.toUpperCase()}_${safeBookNo}.docx"`);
    res.send(buf);
  } catch (error) {
    console.error("Tax Docx Error:", error);
    if (error.properties && Array.isArray(error.properties.errors)) {
      console.error("Docxtemplater Details:", JSON.stringify(error.properties.errors, null, 2));
    }
    res.status(500).json({ success: false, message: error.message, details: error.properties?.errors || null });
  }
});

// --- 5. NRC record save ---
router.post("/records", async (req, res) => {
  try {
    const {
      id, role_type = "student", holder_name_my, father_name_my, nrc_number_my,
      date_of_birth_my, blood_type, race_religion_my, address_my, translations,
    } = req.body;

    const record = {
      role_type, holder_name_my, father_name_my, nrc_number_my,
      date_of_birth_my, blood_type, race_religion_my, address_my,
      translations: translations || null,
    };

    const { recordId, recordUid } = await saveRecord("nrc", record, id);
    res.status(201).json({ success: true, recordId, recordUid });
  } catch (error) {
    console.error("Error inserting NRC record:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// --- 6. Household record save ---
router.post("/household-records", async (req, res) => {
  try {
    const { hh, members, id } = req.body;
    const record = { hh, members: members || [] };

    const { recordId, recordUid } = await saveRecord("household", record, id);
    res.status(201).json({ success: true, householdId: recordId, recordId, recordUid });
  } catch (error) {
    console.error("Error inserting household record:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// --- Business License autosave (pages/business-license.html, via
// autosave-simple.js) - generic { id, data } body, "data" being whatever
// fields the page is tracking, straight into the JSON record. ---
router.post("/business-license-records", async (req, res) => {
  try {
    const { id, data } = req.body;
    const { recordId, recordUid } = await saveRecord("business_license", data || {}, id);
    res.status(201).json({ success: true, recordId, recordUid });
  } catch (error) {
    console.error("Error saving business license record:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// --- Tax Receipt autosave (pages/tax.html, via autosave-simple.js) - same
// generic { id, data } shape as business-license-records above. ---
router.post("/tax-receipt-records", async (req, res) => {
  try {
    const { id, data } = req.body;
    const { recordId, recordUid } = await saveRecord("tax_receipt", data || {}, id);
    res.status(201).json({ success: true, recordId, recordUid });
  } catch (error) {
    console.error("Error saving tax receipt record:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// --- 7. Record lookup, by id (any form_type) ---
router.get("/records/:id", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM school_records WHERE id = ?", [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: "Record not found" });
    const row = rows[0];
    const data = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
    res.json({ success: true, id: row.id, recordUid: row.record_uid, formType: row.form_type, createdAt: row.created_at, data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// --- List records by form type (e.g. GET /api/records?type=nrc) ---
router.get("/records", async (req, res) => {
  try {
    const type = req.query.type;
    const [rows] = type
      ? await pool.query("SELECT id, record_uid, form_type, created_at FROM school_records WHERE form_type = ? ORDER BY id DESC LIMIT 200", [type])
      : await pool.query("SELECT id, record_uid, form_type, created_at FROM school_records ORDER BY id DESC LIMIT 200");
    res.json({ success: true, records: rows });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
