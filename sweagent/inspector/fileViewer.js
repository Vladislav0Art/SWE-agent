let currentFileName = null;
let trajectoryDirectory = "";
let timeoutIds = [];
let allFiles = [];
let keywords = [];

// Multi-directory mode state
let multiDirMode = false;
let strategiesData = [];
let activeFiles = {};      // { [strategyName]: { fileName, dirIdx } | null }
let strategyBlockMap = {}; // { [strategyName]: { dirEntries: [{ dirIdx, ul, files }], contentEl } }

function getBaseUrl() {
  const protocol = window.location.protocol;
  const host = window.location.hostname;
  const port = window.location.port;
  const defaultPort =
    protocol === "http:" && !port
      ? "80"
      : protocol === "https:" && !port
        ? "443"
        : port;
  return `${protocol}//${host}:${defaultPort}`;
}

function fetchFiles() {
  const baseUrl = getBaseUrl();
  fetch(`${baseUrl}/files`)
    .then((response) => response.json())
    .then((files) => {
      allFiles = files;
      applyFilters();
    });
}

function highlightMatches(text, patterns) {
  const active = patterns.filter(Boolean);
  if (!active.length) return document.createTextNode(text);

  const lower = text.toLowerCase();
  const ranges = [];
  for (const p of active) {
    const pl = p.toLowerCase();
    let i = 0;
    while ((i = lower.indexOf(pl, i)) !== -1) {
      ranges.push([i, i + pl.length]);
      i += pl.length;
    }
  }
  if (!ranges.length) return document.createTextNode(text);

  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const last = merged[merged.length - 1];
    if (ranges[i][0] <= last[1]) last[1] = Math.max(last[1], ranges[i][1]);
    else merged.push(ranges[i]);
  }

  const frag = document.createDocumentFragment();
  let pos = 0;
  for (const [start, end] of merged) {
    if (pos < start) frag.appendChild(document.createTextNode(text.slice(pos, start)));
    const mark = document.createElement("mark");
    mark.className = "match-highlight";
    mark.textContent = text.slice(start, end);
    frag.appendChild(mark);
    pos = end;
  }
  if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
  return frag;
}

// ── Single-directory filter ──────────────────────────────────────────────────

function applyFiltersSingle() {
  const filepathVal = document.getElementById("filepathFilter").value.toLowerCase();
  const fileList = document.getElementById("fileList");
  fileList.innerHTML = "";

  const filtered = allFiles.filter((file) => {
    const text = file.toLowerCase();
    if (filepathVal && !text.includes(filepathVal)) return false;
    return keywords.every((kw) => text.includes(kw.toLowerCase()));
  });

  document.getElementById("fileCount").textContent =
    `Showing ${filtered.length} of ${allFiles.length} entries`;

  const activePatterns = [filepathVal, ...keywords];

  filtered.forEach((file) => {
    const li = document.createElement("li");
    li.appendChild(highlightMatches(file, activePatterns));
    const filePath = file.split("    ")[0].trim();
    li.onclick = () => viewFile(filePath);
    if (currentFileName && filePath === currentFileName) {
      li.classList.add("selected");
    }
    fileList.appendChild(li);
  });
}

// ── Multi-directory filter ───────────────────────────────────────────────────

function applyFiltersMulti() {
  const filepathVal = document.getElementById("filepathFilter").value.toLowerCase();
  const activePatterns = [filepathVal, ...keywords];
  let total = 0, shown = 0;

  Object.entries(strategyBlockMap).forEach(([strategyName, { dirEntries, countEl: stratCountEl }]) => {
    let stratShown = 0, stratTotal = 0;

    dirEntries.forEach(({ dirIdx, ul, files, countEl: dirCountEl }) => {
      let dirShown = 0;
      ul.innerHTML = "";

      files.forEach((file) => {
        stratTotal++;
        const text = file.toLowerCase();
        if (filepathVal && !text.includes(filepathVal)) return;
        if (!keywords.every((kw) => text.includes(kw.toLowerCase()))) return;
        stratShown++;
        dirShown++;

        const li = document.createElement("li");
        li.appendChild(highlightMatches(file, activePatterns));
        const filePath = file.split("    ")[0].trim();
        li.onclick = () => viewFileForStrategy(filePath, dirIdx, strategyName);
        const af = activeFiles[strategyName];
        if (af && af.fileName === filePath && af.dirIdx === dirIdx) {
          li.classList.add("selected");
        }
        ul.appendChild(li);
      });

      dirCountEl.textContent = ` (${dirShown} / ${files.length})`;
    });

    stratCountEl.textContent = ` (${stratShown} / ${stratTotal})`;
    total += stratTotal;
    shown += stratShown;
  });

  document.getElementById("fileCount").textContent =
    `Showing ${shown} of ${total} entries`;
}

