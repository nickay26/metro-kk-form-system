// Generic localStorage + backend autosave for the simpler School Forms pages
// that had no persistence at all before this (business-license.html, tax.html)
// - unlike keihishibenshyou.html/Supporterfull.html/household.html/
// notary-nrc.html, which each have their own bespoke save logic already.
//
// Usage: once the fields you want tracked exist in the DOM, call
//   window.initSimpleAutosave({
//     storageKey: "<unique localStorage key for this page's draft>",
//     fieldIds: ["id1", "id2", ...],   // every input/textarea/select to track
//     endpoint: "/school/api/...",     // POST { id, data } here; expects { success, recordId }
//     statusElId: "autosaveStatus",    // optional: id of an element to show Saving…/Saved in
//     debounceMs: 1200,                // optional, defaults to 1200
//   });
// Values are restored from the local draft immediately (before the first
// render a user sees), then kept in sync with the server on a debounce after
// every edit - the same pattern already used elsewhere in School Forms
// (household.html, keihishibenshyou.html, notary-nrc.html).
(function () {
  window.initSimpleAutosave = function (config) {
    const { storageKey, fieldIds, endpoint, statusElId, debounceMs = 1200 } = config;
    let timer = null;
    let recordId = null;
    let saving = false;
    let initializing = true;

    function setStatus(msg) {
      if (!statusElId) return;
      const el = document.getElementById(statusElId);
      if (el) el.innerText = msg;
    }

    function collect() {
      const data = {};
      fieldIds.forEach((id) => {
        const el = document.getElementById(id);
        if (el) data[id] = el.value;
      });
      return data;
    }

    function persistLocal() {
      try {
        localStorage.setItem(storageKey, JSON.stringify({ recordId, data: collect() }));
      } catch (e) { /* storage blocked/full - server autosave below still runs */ }
    }

    function restoreLocal() {
      let draft;
      try { draft = JSON.parse(localStorage.getItem(storageKey) || "null"); } catch (e) { return; }
      if (!draft) return;
      recordId = draft.recordId || null;
      if (draft.data) {
        Object.keys(draft.data).forEach((id) => {
          const el = document.getElementById(id);
          if (el && draft.data[id]) {
            el.value = draft.data[id];
            // Let the page's own script (live preview / client-side translate)
            // react to the restored value the same way it would to real typing.
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          }
        });
      }
    }

    async function saveToServer() {
      if (saving) return; // a save is already in flight; the next debounce will catch any newer edits
      saving = true;
      setStatus("● Saving…");
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: recordId, data: collect() }),
        });
        const result = await res.json().catch(() => null);
        if (result && result.success) {
          recordId = result.recordId || recordId;
          persistLocal();
          setStatus("● Saved");
        } else {
          setStatus("⚠ Save failed");
        }
      } catch (e) {
        setStatus("⚠ Save failed (offline?)");
      } finally {
        saving = false;
      }
    }

    function schedule() {
      if (initializing) return;
      persistLocal();
      setStatus("● Saving…");
      clearTimeout(timer);
      timer = setTimeout(saveToServer, debounceMs);
    }

    restoreLocal();
    fieldIds.forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener("input", schedule);
        el.addEventListener("change", schedule);
      }
    });
    // Restoring the draft above triggers the same 'input'/'change' listeners
    // other page scripts attached (so their own live preview updates to match
    // the restored values) - but must not itself count as an edit and kick
    // off an autosave before the page has even finished loading.
    initializing = false;
  };
})();
