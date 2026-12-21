// pages/js/nrc-scan.js
//
// "Scan NRC Card to Auto-fill" feature for the Notary NRC Live Translation page.
//
// Runs OCR (Tesseract.js, Myanmar + English trained data) on photos of the front
// AND back of an NRC card (separate inputs — the two sides carry different
// fields) entirely in the browser, then uses pattern/label matching to pull out
// the CSC (NRC) number, name, father's name, dates, etc. and fill them into the
// existing form fields. OCR on a compact, mixed-script ID card is never perfect,
// so every auto-filled field is briefly highlighted, the raw recognized text is
// always available via "Show raw OCR text" for manual reading when a field is
// missed, and the user is expected to review everything before saving — this is
// a time-saving starting point, not a substitute for checking the card.
//
// Depends on: window.Tesseract (loaded from CDN), and the following globals
// already defined in js/script.js: myanmarTownshipsData, myanmarToEnglishDigits,
// englishToMyanmarDigits, handleRegionChange, buildNRCString, renderTemplatesFromFields,
// triggerAITranslateDebounce.

(function () {
  const NRC_TYPE_OPTIONS = ['(နိုင်)', '(ဧည့်)', '(ပြု)', '(သ)', '(သီ)'];

  function $(id) {
    return document.getElementById(id);
  }

  function setStatus(msg, kind) {
    const el = $('nrcScanStatus');
    if (!el) return;
    el.textContent = msg;
    el.className = 'scan-status' + (kind ? ' ' + kind : '');
  }

  // Briefly highlights a field that was just auto-filled so the user notices it
  // and knows to double-check it, then fades back to normal.
  function markAutoFilled(el) {
    if (!el) return;
    el.style.transition = 'background-color 2.5s ease';
    el.style.backgroundColor = '#fef9c3';
    setTimeout(() => { el.style.backgroundColor = ''; }, 3000);
  }

  function setFieldValue(id, value, { dispatch = true } = {}) {
    if (value === undefined || value === null) return false;
    const trimmed = String(value).trim();
    if (!trimmed) return false;
    const el = $(id);
    if (!el) return false;
    el.value = trimmed;
    markAutoFilled(el);
    if (dispatch) {
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return true;
  }

  // ---- Myanmar/English digit helpers (reuse the ones from script.js if present) ----
  function toMyDigits(str) {
    if (typeof englishToMyanmarDigits === 'function') return englishToMyanmarDigits(str);
    const map = { '0':'၀','1':'၁','2':'၂','3':'၃','4':'၄','5':'၅','6':'၆','7':'၇','8':'၈','9':'၉' };
    return String(str).replace(/[0-9]/g, c => map[c] || c);
  }
  function toEnDigits(str) {
    if (typeof myanmarToEnglishDigits === 'function') return myanmarToEnglishDigits(str);
    const map = { '၀':'0','၁':'1','၂':'2','၃':'3','၄':'4','၅':'5','၆':'6','၇':'7','၈':'8','၉':'9' };
    return String(str).replace(/[၀-၉]/g, c => map[c] || c);
  }

  // ---- NRC number parsing: "9/MaHtaNa(N)123456" or "၉/မထန(နိုင်)၁၂၃၄၅၆" ----
  // The "(type)" parentheses are made OPTIONAL and the township-code length range
  // is widened, because OCR very often drops the parentheses entirely or
  // mis-measures how many letters the township code has — a strict pattern that
  // requires both costs real matches for a modest gain in false-positive safety.
  function parseNrcNumber(text) {
    const re = /([0-9\u1040-\u1049]{1,2})\s*\/\s*([A-Za-z\u1000-\u109F]{2,10})\s*(?:\(\s*([A-Za-z\u1000-\u109F]{1,8})\s*\))?\s*([0-9\u1040-\u1049]{6})/;
    const m = text.match(re);
    if (!m) return null;
    return {
      regionDigits: toEnDigits(m[1]),
      townshipRaw: m[2],
      typeRaw: m[3] || null,
      serialDigits: toEnDigits(m[4]),
    };
  }

  // Picks the township in a region's list whose code string shares the most
  // characters with what OCR read, since OCR of the tiny printed township code
  // is the least reliable part of the card.
  function bestTownshipMatch(regionKey, raw) {
    const list = (typeof myanmarTownshipsData !== 'undefined' && myanmarTownshipsData[regionKey]) || [];
    if (!list.length) return null;
    const rawUpper = raw.toUpperCase();
    // Exact match against either script first.
    let exact = list.find(t => t.my === raw || t.en.toUpperCase() === rawUpper);
    if (exact) return exact;

    function overlapScore(a, b) {
      const setA = new Set(a);
      let score = 0;
      for (const ch of b) if (setA.has(ch)) score++;
      return score;
    }
    let best = null, bestScore = -1;
    list.forEach(t => {
      const score = Math.max(overlapScore(t.my, raw), overlapScore(t.en.toUpperCase(), rawUpper));
      if (score > bestScore) { bestScore = score; best = t; }
    });
    return best;
  }

  function bestTypeMatch(raw) {
    const stripped = `(${raw})`;
    let exact = NRC_TYPE_OPTIONS.find(o => o === stripped);
    if (exact) return exact;
    // Fall back to substring / first-character match against the Myanmar type words.
    const found = NRC_TYPE_OPTIONS.find(o => o.includes(raw) || raw.includes(o.replace(/[()]/g, '')));
    return found || NRC_TYPE_OPTIONS[0];
  }

  function applyNrcNumber(text) {
    const parsed = parseNrcNumber(text);
    if (!parsed) return false;

    const regionKey = toMyDigits(parsed.regionDigits) + '/';
    const regionEl = $('nrc_region');
    if (!regionEl || ![...regionEl.options].some(o => o.value === regionKey)) return false;

    regionEl.value = regionKey;
    markAutoFilled(regionEl);
    if (typeof handleRegionChange === 'function') handleRegionChange(); // rebuilds the township dropdown for this region

    const township = bestTownshipMatch(regionKey, parsed.townshipRaw);
    const tspEl = $('nrc_township');
    if (township && tspEl && [...tspEl.options].some(o => o.value === township.my)) {
      tspEl.value = township.my;
      markAutoFilled(tspEl);
    }

    const typeEl = $('nrc_type');
    if (typeEl && parsed.typeRaw) {
      // Only touch this field when OCR actually read a type word — forcing a
      // default guess when nothing was read would silently overwrite whatever
      // the user already had there with a potentially wrong value.
      typeEl.value = bestTypeMatch(parsed.typeRaw);
      markAutoFilled(typeEl);
    }

    setFieldValue('nrc_digits', toMyDigits(parsed.serialDigits), { dispatch: false });

    if (typeof buildNRCString === 'function') buildNRCString();
    return true;
  }

  // ---- Label-based field extraction ----
  // Looks for a line containing one of the label patterns and returns whatever
  // comes after the label on that line, or the next non-empty line if the label
  // sits on a line by itself (common when OCR splits the card's two columns).
  // usedLines tracks which line indices other fields have already claimed, so a
  // generic label like "Name" can't steal the value off a "Father Name" line
  // (and vice versa) when both happen to contain the word "name".
  function extractAfterLabel(lines, labelRegexes, usedLines) {
    for (let i = 0; i < lines.length; i++) {
      if (usedLines && usedLines.has(i)) continue;
      const line = lines[i];
      for (const re of labelRegexes) {
        const m = line.match(re);
        if (m) {
          const rest = line.slice(m.index + m[0].length).replace(/^[\s:：\-–—|\/]+/, '').trim();
          if (rest) {
            if (usedLines) usedLines.add(i);
            return rest;
          }
          for (let j = i + 1; j < lines.length; j++) {
            if (usedLines && usedLines.has(j)) continue;
            const next = lines[j].trim();
            if (next) {
              if (usedLines) { usedLines.add(i); usedLines.add(j); }
              return next;
            }
          }
        }
      }
    }
    return null;
  }

  function extractDateNear(lines, labelRegexes) {
    const dateRe = /([0-9\u1040-\u1049]{1,2})\s*[.\-\/]\s*([0-9\u1040-\u1049]{1,2})\s*[.\-\/]\s*([0-9\u1040-\u1049]{4})/;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (labelRegexes.some(re => re.test(line))) {
        const searchLines = [line, lines[i + 1] || ''];
        for (const sl of searchLines) {
          const m = sl.match(dateRe);
          if (m) {
            const d = toMyDigits(toEnDigits(m[1]).padStart(2, '0'));
            const mo = toMyDigits(toEnDigits(m[2]).padStart(2, '0'));
            const y = toMyDigits(toEnDigits(m[3]));
            return `${d}.${mo}.${y}`;
          }
        }
      }
    }
    return null;
  }

  const HEIGHT_RE = /(\d)\s*[\u2019']\s*(\d{1,2})\s*[\u201d"]?/;

  // Checks lines carrying a "height" label first, since that pattern (a lone
  // digit, an apostrophe, one or two digits) is generic enough to accidentally
  // match other stray numbers on the card if searched for across all the text.
  // Only falls back to a text-wide search if no labelled line has it.
  function extractHeight(lines, text) {
    for (const line of lines) {
      if (/height|အရပ်/i.test(line)) {
        const m = line.match(HEIGHT_RE);
        if (m) return `${m[1]}' ${m[2]}"`;
      }
    }
    const m = text.match(HEIGHT_RE);
    return m ? `${m[1]}' ${m[2]}"` : null;
  }

  function extractBloodType(lines) {
    for (const line of lines) {
      if (/blood|သွေး/i.test(line)) {
        const m = line.match(/\b(AB|A|B|O)\b/i);
        if (m) return m[1].toUpperCase();
      }
    }
    return null;
  }

  function applyLabeledFields(text) {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    let filledCount = 0;

    const usedLines = new Set();

    // Order matters: the more specific "Father Name" / "Officer Name" labels are
    // claimed first so the generic "Name" field can't grab their lines (OCR text
    // for all three contains the bare word "name").
    // Order matters: more specific labels are claimed first (see usedLines)
    // so a generic word can't steal a line meant for a more specific field.
    // Each field lists several real-world label variants, since cards and OCR
    // runs differ in wording, abbreviation and spacing.
    const fieldMap = [
      { id: 'father_name_my', labels: [
        /father'?s?\s*name/i, /name\s+of\s+father/i, /\bf\.?\s*name\b/i, /\bfather\b/i,
        /အဘအမည်/, /\bအဘ\b/,
      ] },
      { id: 'officer_name_my', labels: [
        /(?:issuing\s+)?officer'?s?\s*name/i, /name\s+of\s+(?:issuing\s+)?officer/i,
        /အရာရှိအမည်/,
      ] },
      { id: 'holder_name_my', labels: [/\bfull\s*name\b/i, /\bname\b/i, /အမည်/] },
      { id: 'race_religion_my', labels: [
        /race\s*(?:\/|&|and)?\s*religion/i, /\brace\b/i, /\breligion\b/i, /\bnationality\b/i,
        /လူမျိုး/, /ဘာသာ/,
      ] },
      { id: 'distinguished_marks', labels: [
        /distinguish(?:ing|ed)?\s*marks?/i, /identification\s*marks?/i, /special\s*marks?/i,
        /အမှတ်အသား/,
      ] },
      { id: 'officer_rank_my', labels: [/officer'?s?\s*rank/i, /\brank\b/i, /designation/i, /အရာရှိရာထူး|ရာထူး/] },
      { id: 'card_sr_no', labels: [/serial\s*no\.?/i, /\bsr\.?\s*no\.?/i, /\bs\.?\s*no\.?/i, /စဉ်အမှတ်/] },
      { id: 'cert_no', labels: [/certificate\s*no\.?/i, /\bcert\.?\s*no\.?/i, /လက်မှတ်နံပါတ်/] },
      { id: 'occupation_my', labels: [/occupation/i, /profession/i, /အလုပ်အကိုင်/] },
      { id: 'address_my', labels: [/\baddress\b/i, /residen(?:ce|tial)/i, /နေရပ်လိပ်စာ|လိပ်စာ/] },
    ];

    fieldMap.forEach(({ id, labels }) => {
      const val = extractAfterLabel(lines, labels, usedLines);
      if (val && setFieldValue(id, val)) filledCount++;
    });

    const dob = extractDateNear(lines, [/date\s*of\s*birth/i, /\bd\.?\s*o\.?\s*b\.?\b/i, /birth\s*date/i, /မွေးသက္ကရာဇ်/]);
    if (dob && setFieldValue('date_of_birth_my', dob)) filledCount++;

    const issueDate = extractDateNear(lines, [/date\s*of\s*issue/i, /issue\s*date/i, /issued\s*on/i, /ထုတ်ပေးသည့်/]);
    if (issueDate && setFieldValue('issue_date_my', issueDate)) filledCount++;

    const height = extractHeight(lines, text);
    if (height && setFieldValue('height_my', height)) filledCount++;

    const blood = extractBloodType(lines);
    if (blood) {
      const el = $('blood_type');
      if (el && [...el.options].some(o => o.value === blood)) {
        el.value = blood;
        markAutoFilled(el);
        el.dispatchEvent(new Event('change', { bubbles: true }));
        filledCount++;
      }
    }

    return filledCount;
  }

  async function runOcr(file, onProgress) {
    if (typeof Tesseract === 'undefined') {
      throw new Error('OCR engine failed to load (check your internet connection) — Tesseract.js is unavailable.');
    }
    const { data } = await Tesseract.recognize(file, 'mya+eng', {
      logger: (m) => {
        if (m.status && typeof m.progress === 'number') {
          onProgress(`${m.status.replace(/_/g, ' ')}… ${Math.round(m.progress * 100)}%`);
        }
      },
    });
    return data.text || '';
  }

  function showRawText(text) {
    const box = $('nrcScanRawText');
    const toggle = $('btnToggleRawText');
    if (box) box.value = text || '(no text recognized)';
    if (toggle) toggle.style.display = text ? '' : 'none';
  }

  // Myanmar NRC cards carry different fields on each side (number, name, father's
  // name, DOB, height, blood type and religion are on the front; address, serial
  // and certificate numbers, occupation, issue date and the issuing officer's
  // details are on the back) — one photo can only ever supply half the fields,
  // so this scans whichever of the two images were provided and pools their text.
  async function scanNrcCard() {
    const frontFile = $('nrcScanInputFront') && $('nrcScanInputFront').files[0];
    const backFile = $('nrcScanInputBack') && $('nrcScanInputBack').files[0];
    if (!frontFile && !backFile) {
      setStatus('ကျေးဇူးပြု၍ အနည်းဆုံး ဓာတ်ပုံတစ်ပုံ ရွေးပါ (Please choose at least one photo — front or back).', 'error');
      return;
    }

    const btn = $('btnScanNrc');
    if (btn) btn.disabled = true;
    showRawText('');

    try {
      let frontText = '', backText = '';
      if (frontFile) {
        setStatus('ရှေ့ဘက်ကို ဖတ်နေသည်… (Scanning front side…)');
        frontText = await runOcr(frontFile, (p) => setStatus(`ရှေ့ဘက် (Front): ${p}`));
      }
      if (backFile) {
        setStatus('နောက်ဘက်ကို ဖတ်နေသည်… (Scanning back side…)');
        backText = await runOcr(backFile, (p) => setStatus(`နောက်ဘက် (Back): ${p}`));
      }

      const combinedText = [frontText, backText].filter(Boolean).join('\n\n');
      showRawText(
        (frontFile ? '===== FRONT =====\n' + (frontText || '(nothing recognized)') + '\n\n' : '') +
        (backFile ? '===== BACK =====\n' + (backText || '(nothing recognized)') : '')
      );

      let filled = 0;
      if (applyNrcNumber(combinedText)) filled++;
      filled += applyLabeledFields(combinedText);

      if (typeof renderTemplatesFromFields === 'function') renderTemplatesFromFields();
      if (typeof triggerAITranslateDebounce === 'function') triggerAITranslateDebounce();

      if (filled > 0) {
        setStatus(`✅ ပြီးစီးပါပြီ — ${filled} အကွက်ကို အလိုအလျောက်ဖြည့်ထားပါသည်။ ကျေးဇူးပြု၍ စစ်ဆေးပါ။ (Auto-filled ${filled} field${filled === 1 ? '' : 's'} — please review before saving. If something's missing, check "Show raw OCR text" below.)`, 'done');
      } else {
        setStatus('⚠️ ကဒ်ပြားပေါ်ရှိ အချက်အလက်များကို မရှာတွေ့ပါ — "Show raw OCR text" ကိုနှိပ်ပြီး ဖတ်ရသောစာသားကို ကြည့်ပါ (Could not confidently read any fields — click "Show raw OCR text" below to see what was actually read, or try a clearer, well-lit, straight-on photo).', 'error');
      }
    } catch (err) {
      console.error('NRC scan failed:', err);
      setStatus('❌ ဖတ်ရာတွင် အမှားတစ်ခု ဖြစ်ပွားခဲ့သည်: ' + (err && err.message ? err.message : err), 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function updateScanButtonEnabled() {
    const btn = $('btnScanNrc');
    const frontEl = $('nrcScanInputFront');
    const backEl = $('nrcScanInputBack');
    const hasFront = frontEl && frontEl.files && frontEl.files.length > 0;
    const hasBack = backEl && backEl.files && backEl.files.length > 0;
    if (btn) btn.disabled = !(hasFront || hasBack);
  }

  function handleFileChange(slot) {
    return function (e) {
      const file = e.target.files && e.target.files[0];
      const preview = $('nrcScanPreview' + slot);
      if (preview) {
        if (!file) {
          preview.src = '';
          preview.classList.remove('visible');
        } else {
          const reader = new FileReader();
          reader.onload = (ev) => {
            preview.src = ev.target.result;
            preview.classList.add('visible');
          };
          reader.readAsDataURL(file);
        }
      }
      updateScanButtonEnabled();
      setStatus('');
    };
  }

  function toggleRawText() {
    const wrap = $('nrcScanRawWrap');
    if (wrap) wrap.classList.toggle('visible');
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
      const frontInput = $('nrcScanInputFront');
      const backInput = $('nrcScanInputBack');
      const btn = $('btnScanNrc');
      const rawToggle = $('btnToggleRawText');
      if (frontInput) frontInput.addEventListener('change', handleFileChange('Front'));
      if (backInput) backInput.addEventListener('change', handleFileChange('Back'));
      if (btn) btn.addEventListener('click', scanNrcCard);
      if (rawToggle) rawToggle.addEventListener('click', toggleRawText);
    });
  }

  // Exposed for debugging / potential reuse from other pages.
  if (typeof window !== 'undefined') window.scanNrcCard = scanNrcCard;

  // Test hook only: lets the automated test suite (test/nrc-scan-logic.test.js)
  // exercise the real parsing/matching functions directly, with no browser and
  // no copy-pasted duplicate of this logic to drift out of sync. Has no effect
  // in the browser, where `module` does not exist.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      parseNrcNumber, bestTownshipMatch, bestTypeMatch,
      extractAfterLabel, extractDateNear, extractHeight, extractBloodType,
      toMyDigits, toEnDigits,
    };
  }
})();