function applyFilters() {
  if (multiDirMode) applyFiltersMulti();
  else applyFiltersSingle();
}

// ── Filter persistence ───────────────────────────────────────────────────────

function loadCollapsedState() {
  try { return JSON.parse(localStorage.getItem("swe_strategy_collapsed") || "{}"); }
  catch { return {}; }
}

function saveCollapsedState(strategyName, collapsed) {
  const state = loadCollapsedState();
  state[strategyName] = collapsed;
  localStorage.setItem("swe_strategy_collapsed", JSON.stringify(state));
}

function saveFiltersToStorage() {
  localStorage.setItem("swe_filter_filepath", document.getElementById("filepathFilter").value);
  localStorage.setItem("swe_filter_keywords", JSON.stringify(keywords));
}

function addKeyword(kw) {
  kw = kw.trim();
  if (!kw || keywords.includes(kw)) return;
  keywords.push(kw);
  saveFiltersToStorage();

  const badge = document.createElement("span");
  badge.className = "keyword-badge";

  const kwText = document.createTextNode(kw + " ");
  badge.appendChild(kwText);

  const removeBtn = document.createElement("button");
  removeBtn.className = "badge-remove";
  removeBtn.title = "Remove";
  removeBtn.textContent = "x";
  removeBtn.onclick = () => {
    keywords = keywords.filter((k) => k !== kw);
    saveFiltersToStorage();
    badge.remove();
    applyFilters();
  };
  badge.appendChild(removeBtn);

  document.getElementById("keywordBadges").appendChild(badge);
  applyFilters();
}

// ── Multi-strategy rendering ─────────────────────────────────────────────────

function renderStrategyBlocks() {
  strategyBlockMap = {};
  const container = document.getElementById("strategiesContainer");
  container.innerHTML = "";
  const collapsedState = loadCollapsedState();

  strategiesData.forEach((stratEntry) => {
    const block = document.createElement("div");
    block.className = "strategy-block";
    const isCollapsed = !!collapsedState[stratEntry.strategy];
    if (isCollapsed) block.classList.add("collapsed");

    const title = document.createElement("h3");
    title.className = "strategy-title";

    const chevron = document.createElement("span");
    chevron.className = "strategy-chevron";
    chevron.textContent = isCollapsed ? "▶" : "▼";
    title.appendChild(chevron);

    const titleText = document.createElement("span");
    titleText.textContent = stratEntry.strategy;
    title.appendChild(titleText);

    const stratCountEl = document.createElement("span");
    stratCountEl.className = "strategy-count";
    title.appendChild(stratCountEl);

    title.onclick = () => {
      const nowCollapsed = block.classList.toggle("collapsed");
      chevron.textContent = nowCollapsed ? "▶" : "▼";
      saveCollapsedState(stratEntry.strategy, nowCollapsed);
    };
    block.appendChild(title);

    const dirEntries = [];
    stratEntry.entries.forEach((dirEntry) => {
      const dirBlock = document.createElement("div");
      dirBlock.className = "dir-block";

      const label = document.createElement("div");
      label.className = "dir-label";
      const labelText = document.createElement("span");
      labelText.textContent = dirEntry.dir;
      label.appendChild(labelText);
      const dirCountEl = document.createElement("span");
      dirCountEl.className = "dir-count";
      label.appendChild(dirCountEl);
      dirBlock.appendChild(label);

      const ul = document.createElement("ul");
      ul.className = "dir-file-list";
      dirBlock.appendChild(ul);
      block.appendChild(dirBlock);

      dirEntries.push({ dirIdx: dirEntry.dir_idx, ul, files: dirEntry.files, countEl: dirCountEl });
    });

    const contentDiv = document.createElement("div");
    contentDiv.className = "strategy-content trajectory-container";
    contentDiv.innerHTML = "<em class='no-selection'>No file selected.</em>";
    block.appendChild(contentDiv);

    container.appendChild(block);
    strategyBlockMap[stratEntry.strategy] = { dirEntries, contentEl: contentDiv, countEl: stratCountEl };
  });
}

