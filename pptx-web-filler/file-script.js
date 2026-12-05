(() => {
  // Only run on Chrome's native directory listing pages (they always contain a table or addRow script)
  const isDirectoryListing =
    document.querySelector("table") !== null &&
    (document.title.startsWith("Index of") || document.body.innerHTML.includes("addRow("));

  if (!isDirectoryListing) return;

  const PWA_URL = "https://atauxel.vercel.app/";

  // State
  let items = [];
  let searchQuery = "";
  let sortBy = localStorage.getItem("fe_sortBy") || "date";
  let sortAsc = localStorage.getItem("fe_sortAsc") !== null
    ? localStorage.getItem("fe_sortAsc") === "true"
    : false;
  let foldersFirst = localStorage.getItem("fe_foldersFirst") !== null
    ? localStorage.getItem("fe_foldersFirst") === "true"
    : false;
  let officeLaunchEnabled = localStorage.getItem("fe_officeLaunch") !== null
    ? localStorage.getItem("fe_officeLaunch") === "true"
    : true;
  let viewMode = localStorage.getItem("fe_viewMode") || "list"; // 'list' | 'grid'
  let theme = localStorage.getItem("fe_theme") || "dark"; // 'dark' | 'light'

  // Multi-select state
  let selectMode = localStorage.getItem("fe_selectMode") === "true";
  let selectedHrefSet = new Set();
  let lastClickedIndex = null;
  let currentVisibleList = [];

  const OFFICE_SCHEMES = {
    doc: "ms-word:ofe|u|",
    docx: "ms-word:ofe|u|",
    xls: "ms-excel:ofe|u|",
    xlsx: "ms-excel:ofe|u|",
    ppt: "ms-powerpoint:ofe|u|",
    pptx: "ms-powerpoint:ofe|u|",
  };

  function isOfficeDoc(ext) {
    return Object.prototype.hasOwnProperty.call(OFFICE_SCHEMES, ext);
  }

  function getOfficeUri(fileUrl, ext) {
    const prefix = OFFICE_SCHEMES[ext];
    if (!prefix) return fileUrl;
    return `${prefix}${fileUrl}`;
  }

  // Parse Chrome's native directory DOM (reads data-value attributes if Chrome sets them, plus all date/time cells)
  function parseDirectory() {
    const rows = document.querySelectorAll("tbody tr");
    const parsed = [];

    rows.forEach((row) => {
      const link = row.querySelector("a");
      if (!link) return;

      const rawName = link.textContent.trim();
      if (rawName === "../" || rawName === "[parent directory]") return;

      const href = link.getAttribute("href");
      const isDir = href.endsWith("/") || link.classList.contains("dir");
      const cellEls = Array.from(row.querySelectorAll("td"));
      const cells = cellEls.map((c) => c.textContent.trim());

      const nameCell = cells[0] || rawName;
      let sizeText = "";
      let sizeBytes = 0;
      let dateParts = [];
      let rawTimestamp = 0;

      for (let i = 1; i < cellEls.length; i++) {
        const el = cellEls[i];
        const val = cells[i];
        const dataVal = el.getAttribute("data-value");

        if (!val && !dataVal) continue;

        if (!sizeText && (/^[\d.]+\s*[KMGT]?B$/i.test(val) || (dataVal && /^\d+$/.test(dataVal) && i === 1))) {
          sizeText = val;
          sizeBytes = dataVal && /^\d+$/.test(dataVal) ? parseInt(dataVal, 10) : parseSizeToBytes(val);
        } else {
          if (val) dateParts.push(val);
          if (dataVal && /^\d{9,}$/.test(dataVal)) {
            const num = parseInt(dataVal, 10);
            rawTimestamp = num < 1e12 ? num * 1000 : num;
          }
        }
      }

      const dateText = dateParts.join(" ").trim();
      const timestamp = rawTimestamp || parseDateToTimestamp(dateText);

      const cleanName = isDir ? nameCell.replace(/\/$/, "") : nameCell;
      const ext = isDir ? "" : (cleanName.split(".").pop() || "").toLowerCase();

      parsed.push({
        name: cleanName,
        href: link.href,
        isDir,
        ext,
        sizeText: isDir ? "—" : sizeText || "0 B",
        sizeBytes,
        dateText: dateText || "—",
        timestamp,
      });
    });

    return parsed;
  }

  function parseDateToTimestamp(dateStr) {
    if (!dateStr) return 0;

    const direct = Date.parse(dateStr);
    if (!Number.isNaN(direct)) return direct;

    const cleaned = dateStr.replace(/,/g, " ").replace(/\s+/g, " ").trim();
    const cleanedParsed = Date.parse(cleaned);
    if (!Number.isNaN(cleanedParsed)) return cleanedParsed;

    const dmyMatch = cleaned.match(
      /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?$/i
    );
    if (dmyMatch) {
      let day = parseInt(dmyMatch[1], 10);
      let month = parseInt(dmyMatch[2], 10);
      let year = parseInt(dmyMatch[3], 10);
      if (year < 100) year += year >= 70 ? 1900 : 2000;

      if (month > 12 && day <= 12) {
        const tmp = day;
        day = month;
        month = tmp;
      }

      let hours = dmyMatch[4] ? parseInt(dmyMatch[4], 10) : 0;
      const minutes = dmyMatch[5] ? parseInt(dmyMatch[5], 10) : 0;
      const seconds = dmyMatch[6] ? parseInt(dmyMatch[6], 10) : 0;
      const ampm = dmyMatch[7] ? dmyMatch[7].toUpperCase() : null;

      if (ampm === "PM" && hours < 12) hours += 12;
      if (ampm === "AM" && hours === 12) hours = 0;

      const dt = new Date(year, month - 1, day, hours, minutes, seconds);
      if (!Number.isNaN(dt.getTime())) return dt.getTime();
    }

    return 0;
  }

  function parseSizeToBytes(str) {
    if (!str) return 0;
    const match = str.match(/^([\d.]+)\s*([KMGT]?B)$/i);
    if (!match) return 0;
    const val = parseFloat(match[1]);
    const unit = match[2].toUpperCase();
    const mult = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
    return val * (mult[unit] || 1);
  }

  function getFileIcon(item) {
    if (item.isDir) return "📁";
    const map = {
      jpg: "🖼️", jpeg: "🖼️", png: "🖼️", gif: "🖼️", webp: "🖼️", svg: "🎨", psd: "🎨", cdr: "🎨",
      mp4: "🎬", mkv: "🎬", mov: "🎬", avi: "🎬", webm: "🎬",
      mp3: "🎵", wav: "🎵", flac: "🎵", ogg: "🎵",
      pdf: "📕", doc: "📘", docx: "📘", txt: "📄", md: "📄", rtf: "📄",
      xls: "📗", xlsx: "📗", csv: "📗",
      ppt: "📙", pptx: "📙",
      zip: "📦", rar: "📦", "7z": "📦", tar: "📦", gz: "📦",
      js: "📜", ts: "📜", html: "🌐", css: "🎨", json: "⚙️", py: "🐍", rs: "🦀", exe: "⚡",
    };
    return map[item.ext] || "📄";
  }

  function getTargetHref(item) {
    if (!item.isDir && officeLaunchEnabled && isOfficeDoc(item.ext)) {
      return getOfficeUri(item.href, item.ext);
    }
    return item.href;
  }

  function getOfficeBadge(item) {
    if (!item.isDir && officeLaunchEnabled && isOfficeDoc(item.ext)) {
      const appName = { doc: "Word", docx: "Word", xls: "Excel", xlsx: "Excel", ppt: "PowerPoint", pptx: "PowerPoint" }[item.ext];
      return `<span class="fe-badge">Open in ${appName}</span>`;
    }
    return "";
  }

  function isImage(ext) {
    return ["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp"].includes(ext);
  }

  function buildBreadcrumbs() {
    const url = new URL(window.location.href);
    const parts = url.pathname.split("/").filter(Boolean);
    let currentPath = "file:///";
    const crumbs = [`<a href="file:///">Root</a>`];

    parts.forEach((part) => {
      currentPath += part + "/";
      const decoded = decodeURIComponent(part);
      crumbs.push(`<span class="sep">/</span><a href="${currentPath}">${escapeHtml(decoded)}</a>`);
    });

    return crumbs.join("");
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, (m) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[m]));
  }

  function getParentHref() {
    const url = new URL(window.location.href);
    if (url.pathname === "/" || /^\/[A-Za-z]:\/?$/.test(url.pathname)) return null;
    return new URL("..", url).href;
  }

  function getFilteredAndSorted() {
    const q = searchQuery.toLowerCase();
    const filtered = items.filter((item) => item.name.toLowerCase().includes(q));

    return filtered.sort((a, b) => {
      if (foldersFirst && a.isDir !== b.isDir) {
        return a.isDir ? -1 : 1;
      }

      let cmp = 0;
      if (sortBy === "name") {
        cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
      } else if (sortBy === "size") {
        cmp = a.sizeBytes - b.sizeBytes;
      } else if (sortBy === "date") {
        cmp = a.timestamp - b.timestamp;
      } else if (sortBy === "type") {
        cmp = a.ext.localeCompare(b.ext) || a.name.localeCompare(b.name);
      }

      if (cmp === 0) {
        cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
      }

      return sortAsc ? cmp : -cmp;
    });
  }

  function getSelectedItems() {
    return items.filter((item) => !item.isDir && selectedHrefSet.has(item.href));
  }

  function toggleItemSelection(href, shiftKey = false, visibleIndex = null) {
    const targetItem = items.find((i) => i.href === href && !i.isDir);
    if (!targetItem) return;

    if (!selectMode) {
      selectMode = true;
      localStorage.setItem("fe_selectMode", "true");
      const toggleBtn = document.getElementById("fe-select-mode");
      if (toggleBtn) toggleBtn.classList.add("active");
    }

    if (shiftKey && lastClickedIndex !== null && visibleIndex !== null) {
      const start = Math.min(lastClickedIndex, visibleIndex);
      const end = Math.max(lastClickedIndex, visibleIndex);
      const shouldSelect = !selectedHrefSet.has(href);

      for (let i = start; i <= end; i++) {
        const candidate = currentVisibleList[i];
        if (candidate && !candidate.isDir) {
          if (shouldSelect) {
            selectedHrefSet.add(candidate.href);
          } else {
            selectedHrefSet.delete(candidate.href);
          }
        }
      }
    } else {
      if (selectedHrefSet.has(href)) {
        selectedHrefSet.delete(href);
      } else {
        selectedHrefSet.add(href);
      }
    }

    if (visibleIndex !== null) {
      lastClickedIndex = visibleIndex;
    }

    render();
  }

  function selectAllVisibleFiles() {
    const visibleFiles = currentVisibleList.filter((i) => !i.isDir);
    const allSelected = visibleFiles.length > 0 && visibleFiles.every((f) => selectedHrefSet.has(f.href));

    if (allSelected) {
      visibleFiles.forEach((f) => selectedHrefSet.delete(f.href));
    } else {
      visibleFiles.forEach((f) => selectedHrefSet.add(f.href));
    }
    render();
  }

  function clearSelection() {
    selectedHrefSet.clear();
    lastClickedIndex = null;
    render();
  }

  function loadSelectedToPwa() {
    const selected = getSelectedItems();
    if (selected.length === 0) return;

    const payload = {
      sourcePage: window.location.href,
      sourceDir: decodeURIComponent(new URL(window.location.href).pathname),
      loadedAt: new Date().toISOString(),
      files: selected.map((f) => ({
        name: f.name,
        href: f.href,
        ext: f.ext,
        sizeText: f.sizeText,
        sizeBytes: f.sizeBytes,
        dateText: f.dateText,
        timestamp: f.timestamp,
      })),
    };

    // Store payload in localStorage as well in case the PWA reads from same-origin/extension/script context
    try {
      localStorage.setItem("fe_pwa_pending_files", JSON.stringify(payload));
    } catch (_) {
      // Ignore storage quota errors
    }

    // Encode payload into URL query/hash so https://atauxel.vercel.app/ receives it directly on load
    const encoded = encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(payload)))));
    const targetUrl = new URL(PWA_URL);
    targetUrl.searchParams.set("loadFiles", encoded);

    // Fallback hash if query string gets very long with many files
    if (targetUrl.toString().length > 32000) {
      targetUrl.searchParams.delete("loadFiles");
      targetUrl.hash = `loadFiles=${encoded}`;
    }

    window.open(targetUrl.toString(), "_blank", "noopener");
  }

  function renderSelectionBar() {
    const bar = document.getElementById("fe-selection-bar");
    if (!bar) return;

    const selected = getSelectedItems();
    const visibleFiles = currentVisibleList.filter((i) => !i.isDir);
    const totalBytes = selected.reduce((acc, f) => acc + (Number.isFinite(f.sizeBytes) ? f.sizeBytes : 0), 0);
    const formattedTotalSize =
      totalBytes >= 1024 ** 3
        ? `${(totalBytes / 1024 ** 3).toFixed(2)} GB`
        : totalBytes >= 1024 ** 2
        ? `${(totalBytes / 1024 ** 2).toFixed(2)} MB`
        : totalBytes >= 1024
        ? `${(totalBytes / 1024).toFixed(1)} KB`
        : `${totalBytes} B`;

    bar.classList.toggle("visible", selectMode || selected.length > 0);
    bar.innerHTML = `
      <div class="fe-sel-info">
        <strong>${selected.length}</strong> file${selected.length === 1 ? "" : "s"} selected
        ${selected.length > 0 ? `<span class="fe-sel-size">(${formattedTotalSize})</span>` : ""}
      </div>
      <div class="fe-sel-actions">
        <button id="fe-select-all" class="fe-btn" ${visibleFiles.length === 0 ? "disabled" : ""}>
          ${visibleFiles.length > 0 && visibleFiles.every((f) => selectedHrefSet.has(f.href)) ? "Unselect All" : "Select All Files"}
        </button>
        <button id="fe-clear-sel" class="fe-btn" ${selected.length === 0 ? "disabled" : ""}>Clear</button>
        <button id="fe-load-pwa" class="fe-btn fe-btn-primary" ${selected.length === 0 ? "disabled" : ""}>
          🚀 Load (${selected.length}) to atauxel
        </button>
      </div>
    `;

    document.getElementById("fe-select-all")?.addEventListener("click", selectAllVisibleFiles);
    document.getElementById("fe-clear-sel")?.addEventListener("click", clearSelection);
    document.getElementById("fe-load-pwa")?.addEventListener("click", loadSelectedToPwa);
  }

  function render() {
    const list = getFilteredAndSorted();
    currentVisibleList = list;
    const parentHref = getParentHref();
    const folderCount = list.filter((i) => i.isDir).length;
    const fileCount = list.length - folderCount;

    let contentHtml = "";

    if (list.length === 0 && !parentHref) {
      contentHtml = `<div class="fe-empty">No files or folders match your filter.</div>`;
    } else if (viewMode === "list") {
      const parentRow = parentHref
        ? `<a class="fe-row fe-is-dir" href="${parentHref}">
            ${selectMode ? `<span class="fe-check-spacer"></span>` : ""}
            <span class="fe-icon">⬆️</span>
            <span class="fe-name">.. (Parent Directory)</span>
            <span class="fe-size">—</span>
            <span class="fe-date">—</span>
          </a>`
        : "";

      const rowsHtml = list
        .map((item, idx) => {
          const isChecked = !item.isDir && selectedHrefSet.has(item.href);
          const checkboxHtml = !item.isDir
            ? `<label class="fe-check-wrap" title="Select file">
                 <input type="checkbox" class="fe-checkbox" data-href="${escapeHtml(item.href)}" data-idx="${idx}" ${isChecked ? "checked" : ""} />
               </label>`
            : selectMode
            ? `<span class="fe-check-spacer"></span>`
            : "";

          return `
          <div class="fe-row ${item.isDir ? "fe-is-dir" : ""} ${isChecked ? "fe-selected" : ""}">
            ${checkboxHtml}
            <span class="fe-icon">${getFileIcon(item)}</span>
            <a class="fe-name" href="${getTargetHref(item)}" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}${getOfficeBadge(item)}</a>
            <span class="fe-size">${escapeHtml(item.sizeText)}</span>
            <span class="fe-date">${escapeHtml(item.dateText)}</span>
          </div>`;
        })
        .join("");

      contentHtml = `
        <div class="fe-list">
          <div class="fe-row fe-header-row">
            ${selectMode ? `<span></span>` : ""}
            <span></span>
            <span>Name</span>
            <span style="text-align:right">Size</span>
            <span style="text-align:right">Modified</span>
          </div>
          ${parentRow}
          ${rowsHtml}
        </div>`;
    } else {
      const parentCard = parentHref
        ? `<a class="fe-card fe-is-dir" href="${parentHref}">
            <div class="fe-thumb-box"><span class="fe-big-icon">⬆️</span></div>
            <div class="fe-name">.. (Up)</div>
            <div class="fe-meta">Parent Folder</div>
          </a>`
        : "";

      const cardsHtml = list
        .map((item, idx) => {
          const isChecked = !item.isDir && selectedHrefSet.has(item.href);
          const checkboxHtml = !item.isDir
            ? `<label class="fe-card-check" title="Select file">
                 <input type="checkbox" class="fe-checkbox" data-href="${escapeHtml(item.href)}" data-idx="${idx}" ${isChecked ? "checked" : ""} />
               </label>`
            : "";

          const preview =
            !item.isDir && isImage(item.ext)
              ? `<img src="${item.href}" loading="lazy" alt="${escapeHtml(item.name)}" />`
              : `<span class="fe-big-icon">${getFileIcon(item)}</span>`;

          return `
            <div class="fe-card ${item.isDir ? "fe-is-dir" : ""} ${isChecked ? "fe-selected" : ""}">
              ${checkboxHtml}
              <a class="fe-card-link" href="${getTargetHref(item)}">
                <div class="fe-thumb-box">${preview}</div>
                <div class="fe-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
                <div class="fe-meta">${item.isDir ? "Folder" : escapeHtml(item.sizeText)}${getOfficeBadge(item)}</div>
              </a>
            </div>`;
        })
        .join("");

      contentHtml = `<div class="fe-grid">${parentCard}${cardsHtml}</div>`;
    }

    const contentEl = document.getElementById("fe-content");
    contentEl.innerHTML = contentHtml;

    // Bind checkbox events
    contentEl.querySelectorAll(".fe-checkbox").forEach((cb) => {
      cb.addEventListener("click", (e) => {
        e.stopPropagation();
        const href = cb.getAttribute("data-href");
        const idx = parseInt(cb.getAttribute("data-idx"), 10);
        toggleItemSelection(href, e.shiftKey, Number.isNaN(idx) ? null : idx);
      });
    });

    const sortLabel =
      sortBy === "date"
        ? sortAsc ? "Modified (Oldest first)" : "Modified (Newest first)"
        : `${sortBy} (${sortAsc ? "Asc" : "Desc"})`;
    document.getElementById("fe-stats-text").textContent =
      `${folderCount} folder${folderCount !== 1 ? "s" : ""}, ${fileCount} file${fileCount !== 1 ? "s" : ""} • Sorted by ${sortLabel}`;

    renderSelectionBar();
  }

  function init() {
    items = parseDirectory();
    document.body.classList.add("fe-active");
    if (theme === "light") document.body.classList.add("fe-light");

    const app = document.createElement("div");
    app.id = "fe-app";
    app.innerHTML = `
      <div class="fe-header">
        <div class="fe-breadcrumbs">${buildBreadcrumbs()}</div>
        <div class="fe-controls">
          <input type="text" id="fe-search" class="fe-search" placeholder="Filter files (Press /)..." />
          <button id="fe-select-mode" class="fe-btn ${selectMode ? "active" : ""}" title="Toggle multi-file selection mode">☑️ Select</button>
          <select id="fe-sort" class="fe-select">
            <option value="date" ${sortBy === "date" ? "selected" : ""}>Sort: Modified</option>
            <option value="name" ${sortBy === "name" ? "selected" : ""}>Sort: Name</option>
            <option value="size" ${sortBy === "size" ? "selected" : ""}>Sort: Size</option>
            <option value="type" ${sortBy === "type" ? "selected" : ""}>Sort: Type</option>
          </select>
          <button id="fe-dir" class="fe-btn" title="Toggle Ascending/Descending">${sortAsc ? "⬆️ Asc" : "⬇️ Desc"}</button>
          <button id="fe-folders-first" class="fe-btn ${foldersFirst ? "active" : ""}" title="Group folders before files">📁 Folders First</button>
          <button id="fe-office" class="fe-btn ${officeLaunchEnabled ? "active" : ""}" title="Launch .docx/.xlsx/.pptx in Word/Excel/PowerPoint">📄 Office Apps</button>
          <button id="fe-view-list" class="fe-btn ${viewMode === "list" ? "active" : ""}">☰ List</button>
          <button id="fe-view-grid" class="fe-btn ${viewMode === "grid" ? "active" : ""}">⊞ Grid</button>
          <button id="fe-theme" class="fe-btn" title="Toggle Theme">${theme === "dark" ? "☀️" : "🌙"}</button>
        </div>
      </div>
      <div id="fe-selection-bar" class="fe-selection-bar"></div>
      <div class="fe-stats">
        <span id="fe-stats-text"></span>
        <span>Tip: Shift+click checkboxes for range select • .docx, .xlsx, and .pptx open directly in Word, Excel, and PowerPoint</span>
      </div>
      <div id="fe-content"></div>
    `;

    document.body.appendChild(app);

    // Event Listeners
    const searchInput = document.getElementById("fe-search");
    searchInput.addEventListener("input", (e) => {
      searchQuery = e.target.value;
      render();
    });

    // Keyboard shortcut "/" to focus search
    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement !== searchInput) {
        e.preventDefault();
        searchInput.focus();
      }
    });

    document.getElementById("fe-select-mode").addEventListener("click", (e) => {
      selectMode = !selectMode;
      localStorage.setItem("fe_selectMode", selectMode);
      e.target.classList.toggle("active", selectMode);
      render();
    });

    document.getElementById("fe-sort").addEventListener("change", (e) => {
      sortBy = e.target.value;
      if (sortBy === "date") {
        sortAsc = false;
        document.getElementById("fe-dir").textContent = "⬇️ Desc";
        localStorage.setItem("fe_sortAsc", sortAsc);
      }
      localStorage.setItem("fe_sortBy", sortBy);
      render();
    });

    document.getElementById("fe-dir").addEventListener("click", (e) => {
      sortAsc = !sortAsc;
      localStorage.setItem("fe_sortAsc", sortAsc);
      e.target.textContent = sortAsc ? "⬆️ Asc" : "⬇️ Desc";
      render();
    });

    document.getElementById("fe-folders-first").addEventListener("click", (e) => {
      foldersFirst = !foldersFirst;
      localStorage.setItem("fe_foldersFirst", foldersFirst);
      e.target.classList.toggle("active", foldersFirst);
      render();
    });

    document.getElementById("fe-office").addEventListener("click", (e) => {
      officeLaunchEnabled = !officeLaunchEnabled;
      localStorage.setItem("fe_officeLaunch", officeLaunchEnabled);
      e.target.classList.toggle("active", officeLaunchEnabled);
      render();
    });

    document.getElementById("fe-view-list").addEventListener("click", () => {
      viewMode = "list";
      localStorage.setItem("fe_viewMode", "list");
      document.getElementById("fe-view-list").classList.add("active");
      document.getElementById("fe-view-grid").classList.remove("active");
      render();
    });

    document.getElementById("fe-view-grid").addEventListener("click", () => {
      viewMode = "grid";
      localStorage.setItem("fe_viewMode", "grid");
      document.getElementById("fe-view-grid").classList.add("active");
      document.getElementById("fe-view-list").classList.remove("active");
      render();
    });

    document.getElementById("fe-theme").addEventListener("click", (e) => {
      theme = theme === "dark" ? "light" : "dark";
      localStorage.setItem("fe_theme", theme);
      document.body.classList.toggle("fe-light", theme === "light");
      e.target.textContent = theme === "dark" ? "☀️" : "🌙";
    });

    render();
  }

  init();
})();