function viewFileForStrategy(fileName, dirIdx, strategyName) {
  const { contentEl } = strategyBlockMap[strategyName];
  const af = activeFiles[strategyName];

  // Toggle off if same entry clicked again
  if (af && af.fileName === fileName && af.dirIdx === dirIdx) {
    activeFiles[strategyName] = null;
    contentEl.innerHTML = "<em class='no-selection'>No file selected.</em>";
    applyFilters();
    return;
  }

  activeFiles[strategyName] = { fileName, dirIdx };
  applyFilters();

  const safeId = strategyName.replace(/\W/g, "_");
  fetch(`${getBaseUrl()}/trajectory/${dirIdx}/${encodeURIComponent(fileName)}`)
    .then((r) => { if (!r.ok) throw new Error("Not ok"); return r.json(); })
    .then((content) => {
      contentEl.innerHTML = "";
      if (content.trajectory && Array.isArray(content.trajectory)) {
        content.trajectory.forEach((item, index) => {
          const id = `${safeId}_${index}`;
          contentEl.innerHTML += createTrajectoryItem(item, id);
          contentEl.querySelector(`#trajectoryItem${id}`)
            ?.querySelectorAll("pre code")
            .forEach((b) => hljs.highlightElement(b));
        });
        initializeImageHandlers();
      } else {
        contentEl.textContent = "No trajectory content found.";
      }
    })
    .catch((err) => { contentEl.textContent = "Error loading: " + err; });
}

// ── Mode detection ───────────────────────────────────────────────────────────

function initMode() {
  fetch(`${getBaseUrl()}/strategies`)
    .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
    .then((data) => {
      multiDirMode = true;
      strategiesData = data;
      document.getElementById("fileList").style.display = "none";
      document.getElementById("conversationHeader").style.display = "none";
      document.getElementById("fileContent").style.display = "none";
      document.getElementById("strategiesContainer").style.display = "block";
      renderStrategyBlocks();
      applyFilters();
      fetchDirectoryInfo();
    })
    .catch(() => {
      fetchFiles();
      fetchDirectoryInfo();
    });
}

// ── Trajectory item rendering ────────────────────────────────────────────────

function createTrajectoryItem(item, index) {
  const elementId = `trajectoryItem${index}`;

  // Check for old format and log a warning
  const isOldFormat = item.messages && !item.query;
  if (isOldFormat) {
    console.log(
      `Found old format using 'messages' instead of 'query' in item ${index}`,
    );
    // Migrate old format to new format
    item.query = item.messages;
  }

  const hasMessages = item.query && item.query.length > 0;

  const escapeHtml = (text) => {
    if (!text) {
      return "";
    }
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  };

  const processImagesInObservation = (observation) => {
    if (!observation) {
      return { processedText: "", images: [] };
    }

    // regex to match markdown-style base64 images: ![alt text](data:image/<format>;base64,<base64-data>)
    const imageRegex = /!\[([^\]]*)\]\(data:image\/([^;]+);base64,([^)]+)\)/g;
    const images = [];
    let processedText = observation;
    let match;

    while ((match = imageRegex.exec(observation)) !== null) {
      const [fullMatch, altText, format, base64Data] = match;

      // create image object
      const imageObj = {
        altText: altText || "Image",
        format: format,
        dataUrl: `data:image/${format};base64,${base64Data}`,
        id: `img_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      };

      images.push(imageObj);

      // replace the full base64 string with a placeholder
      processedText = processedText.replace(
        fullMatch,
        `[IMAGE: ${imageObj.altText}]`,
      );
    }

    return { processedText, images };
  };

  const getMessageContent = (msg) => {
    if (!msg.content) {
      return "";
    }

    // Handle content as a string
    if (typeof msg.content === "string") {
      return msg.content;
    }

    // Handle content as an array with a dictionary containing 'text' key
    if (
      Array.isArray(msg.content) &&
      msg.content.length > 0 &&
      msg.content[0].text
    ) {
      return msg.content[0].text;
    }

    // Fallback to stringifying the content
    return JSON.stringify(msg.content);
  };

  const messagesContent = hasMessages
    ? item.query
        .map((msg, msgIndex) => {
          let content = `----Item ${msgIndex}-----\n`;
          content += `role: ${msg.role}\n`;
          content += `content: |\n${escapeHtml(getMessageContent(msg))}\n`;

          if (msg.tool_calls && msg.tool_calls.length > 0) {
            msg.tool_calls.forEach((tool, idx) => {
              content += `- tool call ${idx + 1}:\n`;
              if (tool.function) {
                content += `    - name: ${tool.function.name}\n`;
                // Handle arguments based on type
                let args = tool.function.arguments;
                try {
                  if (typeof args === "string") {
                    args = JSON.parse(args);
                  }
                  content += `    - arguments: ${JSON.stringify(args, null, 2).replace(/\n/g, "\n    ")}\n`;
                } catch (e) {
                  content += `    - arguments: ${escapeHtml(String(args))}\n`;
                }
              }
              content += `    - id: ${tool.id}\n`;
            });
          }

          if (msg.is_demo) {
            return `<span class="demo-message">${content}</span>`;
          }
          return content;
        })
        .join("\n")
    : "";

  // Process images in observation
  const { processedText: processedObservation, images: observationImages } =
    processImagesInObservation(item.observation);

  // Create separate image pane HTML if there are images
  const observationImagesPane =
    observationImages.length > 0
      ? `<div class="observation-images-section" data-title="Observation Images">
        <div class="content-wrapper">
          <div class="observation-images">
            ${observationImages
              .map(
                (img) =>
                  `<div class="observation-image-container">
                <img src="${img.dataUrl}" alt="${escapeHtml(img.altText)}" class="observation-image" id="${img.id}">
                <div class="image-caption">${escapeHtml(img.altText)}</div>
              </div>`,
              )
              .join("")}
          </div>
        </div>
      </div>`
      : "";

  return `
        <div class="trajectory-item fade-in" id="${elementId}">
            <div class="trajectory-main">
                <div class="response-section" data-title="Response">
                    <div class="content-wrapper">
                        <pre><code class="language-python">Response:
${escapeHtml(item.response)}

Action:
${escapeHtml(item.action)}</code></pre>
                    </div>
                </div>
                <div class="observation-section" data-title="Environment Observation">
                    <div class="content-wrapper">
                        <pre><code class="language-python">${escapeHtml(processedObservation)}</code></pre>
                    </div>
                </div>
                ${observationImagesPane}
                ${
                  item.execution_time
                    ? `<div class="execution-time">Execution time: ${item.execution_time}s</div>`
                    : ""
                }
            </div>
            ${
              hasMessages
                ? `
                <div class="messages-section" data-title="Messages">
                    <div class="content-wrapper">
                        <pre>${messagesContent}</pre>
                    </div>
                </div>
            `
                : ""
            }
        </div>
    `;
}

// ── Single-directory file view ───────────────────────────────────────────────

function viewFile(fileName) {
  currentFileName = fileName;
  timeoutIds.forEach((timeoutId) => clearTimeout(timeoutId));
  timeoutIds = [];

  const baseUrl = getBaseUrl();

  fetch(`${baseUrl}/trajectory/${fileName}`)
    .then((response) => {
      if (!response.ok) {
        throw new Error("Network response was not ok");
      }
      return response.json();
    })
    .then((content) => {
      const container = document.getElementById("fileContent");
      container.innerHTML = "";

      if (content.trajectory && Array.isArray(content.trajectory)) {
        content.trajectory.forEach((item, index) => {
          container.innerHTML += createTrajectoryItem(item, index);

          // Highlight code blocks after adding them
          const newItem = document.getElementById(`trajectoryItem${index}`);
          newItem.querySelectorAll("pre code").forEach((block) => {
            hljs.highlightElement(block);
          });
        });

        // Initialize image click handlers after all items are added
        initializeImageHandlers();
      } else {
        container.textContent = "No trajectory content found.";
      }
    })
    .catch((error) => {
      console.error("Error fetching file:", error);
      document.getElementById("fileContent").textContent =
        "Error loading content. " + error;
    });

  // Highlight selected file
  document.querySelectorAll("#fileList li").forEach((li) => {
    li.classList.remove("selected");
    if (li.textContent.split(" ")[0] === fileName) {
      li.classList.add("selected");
    }
  });
}

function initializeImageHandlers() {
  // Remove existing overlay if present
  const existingOverlay = document.querySelector(".image-overlay");
  if (existingOverlay) {
    existingOverlay.remove();
  }

  // Create overlay element
  const overlay = document.createElement("div");
  overlay.className = "image-overlay";
  document.body.appendChild(overlay);

  // Add click handlers to all observation images
  document.querySelectorAll(".observation-image").forEach((img) => {
    img.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();

      // Toggle expanded state
      if (this.classList.contains("expanded")) {
        this.classList.remove("expanded");
        overlay.classList.remove("active");
      } else {
        // Remove expanded class from all other images
        document
          .querySelectorAll(".observation-image.expanded")
          .forEach((otherImg) => {
            otherImg.classList.remove("expanded");
          });

        // Add expanded class to clicked image
        this.classList.add("expanded");
        overlay.classList.add("active");
      }
    });
  });

  // Close expanded image when clicking overlay
  overlay.addEventListener("click", function () {
    document.querySelectorAll(".observation-image.expanded").forEach((img) => {
      img.classList.remove("expanded");
    });
    overlay.classList.remove("active");
  });

  // Close expanded image when pressing Escape key
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      document
        .querySelectorAll(".observation-image.expanded")
        .forEach((img) => {
          img.classList.remove("expanded");
        });
      overlay.classList.remove("active");
    }
  });
}

function refreshCurrentFile() {
  if (multiDirMode) {
    Object.entries(activeFiles).forEach(([strategy, af]) => {
      if (af) viewFileForStrategy(af.fileName, af.dirIdx, strategy);
    });
  } else if (currentFileName) {
    const currentScrollPosition =
      document.documentElement.scrollTop || document.body.scrollTop;
    viewFile(currentFileName.split(" ")[0]);
    setTimeout(() => {
      window.scrollTo(0, currentScrollPosition);
    }, 100);
  }
}

function fetchDirectoryInfo() {
  if (multiDirMode) {
    document.title = "Trajectory Viewer: multi-strategy";
    document.getElementById("directoryInfo").style.display = "none";
    return;
  }
  const baseUrl = getBaseUrl();
  fetch(`${baseUrl}/directory_info`)
    .then((response) => response.json())
    .then((data) => {
      if (data.directory) {
        trajectoryDirectory = data.directory;
        document.title = `Trajectory Viewer: ${data.directory}`;
        document.getElementById("directoryInfo").textContent =
          `Directory: ${data.directory}`;
      }
    })
    .catch((error) => console.error("Error fetching directory info:", error));
}

window.onload = function () {
  const savedFilepath = localStorage.getItem("swe_filter_filepath");
  if (savedFilepath) document.getElementById("filepathFilter").value = savedFilepath;

  const savedKeywords = localStorage.getItem("swe_filter_keywords");
  if (savedKeywords) JSON.parse(savedKeywords).forEach(addKeyword);

  initMode();

  document.getElementById("filepathFilter").addEventListener("input", () => {
    applyFilters();
    saveFiltersToStorage();
  });
  document.getElementById("keywordInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      addKeyword(e.target.value);
      e.target.value = "";
    }
  });
};
