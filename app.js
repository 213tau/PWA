    const upload = document.getElementById("upload");
    const imageSelector = document.getElementById("imageSelector");
    const warpBtn = document.getElementById("warpBtn");
    const cropBtn = document.getElementById("cropBtn");
    const canvas = document.getElementById("canvas");
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    let images = [];
    let currentImageIndex = 0;
    let draggingPoint = null;

    class ImageObject {
  constructor(img, altText = "", name = "") {
    this.img = img;
    const width = img?.naturalWidth || img?.width || 0;
    const height = img?.naturalHeight || img?.height || 0;

    this.points = [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height }
    ];
    this.imageData = null;
    this.altText = altText; // Stores the specific image text
    this.name = name || img?.alt || img?.dataset?.name || "";
  }

  refreshPoints() {
    const width = this.img?.naturalWidth || this.img?.width || 0;
    const height = this.img?.naturalHeight || this.img?.height || 0;

    this.points = [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height }
    ];
  }
}

function uploadAndForwardToEditor(file) {
    if (!file) return;

    // 1. Sync file to your existing #jsfileInput element (used by the editor script)
    const jsFileInput = document.getElementById("jsfileInput");
    if (jsFileInput) {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        jsFileInput.files = dataTransfer.files;
        
        // Dispatch change event so the editor's pipeline triggers
        jsFileInput.dispatchEvent(new Event('change', { bubbles: true }));
    }

    // 2. Process through your main multi-type handler if needed
    const container = document.getElementById("upload");
    // (Optional) You can directly call your parsing sequence or let your change listener handle it
}

function makeSvgTextEditable(svgElement) {
    const textElements = svgElement.querySelectorAll("text, tspan");

    textElements.forEach(function(textElement) {
        textElement.addEventListener("click", function(e) {
            e.stopPropagation();
            
            // Prevent multiple input boxes if clicked again
            if (document.getElementById("active-svg-input")) return;

            const computedStyle = window.getComputedStyle(this);

            // Create an HTML input element
            const input = document.createElement("input");
            input.type = "text";
            input.id = "active-svg-input";
            input.value = this.textContent;

            // Style input temporarily hidden to compute bounding box accurately
            input.style.position = "absolute";
            input.style.zIndex = "9999";
            input.style.fontSize = computedStyle.fontSize;
            input.style.fontFamily = computedStyle.fontFamily;
            input.style.border = "1px solid #007bff";
            input.style.padding = "2px";
            input.style.background = "white";

            document.body.appendChild(input);

            // Use requestAnimationFrame to ensure getBoundingClientRect has valid layout data
            requestAnimationFrame(() => {
                const rect = this.getBoundingClientRect();
                input.style.left = (rect.left + window.scrollX) + "px";
                input.style.top = (rect.top + window.scrollY) + "px";
                input.style.width = Math.max(rect.width, 100) + "px";
                input.style.height = rect.height ? rect.height + "px" : "auto";
                
                input.focus();
                input.select();
            });

            let isSaved = false;

            const saveChanges = () => {
                if (isSaved) return;
                isSaved = true;
                this.textContent = input.value;
                input.remove();
            };

            // Save on Enter key or cancel on Escape
            input.addEventListener("keydown", function(e) {
                if (e.key === "Enter") {
                    saveChanges();
                } else if (e.key === "Escape") {
                    isSaved = true;
                    input.remove();
                }
            });

            input.addEventListener("blur", saveChanges);
        });
    });
}

/**
 * Helper: Injects 300 DPI (11811 pixels per meter) pHYs chunk into a PNG Blob/DataURL
 */
async function setPngDpi(pngBlob, dpi = 300) {
    const buffer = await pngBlob.arrayBuffer();
    const view = new DataView(buffer);
    const pixelsPerMeter = Math.round(dpi / 0.0254); // 300 DPI = 11811 ppm

    // Build 21-byte pHYs chunk (4 len + 4 type + 9 data + 4 crc)
    const physChunk = new Uint8Array(21);
    const physView = new DataView(physChunk.buffer);
    physView.setUint32(0, 9); // Data length
    physChunk.set([112, 72, 89, 115], 4); // "pHYs"
    physView.setUint32(8, pixelsPerMeter);  // X axis
    physView.setUint32(12, pixelsPerMeter); // Y axis
    physChunk[16] = 1; // Unit: meters

    // CRC32 calculation for "pHYs" + 9 data bytes
    const crcTable = new Uint32Array(256).map((_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        return c;
    });
    let crc = 0xffffffff;
    for (let i = 4; i < 17; i++) {
        crc = crcTable[(crc ^ physChunk[i]) & 0xff] ^ (crc >>> 8);
    }
    physView.setUint32(17, (crc ^ 0xffffffff) >>> 0);

    // Insert right after PNG signature (8 bytes) + IHDR chunk (25 bytes) = offset 33
    const result = new Uint8Array(buffer.byteLength + 21);
    result.set(new Uint8Array(buffer, 0, 33), 0);
    result.set(physChunk, 33);
    result.set(new Uint8Array(buffer, 33), 54);

    return new Blob([result], { type: "image/png" });
}

    let fileListPdf = [];

upload.addEventListener("change", async (e) => {
    const rawFiles = Array.from(e.target.files);
    
    // 1. Helper function to unpack ZIP archives recursively
    async function unpackFiles(files) {
        let extractedFiles = [];
        for (const file of files) {
            if (file.type === "application/zip" || file.type === "application/x-zip-compressed" || file.name.toLowerCase().endsWith(".zip")) {
                try {
                    const zip = await JSZip.loadAsync(file);
                    const subFiles = [];
                    
                    for (const [relativePath, zipEntry] of Object.entries(zip.files)) {
                        // Skip directories and hidden system metadata files (e.g., __MACOSX)
                        if (zipEntry.dir || relativePath.startsWith("__MACOSX/") || relativePath.includes("/.")) continue;
                        
                        const blob = await zipEntry.async("blob");
                        const fileName = relativePath.split('/').pop();
                        
                        // Detect MIME types for extracted files
                        let mimeType = blob.type;
                        if (!mimeType) {
                            const ext = fileName.substring(fileName.lastIndexOf('.')).toLowerCase();
                            const mimeMap = {
                                '.png': 'image/png',
                                '.jpg': 'image/jpeg',
                                '.jpeg': 'image/jpeg',
                                '.svg': 'image/svg+xml',
                                '.pdf': 'application/pdf',
                                '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                                '.opus': 'audio/opus',
                                '.ogg': 'audio/ogg',
                                '.oga': 'audio/ogg',
                                '.html': 'text/html',
                                '.htm': 'text/html',
                                '.zip': 'application/zip'
                            };
                            mimeType = mimeMap[ext] || '';
                        }

                        subFiles.push(new File([blob], fileName, { type: mimeType }));
                    }
                    // Handle nested zips recursively if any exist inside
                    const nestedUnpacked = await unpackFiles(subFiles);
                    extractedFiles.push(...nestedUnpacked);
                } catch (zipErr) {
                    console.error(`Failed to unpack zip ${file.name}:`, zipErr);
                }
            } else {
                extractedFiles.push(file);
            }
        }
        return extractedFiles;
    }

    // 2. Unpack all incoming ZIP files into concrete File objects
    const files = await unpackFiles(rawFiles);

    fileListPdf.push(...files.map(file => ({ file })));

    const loadPromises = files.map(async (file) => {
        if (file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = (event) => {
            try {
                const rawSvgText = event.target.result;
                const parser = new DOMParser();
                const svgDoc = parser.parseFromString(rawSvgText, "image/svg+xml");

                const parserError = svgDoc.querySelector("parsererror");
                if (parserError) {
                    return reject(new Error("Invalid SVG format"));
                }

                const svgElement = svgDoc.querySelector("svg");
                if (!svgElement) {
                    return reject(new Error("No <svg> root element found"));
                }

                // Responsive setup
                svgElement.classList.add("editable-svg-canvas");
                if (
                    !svgElement.getAttribute("viewBox") &&
                    svgElement.getAttribute("width") &&
                    svgElement.getAttribute("height")
                ) {
                    svgElement.setAttribute(
                        "viewBox",
                        `0 0 ${parseFloat(svgElement.getAttribute("width"))} ${parseFloat(svgElement.getAttribute("height"))}`
                    );
                }

                // Extract viewBox dimensions (at 96 DPI web baseline)
                let vbWidth, vbHeight;
                const viewBoxAttr = svgElement.getAttribute("viewBox");
                if (viewBoxAttr) {
                    const vbParts = viewBoxAttr.trim().split(/[\s,]+/);
                    if (vbParts.length === 4) {
                        vbWidth = parseFloat(vbParts[2]);
                        vbHeight = parseFloat(vbParts[3]);
                    }
                }

                // Format code with line structures for #output
                const codeElement = document.querySelector("#output");
                if (codeElement) {
                    codeElement.innerHTML = "";

                    const escapedText = rawSvgText
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;");

                    const lines = escapedText.split("\n");
                    lines.forEach((lineContent) => {
                        const lineSpan = document.createElement("span");
                        lineSpan.className = "code-line";
                        lineSpan.innerHTML = lineContent === "" ? "&nbsp;" : lineContent;
                        codeElement.appendChild(lineSpan);
                    });
                }

                if (typeof makeSvgTextEditable === "function") {
                    makeSvgTextEditable(svgElement);
                }

                // --- Convert 96 DPI Web SVG -> True 300 DPI Raster Image ---
                const WEB_DPI = 96;
                const TARGET_DPI = 300;
                const scaleFactor = TARGET_DPI / WEB_DPI; // 3.125

                // Base dimensions in 96 DPI web pixels (handle physical units if present)
                const rawWidth = svgElement.getAttribute("width") || "";
                const rawHeight = svgElement.getAttribute("height") || "";
                
                const parseWebPx = (val, fallback) => {
                    if (!val) return fallback;
                    const num = parseFloat(val);
                    if (val.endsWith("in")) return num * WEB_DPI;
                    if (val.endsWith("cm")) return (num / 2.54) * WEB_DPI;
                    if (val.endsWith("mm")) return (num / 25.4) * WEB_DPI;
                    if (val.endsWith("pt")) return (num / 72) * WEB_DPI;
                    return num; // px or unitless
                };

                const baseWidth = vbWidth || parseWebPx(rawWidth, 300);
                const baseHeight = vbHeight || parseWebPx(rawHeight, 150);

                // Exact pixel dimensions needed for 300 DPI print
                const printWidthPx = Math.round(baseWidth * scaleFactor);
                const printHeightPx = Math.round(baseHeight * scaleFactor);

                if (!svgElement.getAttribute("viewBox")) {
                    svgElement.setAttribute("viewBox", `0 0 ${baseWidth} ${baseHeight}`);
                }

                // Force SVG root to render at 300 DPI pixel resolution
                svgElement.setAttribute("width", printWidthPx);
                svgElement.setAttribute("height", printHeightPx);

                const serializer = new XMLSerializer();
                const updatedSvgString = serializer.serializeToString(svgElement);
                const svgBlob = new Blob([updatedSvgString], {
                    type: "image/svg+xml;charset=utf-8"
                });
                const svgUrl = URL.createObjectURL(svgBlob);

                const tempImg = new Image();
                tempImg.onload = () => {
                    URL.revokeObjectURL(svgUrl);

                    // Rasterize onto an offscreen canvas at full 300 DPI pixel dimensions
                    const offscreenCanvas = document.createElement("canvas");
                    offscreenCanvas.width = printWidthPx;
                    offscreenCanvas.height = printHeightPx;

                    const ctx = offscreenCanvas.getContext("2d");
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = "high";
                    ctx.drawImage(tempImg, 0, 0, printWidthPx, printHeightPx);

                    // Export to PNG and embed 300 DPI metadata header
                    offscreenCanvas.toBlob(async (rawPngBlob) => {
                        try {
                            const dpi300Blob = await setPngDpi(rawPngBlob, TARGET_DPI);
                            const finalPngFile = new File(
                                [dpi300Blob],
                                file.name.replace(/\.svg$/i, "_300dpi.png"),
                                { type: "image/png" }
                            );
                            const finalPngUrl = URL.createObjectURL(dpi300Blob);

                            const finalImg = new Image();
                            finalImg.onload = () => {
                                URL.revokeObjectURL(finalPngUrl);

                                const canvas = document.querySelector("canvas");
                                if (canvas) {
                                    canvas.style.display = "block";
                                }

                                // Pass the true 300 DPI raster Image and File to ImageObject
                                resolve([new ImageObject(finalImg, finalPngFile)]);
                            };
                            finalImg.onerror = (err) => {
                                URL.revokeObjectURL(finalPngUrl);
                                reject(err);
                            };
                            finalImg.src = finalPngUrl;
                        } catch (metaErr) {
                            reject(metaErr);
                        }
                    }, "image/png");
                };

                tempImg.onerror = (error) => {
                    URL.revokeObjectURL(svgUrl);
                    reject(error);
                };

                tempImg.src = svgUrl;
            } catch (err) {
                reject(err);
            }
        };

        reader.onerror = (error) => reject(error);
        reader.readAsText(file);
    });
} else if (file.type.startsWith("image/")) {
    return new Promise((resolve) => {
        const img = new Image();
        img.src = URL.createObjectURL(file);
        img.onload = () => resolve([new ImageObject(img, file)]);
        document.querySelector("canvas").style.display = "block";            
    });
} else if (file.type === "application/pdf") {          
            const pdfBytes = await file.arrayBuffer();
            const pdfDoc = await pdfjsLib.getDocument({ data: pdfBytes }).promise;

            let fullText = "";

            for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
                const page = await pdfDoc.getPage(pageNum);
                const textContent = await page.getTextContent();

                // Sort items by vertical position (y), then horizontal (x)
                const sortedItems = textContent.items.sort((a, b) => {
                    const yDiff = b.transform[5] - a.transform[5]; // y coordinates
                    if (Math.abs(yDiff) > 2) return yDiff; // threshold to detect new line
                    return a.transform[4] - b.transform[4]; // x coordinates
                });

                let lastY = null;
                let pageText = "";

                for (const item of sortedItems) {
                    const y = item.transform[5];
                    // Add <br> if y changes significantly (new line)
                    if (lastY !== null && Math.abs(y - lastY) > 2) {
                        pageText += "<br>";
                    }
                    pageText += item.str;
                    lastY = y;
                }

                if (pageText.trim()) {
                    fullText += pageText + "<br><br>"; // separate pages
                }
                
                // -------- SVG RENDERING --------
                const viewport = page.getViewport({ scale: 1 });
                const opList = await page.getOperatorList();

                const svgGfx = new pdfjsLib.SVGGraphics(page.commonObjs, page.objs);
                const svg = await svgGfx.getSVG(opList, viewport); // SVG exists only in memory

                // -------- IMAGE EXTRACTION --------
                const SELimages = svg.querySelectorAll("image");

                for (const img of SELimages) {
                    const href = img.getAttribute("href") || img.getAttribute("xlink:href");
                    const width = parseFloat(img.getAttribute("width") || 0);

                    // Skip images smaller than 300px width
                    if (!href || width < 300) continue;

                    try {
                        const response = await fetch(href);
                        const blob = await response.blob();
                        const extractedFile = new File([blob], "embedded-image.png", { type: blob.type });

                        if (typeof processFile === "function") {
                            await processFile(extractedFile);
                        }
                    } catch (err) {
                        console.error("Error processing image:", err);
                    }
                }
            }

            document.querySelector("#output").innerHTML += fullText;
            return []; 

        } else if (file.type === "application/vnd.openxmlformats-officedocument.presentationml.presentation") {
            if (typeof uploadAndForwardToEditor === "function") {
                await uploadAndForwardToEditor(file);
            }
            
            const zip = await JSZip.loadAsync(file);
            const output = document.querySelector("#output");
            output.innerHTML = "";
            const images = [];

            /* -------------------- IMAGE EXTRACTION -------------------- */
            for (const entry of Object.values(zip.files)) {
                if (entry.name.startsWith("ppt/media/") && !entry.dir) {
                    const blob = await entry.async("blob");
                    const img = new Image();
                    img.src = URL.createObjectURL(blob);
                    await new Promise(res => img.onload = res);
                    images.push(new ImageObject(img, file));
                }
            }

            /* -------------------- SLIDE TEXT + TABLES -------------------- */
            const slideFiles = Object.values(zip.files)
                .filter(f => f.name.startsWith("ppt/slides/slide") && f.name.endsWith(".xml"));

            for (const slideFile of slideFiles) {
                const xmlText = await slideFile.async("text");
                const parser = new DOMParser();
                const xmlDoc = parser.parseFromString(xmlText, "application/xml");
                const slideDiv = document.createElement("div");
                slideDiv.className = "slide";

                /* ---------- TEXT SHAPES ---------- */
                const paragraphs = xmlDoc.getElementsByTagName("a:p");
                for (const p of paragraphs) {
                    const pElement = document.createElement("p");
                    const pPr = p.getElementsByTagName("a:pPr")[0];
                    if (pPr && pPr.getAttribute("algn")) {
                        const alignMap = {
                            l: "left",
                            ctr: "center",
                            r: "right",
                            just: "justify"
                        };
                        pElement.style.textAlign = alignMap[pPr.getAttribute("algn")] || "left";
                    }
                    const runs = p.getElementsByTagName("a:r");
                    for (const r of runs) {
                        const textNode = r.getElementsByTagName("a:t")[0];
                        if (!textNode) continue;
                        const span = document.createElement("span");
                        span.textContent = textNode.textContent;
                        const rPr = r.getElementsByTagName("a:rPr")[0];
                        if (rPr) {
                            if (rPr.getAttribute("b") === "1") span.style.fontWeight = "bold";
                            if (rPr.getAttribute("i") === "1") span.style.fontStyle = "italic";
                            if (rPr.getAttribute("u")) span.style.textDecoration = "underline";
                            if (rPr.getAttribute("sz")) {
                                const size = parseInt(rPr.getAttribute("sz")) / 100;
                                span.style.fontSize = size + "pt";
                            }
                            const colorNode = rPr.getElementsByTagName("a:srgbClr")[0];
                            if (colorNode) {
                                span.style.color = "#" + colorNode.getAttribute("val");
                            }
                        }
                        pElement.appendChild(span);
                    }
                    if (pElement.textContent.trim() !== "")
                        slideDiv.appendChild(pElement);
                }

                /* ---------- TABLE EXTRACTION ---------- */
                const tables = xmlDoc.getElementsByTagName("a:tbl");
                for (const tbl of tables) {
                    const table = document.createElement("table");
                    table.style.borderCollapse = "collapse";
                    table.style.marginTop = "20px";
                    const rows = tbl.getElementsByTagName("a:tr");
                    for (const row of rows) {
                        const tr = document.createElement("tr");
                        const cells = row.getElementsByTagName("a:tc");
                        for (const cell of cells) {
                            const td = document.createElement("td");
                            td.style.border = "1px solid #333";
                            td.style.padding = "8px";
                            const cellParagraphs = cell.getElementsByTagName("a:p");
                            for (const cp of cellParagraphs) {
                                const cellP = document.createElement("p");
                                const cpPr = cp.getElementsByTagName("a:pPr")[0];
                                if (cpPr && cpPr.getAttribute("algn")) {
                                    const alignMap = {
                                        l: "left",
                                        ctr: "center",
                                        r: "right",
                                        just: "justify"
                                    };
                                    cellP.style.textAlign = alignMap[cpPr.getAttribute("algn")] || "left";
                                }
                                const runs = cp.getElementsByTagName("a:r");
                                for (const r of runs) {
                                    const textNode = r.getElementsByTagName("a:t")[0];
                                    if (!textNode) continue;
                                    const span = document.createElement("span");
                                    span.textContent = textNode.textContent;
                                    const rPr = r.getElementsByTagName("a:rPr")[0];
                                    if (rPr) {
                                        if (rPr.getAttribute("b") === "1") span.style.fontWeight = "bold";
                                        if (rPr.getAttribute("i") === "1") span.style.fontStyle = "italic";
                                        if (rPr.getAttribute("u")) span.style.textDecoration = "underline";
                                    }
                                    cellP.appendChild(span);
                                }
                                td.appendChild(cellP);
                            }
                            tr.appendChild(td);
                        }
                        table.appendChild(tr);
                    }
                    slideDiv.appendChild(table);
                }
                output.appendChild(slideDiv);
            }
            document.querySelector("canvas").style.display = "block";
            return images;

        } else if (file.type === "audio/ogg" || file.type === "audio/opus" || file.name.toLowerCase().endsWith(".opus") || file.name.toLowerCase().endsWith(".ogg")) {
            return new Promise((resolve, reject) => {
                try {
                    const audioUrl = URL.createObjectURL(file);
                    
                    let audioElement = document.querySelector("#audioPlayer");
                    if (!audioElement) {
                        audioElement = document.createElement("audio");
                        audioElement.id = "audioPlayer";
                        audioElement.controls = true;
                        
                        const container = document.querySelector("#audioTools") || document.body;
                        container.appendChild(audioElement);
                    }

                    audioElement.src = audioUrl;

                    // Web Audio API Sound Boost
                    if (!window.__audioContextInitialized) {
                        window.__audioContext = new (window.AudioContext || window.webkitAudioContext)();
                        window.__audioSource = window.__audioContext.createMediaElementSource(audioElement);
                        window.__audioGainNode = window.__audioContext.createGain();
                        
                        window.__audioGainNode.gain.value = 2.0; 

                        window.__audioSource.connect(window.__audioGainNode);
                        window.__audioGainNode.connect(window.__audioContext.destination);
                        
                        window.__audioContextInitialized = true;
                    } else {
                        if (window.__audioContext.state === 'suspended') {
                            window.__audioContext.resume();
                        }
                    }

                    audioElement.onloadedmetadata = () => {
                        resolve({
                            element: audioElement,
                            duration: audioElement.duration,
                            url: audioUrl
                        });
                    };

                    audioElement.onerror = () => {
                        reject(new Error("Failed to load Opus/Ogg audio stream."));
                    };

                } catch (err) {
                    reject(err);
                }
            });
        } else if (file.type === "text/html" || file.name.toLowerCase().endsWith(".html") || file.name.toLowerCase().endsWith(".htm")) {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();

                reader.onload = (event) => {
                    try {
                        const rawHtmlText = event.target.result;

                        const codeElement = document.querySelector("#output");
                        if (codeElement) {
                            let previewContainer = codeElement.parentElement.querySelector("#previewContainer");
                            
                            if (!previewContainer) {
                                previewContainer = document.createElement("div");
                                previewContainer.id = "previewContainer";
                                codeElement.parentNode.insertBefore(previewContainer, codeElement.nextSibling);
                            }

                            previewContainer.innerHTML = "";
                            
                            const iframe = document.createElement("iframe");
                            iframe.setAttribute("sandbox", "allow-scripts");
                            iframe.style.width = "100%";
                            iframe.style.height = "100%";
                            iframe.style.border = "none";
                            
                            iframe.srcdoc = rawHtmlText;
                            previewContainer.appendChild(iframe);

                            codeElement.innerHTML = "";
                            
                            const escapedText = rawHtmlText
                                .replace(/&/g, "&amp;")
                                .replace(/</g, "&lt;")
                                .replace(/>/g, "&gt;");
                            
                            const lines = escapedText.split("\n");
                            lines.forEach(lineContent => {
                                const lineSpan = document.createElement("span");
                                lineSpan.className = "code-line";
                                lineSpan.innerHTML = lineContent === "" ? "&nbsp;" : lineContent;
                                codeElement.appendChild(lineSpan);
                            });
                        }

                        resolve(rawHtmlText);
                    } catch (err) {
                        reject(err);
                    }
                };

                reader.onerror = (error) => reject(error);
                reader.readAsText(file);
            });
        } else {
            return []; // Avoid undefined entries
        }
    });

    // Flatten and resolve image arrays
    // Map extracted images directly to their parent file object inside fileListPdf
const nestedImages = await Promise.all(loadPromises);

nestedImages.forEach((fileImages, index) => {
    if (Array.isArray(fileImages) && fileImages.length > 0) {
        fileListPdf[fileListPdf.length - files.length + index].extractedImages = fileImages;
    }
});

// Append to global images array
images = [...images, ...nestedImages.flat().filter(Boolean)];

    currentImageIndex = 0;
    pointsDrawn = false;

    if (typeof updateImageSelector === "function") updateImageSelector();
    if (typeof loadCurrentImage === "function") loadCurrentImage();

    if (document.querySelector('#svg-container')) {
        document.querySelector('#svg-container').style.display = "none";
    }
});


    function draw() {
      const current = images[currentImageIndex];
      if (!current) {
        return;
      }
      const { img, points } = current;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0); // Draw the image

      current.imageData = ctx.getImageData(0, 0, canvas.width, canvas.height); // Store image data

      // Calculate font size and circle radius based on the image size
      const fontSize = Math.floor(img.width * 0.025); // 5% of the image's width for the font size
      const circleRadius = Math.floor(img.width * 0.018); // 7% of the image's width for the circle radius

      // Draw points and lines if points are set
      if (pointsDrawn) {
        ctx.strokeStyle = "blue";
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        for (let i = 0; i < points.length; i++) {
          const start = points[i];
          const end = points[(i + 1) % points.length];
          ctx.moveTo(start.x, start.y);
          ctx.lineTo(end.x, end.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Draw corner handles with transparency
        ctx.fillStyle = "red";
        for (let i = 0; i < points.length; i++) {
          const pt = points[i];

          // Set transparency for circles (alpha value)
          ctx.globalAlpha = 0.7; // 70% opacity for the circle points
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
          ctx.fill();

          // Draw the larger circle in white with transparency
          ctx.fillStyle = "white";
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, circleRadius, 0, Math.PI * 2); // Larger circle to hold the number
          ctx.fill();

          // Reset the alpha value for the text
          ctx.globalAlpha = 1.0;

          // Set the font size and draw the number in black
          ctx.fillStyle = "black";
          ctx.font = `${fontSize}px Arial`; // Set font size dynamically based on image width
          ctx.textAlign = "center"; // Center the text horizontally
          ctx.textBaseline = "middle"; // Center the text vertically
          ctx.fillText(i + 1, pt.x, pt.y); // Position the number in the circle
        }
      }
      //drawGuides();
    }
    /*
        canvas.addEventListener("mousedown", (e) => {
          const current = images[currentImageIndex];
          const rect = canvas.getBoundingClientRect();
          const x = e.clientX - rect.left;
          const y = e.clientY - rect.top;
    
          for (let pt of current.points) {
            const dx = pt.x - x;
            const dy = pt.y - y;
            if (dx * dx + dy * dy < 100) {
              draggingPoint = pt;
              return;
            }
          }
    
          for (let i = 0; i < current.points.length; i++) {
            const a = current.points[i];
            const b = current.points[(i + 1) % current.points.length];
            if (pointNearLine(x, y, a, b, 6)) {
              draggingPoint = { line: [a, b], dx: x, dy: y };
              return;
            }
          }
        });
    
        canvas.addEventListener("mousemove", (e) => {
          if (!draggingPoint) return;
          const current = images[currentImageIndex];
          const rect = canvas.getBoundingClientRect();
          const x = e.clientX - rect.left;
          const y = e.clientY - rect.top;
    
          if (draggingPoint.line) {
            const [a, b] = draggingPoint.line;
            const dx = x - draggingPoint.dx;
            const dy = y - draggingPoint.dy;
            a.x += dx; a.y += dy;
            b.x += dx; b.y += dy;
            draggingPoint.dx = x;
            draggingPoint.dy = y;
          } else {
            draggingPoint.x = x;
            draggingPoint.y = y;
          }
    
          draw();
        });
    
        canvas.addEventListener("mouseup", () => {
          draggingPoint = null;
        });
        */

    let pointsDrawn = false; // Flag to control if points and lines should be drawn

    warpBtn.addEventListener("click", () => {
      applyPerspectiveWarp();
      pointsDrawn = false;  // Disable drawing points/lines after the warp

      const canvas = document.querySelector("canvas");
      const dataURL = canvas.toDataURL(); // Get canvas image as data URL
      /*
      const tds = document.querySelectorAll("td");
      
      for (let td of tds) {
        if (!td.querySelector("img")) {
          const img = document.createElement("img");
          img.src = dataURL;
          td.appendChild(img);
          break; // Stop after the first match
        }
      }
        */
    });


    imageSelector.addEventListener("change", (e) => {
      // pointsDrawn = true;  // Enable drawing points/lines after switching images
      currentImageIndex = parseInt(e.target.value);
      loadCurrentImage();
    });

    function applyPerspectiveWarp() {
  const current = images[currentImageIndex];
  const [tl, tr, br, bl] = current.points;

  const width = Math.floor(Math.max(distance(tl, tr), distance(bl, br)));
  const height = Math.floor(Math.max(distance(tl, bl), distance(tr, br)));

  const destCanvas = document.createElement("canvas");
  destCanvas.width = width;
  destCanvas.height = height;
  const destCtx = destCanvas.getContext("2d");
  const destImageData = destCtx.createImageData(width, height);

  // Compute homography from dest → src
  const H = computeHomography(
    [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ],
    [tl, tr, br, bl]
  );

  const src = current.imageData.data;
  // Use the actual dimensions of the source image data buffer
  const srcW = current.imageData.width;
  const srcH = current.imageData.height;

  // Warp each pixel using Bilinear Interpolation
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const denom = H[6] * x + H[7] * y + H[8];
      const sx = (H[0] * x + H[1] * y + H[2]) / denom;
      const sy = (H[3] * x + H[4] * y + H[5]) / denom;

      const sxi = Math.floor(sx);
      const syi = Math.floor(sy);

      // Ensure 1-pixel margin for safe 4-neighbor lookup
      if (sxi < 0 || syi < 0 || sxi >= srcW - 1 || syi >= srcH - 1) continue;

      const fx = sx - sxi;
      const fy = sy - syi;
      const destIdx = (y * width + x) * 4;

      for (let i = 0; i < 4; i++) {
        // Fetch 4 surrounding pixels
        const c00 = src[((syi) * srcW + sxi) * 4 + i];
        const c10 = src[((syi) * srcW + (sxi + 1)) * 4 + i];
        const c01 = src[((syi + 1) * srcW + sxi) * 4 + i];
        const c11 = src[((syi + 1) * srcW + (sxi + 1)) * 4 + i];

        // Bilinear blend formula
        const top = c00 * (1 - fx) + c10 * fx;
        const bottom = c01 * (1 - fx) + c11 * fx;
        destImageData.data[destIdx + i] = Math.round(top * (1 - fy) + bottom * fy);
      }
    }
  }

  destCtx.putImageData(destImageData, 0, 0);

  // Replace the current image with warped version
  const newImg = new Image();
  newImg.src = destCanvas.toDataURL();
  newImg.onload = () => {
    images[currentImageIndex] = new ImageObject(newImg);
    loadCurrentImage();
  };
}

    /* ========= Utility functions ========= */

    function computeHomography(srcPts, dstPts) {
      // Each pair gives 2 equations → 8 equations total
      const A = [];
      const b = [];

      for (let i = 0; i < 4; i++) {
        const { x: x1, y: y1 } = srcPts[i];
        const { x: x2, y: y2 } = dstPts[i];
        A.push([x1, y1, 1, 0, 0, 0, -x2 * x1, -x2 * y1]);
        A.push([0, 0, 0, x1, y1, 1, -y2 * x1, -y2 * y1]);
        b.push(x2);
        b.push(y2);
      }

      const h = solveLinearSystem(A, b);
      // Add the final h33 = 1
      h.push(1);
      return h;
    }

    function solveLinearSystem(A, b) {
      // Gaussian elimination for Ax = b
      const n = A[0].length;
      for (let i = 0; i < n; i++) {
        A[i] = [...A[i], b[i]]; // append RHS
      }

      for (let i = 0; i < n; i++) {
        // Find pivot
        let maxRow = i;
        for (let k = i + 1; k < n; k++) {
          if (Math.abs(A[k][i]) > Math.abs(A[maxRow][i])) maxRow = k;
        }
        [A[i], A[maxRow]] = [A[maxRow], A[i]];

        // Normalize pivot
        const pivot = A[i][i];
        if (Math.abs(pivot) < 1e-10) continue;
        for (let j = i; j <= n; j++) A[i][j] /= pivot;

        // Eliminate other rows
        for (let k = 0; k < n; k++) {
          if (k === i) continue;
          const factor = A[k][i];
          for (let j = i; j <= n; j++) A[k][j] -= factor * A[i][j];
        }
      }

      const x = new Array(n);
      for (let i = 0; i < n; i++) x[i] = A[i][n];
      return x;
    }



    function distance(p1, p2) {
      return Math.hypot(p1.x - p2.x, p1.y - p2.y);
    }

    function pointNearLine(px, py, a, b, threshold) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      const t = ((px - a.x) * dx + (py - a.y) * dy) / lenSq;
      if (t < 0 || t > 1) return false;
      const projX = a.x + t * dx;
      const projY = a.y + t * dy;
      const distSq = (projX - px) ** 2 + (projY - py) ** 2;
      return distSq < threshold * threshold;
    }

    async function dropHandler(event) {
    //event.preventDefault(); // ✅ Always prevent default first
      // ❌ Ignore drop if it was dropped on an <input>
      if (event.target.tagName === "INPUT") {
        return; // do nothing
      }

      const items = event.dataTransfer.items;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];

        if (item.kind === 'file') {
          event.preventDefault(); // prevent default only for files

          const file = item.getAsFile();

          if (file.type.startsWith('image/')) {
            await processFile(file);
            console.log("image");
          } else if (file.type === 'application/pdf') {
            fileListPdf.push({ file });
            await processPdf(file, true);
            console.log("pdf");
            setTimeout(editablesvg, 2000);
          } else {
            console.log("ignored file type:", file.type);
          }

        } else if (item.kind === 'string') {
          console.log("text dropped");
          
          if (item.type === 'text/plain') {
                item.getAsString((text) => {

                    const output = document.querySelector("#output");

                    // Split by line breaks (handles Windows + Mac + Linux)
                    const lines = text.split(/\r?\n/);
                    lines.forEach(line => {
                        const div = document.createElement("div");
                        div.textContent = line;
                        //output.appendChild(div);
                    });

                    console.log('Dropped text:', text);
                });
            } 
          // Handle HTML content
          else if (item.type === 'text/html') {
  item.getAsString((html) => {
    console.log('Pasted HTML:', html);
/*
    // Example: append to output div
    const output = document.querySelector("#output");
    const div = document.createElement("div");
    div.innerHTML = html; // be careful with innerHTML if content is untrusted
    output.appendChild(div);*/
  });
}
          
        }
      }
    }

    function updateImageSelector() {
      imageSelector.innerHTML = images.map((_, i) =>
        `<option value="${i}">Image ${i + 1}</option>`
      ).join("");
      imageSelector.value = currentImageIndex;
    }

    function loadCurrentImage() {
  const current = images[currentImageIndex];
  if (!current?.img) return;

  const img = current.img;

  // Ensure image is loaded
  if (!img.complete) {
    img.onload = () => loadCurrentImage();
    return;
  }

  // Normalize to 300 DPI
  const targetDPI = 300;
  const imageDPI = current.dpi || 300;
  const scaleFactor = imageDPI / targetDPI;

  // Calculate canvas size based on physical dimensions
  const displayWidth = img.width / scaleFactor;
  const displayHeight = img.height / scaleFactor;

  const canvas = document.getElementById("canvas");
  canvas.width = displayWidth;
  canvas.height = displayHeight;

  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height); // Clear before redraw
  ctx.drawImage(img, 0, 0, displayWidth, displayHeight);

  draw(); // Redraw overlays if any
  canvas.style.display = "block";

  // Setup rotation slider only if images are ready
  if (typeof setupRotationSlider === "function") setupRotationSlider();

  // Setup right-click handler
  canvas.oncontextmenu = handleMagicWandClick;

  // Manage current image (25px wide) in .app-controls container
const container = document.querySelector(".app-controls");
const imgId = `img-${currentImageIndex}`;

img.id = imgId;
img.style.width = "25px";
img.style.height = "auto";

// Keep only the current image inside the container
container.querySelectorAll('img[id^="img-"]').forEach((el) => {
  if (el !== img) el.remove();
});

if (!container.contains(img)) {
  container.appendChild(img);
}
}

    // Process image file dropped or pasted
    function processFile(file) {
      return new Promise((resolve) => {
        const img = new Image();
        img.src = URL.createObjectURL(file);
        img.onload = () => {
          images.push(new ImageObject(img, file));
          currentImageIndex = images.length - 1;
          updateImageSelector();
          loadCurrentImage();
          resolve();
        };
      });
    }

    async function processPdf(file, useTextOverlay = false) {
  const pdfBytes = await file.arrayBuffer();

  const loadingTask = pdfjsLib.getDocument({
    data: pdfBytes,
    fontExtraProperties: true,
    cMapUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/standard_fonts/'
  });

  const pdf = await loadingTask.promise;

  let container;

  if (useTextOverlay) {
    container = document.getElementById('svg-container');

    if (!container) {
      container = document.createElement('div');
      container.id = 'svg-container';
      document.querySelector("#pdfTools").appendChild(container);
      showTab('pdfTools');
    }

    const title = document.createElement('h2');
    title.textContent = file.name || 'Untitled PDF';
    container.appendChild(title);
  }

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);

    if (!useTextOverlay) {
      // 👉 Put your normal page processing logic here
      console.log(`Processing page ${pageNum}`);
      continue;
    }

    // ===== SVG + TEXT OVERLAY MODE =====
    const viewport = page.getViewport({ scale: 1 });
    const opList = await page.getOperatorList();
    const svgGfx = new pdfjsLib.SVGGraphics(page.commonObjs, page.objs);
    svgGfx.embedFonts = true;
    svgGfx.fontExtraProperties = true;

    const pageWrapper = document.createElement('div');
    pageWrapper.style.position = 'relative';
    pageWrapper.style.width = `${viewport.width}px`;
    pageWrapper.style.height = `${viewport.height}px`;

    try {
      const svg = await svgGfx.getSVG(opList, viewport);
      svg.style.position = 'absolute';
      pageWrapper.appendChild(svg);

      renderedSVGs.push({
        svgElement: svg,
        fileName: `${file.name.replace(/\.pdf$/i, '')}_page${pageNum}.svg`
      });

    } catch (err) {
      console.warn(`Page ${pageNum} SVG render failed:`, err);
    }

    // ===== TEXT LAYER =====
    const textContent = await page.getTextContent();    
        console.log(textContent);
        let text = textContent.items.map(item => item.str).join("<br>");
        console.log(text);
        if (pdf.numPages<10){
        document.querySelector("#output").innerHTML = text;
        }
    const textLayerDiv = document.createElement('div');
    textLayerDiv.className = 'text-layer';
    textLayerDiv.style.display = "none";
    textLayerDiv.style.width = `${viewport.width}px`;
    textLayerDiv.style.height = `${viewport.height}px`;
    textLayerDiv.style.position = 'absolute';
    textLayerDiv.style.top = '0';
    textLayerDiv.style.left = '0';
    textLayerDiv.style.pointerEvents = 'none';

    for (const item of textContent.items) {
      const transform = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const x = transform[4];      
      const y = transform[5]; // flip Y
      const fontSize = Math.hypot(transform[2], transform[3]);

      const span = document.createElement('span');
      span.textContent = item.str;
      span.style.position = 'absolute';
      span.style.left = `${x}px`;
      span.style.top = `${y - fontSize}px`;
      span.style.fontSize = `${fontSize}px`;
      span.style.fontFamily = item.fontName || 'sans-serif';

      textLayerDiv.appendChild(span);
    }

    pageWrapper.appendChild(textLayerDiv);

    const label = document.createElement('h4');
    label.textContent = `Page ${pageNum}`;
    container.appendChild(label);
    container.appendChild(pageWrapper);
  }
}

function processSvgFile(file) {
    return new Promise((resolve, reject) => {
        // Since renderUnifiedBox already handles displaying the SVG,
        // we just resolve successfully here and avoid clearing #output.
        resolve();
    });
}

     document.addEventListener('paste', async (e) => {
    const clipboardData = e.clipboardData || e.originalEvent.clipboardData;
    if (!clipboardData) return;

    const output = document.querySelector("#output");
    const getAsStringAsync = (item) => new Promise((resolve) => item.getAsString(resolve));

    // Generic helper to render/accumulate container content with a toggle button
const renderUnifiedBox = (className, rawContent, isSvg = false) => {
    if (!output) return;
    let wrapper = document.querySelector(`.${className}`);
    let contentBox, toggleBtn;

    if (!wrapper) {
        wrapper = document.createElement("div");
        wrapper.className = className;
        wrapper.style.cssText = "margin: 15px 0; border: 1px solid #ccc; padding: 10px; border-radius: 4px;";

        const toolbar = document.createElement("div");
        toolbar.style.cssText = "margin-bottom: 8px; text-align: right;";
        
        toggleBtn = document.createElement("button");
        toggleBtn.type = "button";

        contentBox = document.createElement("div");
        contentBox.className = "content-box";

        let isRaw = false;
        const updateView = () => {
            const items = JSON.parse(contentBox.dataset.items || "[]");
            if (isRaw) {
                // Join raw sources with spacing
                contentBox.textContent = items.map(item => item.raw).join("\n\n---\n\n");
                contentBox.style.cssText = "white-space: pre-wrap; font-family: monospace; background: #f4f4f4; padding: 8px;";
                toggleBtn.textContent = isSvg ? "View Rendered SVG" : "View Styled HTML";
            } else {
                contentBox.innerHTML = "";
                contentBox.style.cssText = "";
                // Append each rendered item properly using DOM parsing or SVG container creation
                items.forEach(item => {
                    if (isSvg) {
                        const container = document.createElement("div");
                        container.innerHTML = item.raw;
                        const svgElem = container.querySelector("svg");
                        if (svgElem) contentBox.appendChild(svgElem);
                    } else {
                        const div = document.createElement("div");
                        div.innerHTML = item.html;
                        contentBox.appendChild(div);
                    }
                });
                toggleBtn.textContent = isSvg ? "View Raw SVG Source" : "View Raw HTML Source";
            }
        };

        toggleBtn.onclick = () => { isRaw = !isRaw; updateView(); };
        toolbar.appendChild(toggleBtn);
        wrapper.append(toolbar, contentBox);        
        document.querySelector("#htmlEditing").appendChild(wrapper);
    } else {
        contentBox = wrapper.querySelector(".content-box");
        toggleBtn = wrapper.querySelector("button");
    }

    // Accumulate items safely using a dataset array instead of raw HTML string concatenation
    const existingItems = JSON.parse(contentBox.dataset.items || "[]");
    existingItems.push({ raw: rawContent, html: rawContent });
    contentBox.dataset.items = JSON.stringify(existingItems);

    // Refresh view state
    const isRawMode = toggleBtn && toggleBtn.textContent.includes("Rendered");
    if (isRawMode) {
        contentBox.textContent = existingItems.map(item => item.raw).join("\n\n---\n\n");
    } else {
        contentBox.innerHTML = "";
        existingItems.forEach(item => {
            if (isSvg) {
                const container = document.createElement("div");
                container.innerHTML = item.raw;
                const svgElem = container.querySelector("svg");
                if (svgElem) contentBox.appendChild(svgElem);
            } else {
                const div = document.createElement("div");
                div.innerHTML = item.html;
                contentBox.appendChild(div);
            }
        });
        toggleBtn.textContent = isSvg ? "View Raw SVG Source" : "View Raw HTML Source";
    }
};

    const promises = Array.from(clipboardData.items).map(async (item) => {
        try {
            // 1. Direct SVG String
            if (item.kind === 'string' && item.type === 'image/svg+xml') {
                const svg = await getAsStringAsync(item);
                renderUnifiedBox("pasted-svg-container", svg, true);
                return await processSvgFile(new File([new Blob([svg], { type: 'image/svg+xml' })], "pasted-shape.svg", { type: 'image/svg+xml' }));
            }

            // 2. HTML Markup (SVG, Tables, Rich Text)
            if (item.kind === 'string' && item.type === 'text/html') {
                const html = await getAsStringAsync(item);
                const doc = new DOMParser().parseFromString(html, 'text/html');
                
                const svgEl = doc.querySelector('svg');
                if (svgEl) {
                    renderUnifiedBox("pasted-svg-container", svgEl.outerHTML, true);
                    return await processSvgFile(new File([new Blob([svgEl.outerHTML], { type: 'image/svg+xml' })], "pasted-shape.svg", { type: 'image/svg+xml' }));
                }

                const tableEl = doc.querySelector('table');
                if (tableEl && output) {
                    output.appendChild(tableEl.cloneNode(true));
                    const tableData = Array.from(tableEl.querySelectorAll('tr')).map(row => 
                        Array.from(row.querySelectorAll('th, td')).map(cell => cell.textContent.trim())
                    );
                    return { type: 'table', format: 'html', content: tableData };
                }

                renderUnifiedBox("pasted-html-container", html, false);
                return { type: 'html', content: html };
            }

            // 3. Files (SVG, PDF, Images)
            if (item.kind === 'file') {
                const file = item.getAsFile();
                if (!file) return null;

                if (file.type === 'image/svg+xml' || file.name.endsWith('.svg')) {
                    const svg = await file.text();
                    renderUnifiedBox("pasted-svg-container", svg, true);
                    return await processSvgFile(file);
                }
                if (file.type === 'application/pdf') {
                    if (typeof fileListPdf !== 'undefined') fileListPdf.push({ file });
                    return await processPdf(file, true);
                }
                if (file.type.startsWith('image/')) return await processFile(file);
            }

            // 4. Plain Text Fallback
            if (item.kind === 'string' && item.type === 'text/plain') {
                const text = await getAsStringAsync(item);
                if (output) {
                    if (text.trim().startsWith('<')) {
                        const div = document.createElement("div");
                        div.innerHTML = text;
                        output.appendChild(div);
                        return { type: 'html', content: text };
                    }
                    text.split(/\r?\n/).forEach(line => {
                        const d = document.createElement("div");
                        d.textContent = line;
                        output.appendChild(d);
                    });
                }
                return { type: 'text', content: text };
            }
        } catch (err) {
            console.error(`Error processing item (${item.type}):`, err);
            return { type: 'error', error: err };
        }
    });

    await Promise.all(promises);
}, false);

    async function handleClipboardFiles(files) {
      const promises = [];

      for (const file of files) {
        if (file.type.startsWith('image/')) {
          promises.push(processFile(file));
        } else if (file.type === 'application/pdf') {
          fileListPdf.push({ file });
          promises.push(processPdf(file, true));
        }
      }

      try {
        await Promise.all(promises);
        console.log('✅ All files processed:', files);
      } catch (error) {
        console.error('❌ Error processing files:', error);
      }
    }

    // 🧩 Handle button click (secure clipboard access)
document.querySelector("#pastebutton").addEventListener('click', async () => {
  try {
    const clipboardItems = await navigator.clipboard.read();
    const files = [];

    for (const clipboardItem of clipboardItems) {
      // Prioritize checking if it contains SVG markup or Plain Text first
      if (clipboardItem.types.includes('image/svg+xml')) {
        const blob = await clipboardItem.getType('image/svg+xml');
        const svgText = await blob.text();
        
        const pre = document.createElement('pre');
        pre.innerText = svgText;
        document.querySelector("#output").appendChild(pre);
        break; // Stop checking other types for this item to avoid duplicates
      } else if (clipboardItem.types.includes('text/plain')) {
        const blob = await clipboardItem.getType('text/plain');
        const text = await blob.text();
        
        document.querySelector("#output").innerText += text;
        break; // Stop checking other types for this item
      }

      // Handle other binary files (PNG, JPG, PDF, etc.)
      for (const type of clipboardItem.types) {
        if (type.startsWith('image/') || type === 'application/pdf') {
          const blob = await clipboardItem.getType(type);
          const extension = type.split('/')[1] || 'bin';
          const file = new File([blob], `clipboard_${Date.now()}.${extension}`, { type });
          files.push(file);
        }
      }
    }

    if (files.length > 0) {
      await handleClipboardFiles(files);
    }
  } catch (err) {
    console.error('❌ Clipboard read failed:', err);
    alert('Clipboard access not allowed or not supported in this browser.');
  }
});

    // Attach drop and dragover event listeners
    document.body.addEventListener("dragover", (e) => {
// Allow normal behavior inside contenteditable
  if (e.target.closest('[contenteditable="true"]')) {
    return;
  }

  // Only prevent default for file drops
  if (e.dataTransfer.types.includes("Files")) {
    e.preventDefault();
  }
});
    
    const rotateBtn = document.querySelector("#rotate");

let isRotating = false;

rotateBtn?.addEventListener("click", async () => {
  if (isRotating) return; // prevent double clicks
  isRotating = true;

  try {
    await rotateCurrentImage();
    loadCurrentImage();
  } catch (err) {
    console.error("Rotation failed:", err);
  } finally {
    isRotating = false;
  }
});

async function rotateCurrentImage() {
  if (!canvas || !ctx) throw new Error("Canvas not initialized");
  if (!images?.length) throw new Error("No images available");

  const current = images[currentImageIndex];
  if (!current) throw new Error("Invalid current image");

  return new Promise((resolve, reject) => {
    try {
      const oldWidth = canvas.width;
      const oldHeight = canvas.height;

      // Save canvas to offscreen canvas (more efficient than DOM canvas)
      const offscreen = document.createElement("canvas");
      offscreen.width = oldWidth;
      offscreen.height = oldHeight;

      const offCtx = offscreen.getContext("2d");
      if (!offCtx) throw new Error("Could not get offscreen context");

      offCtx.drawImage(canvas, 0, 0);

      // Resize main canvas
      canvas.width = oldHeight;
      canvas.height = oldWidth;

      // Rotate 90° clockwise
      ctx.save();
      ctx.translate(canvas.width, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(offscreen, 0, 0);
      ctx.restore();

      // Rotate points correctly using old dimensions
      const rotatedPoints = (current.points || []).map(pt => ({
        x: oldHeight - pt.y,
        y: pt.x
      }));

      // Create new image from rotated canvas
      const newImg = new Image();
      newImg.src = canvas.toDataURL();

      newImg.onload = () => {
        try {
          const imgObj = new ImageObject(newImg);
          imgObj.points = rotatedPoints;

          images[currentImageIndex] = imgObj;

          // Cleanup old state only after success
          resolve();
        } catch (e) {
          reject(e);
        }
      };

      newImg.onerror = reject;

    } catch (error) {
      reject(error);
    }
  });
}



    const removePointsBtn = document.getElementById("removePointsBtn");

    let pointsVisible = true; // Initially assume points are visible

    // Toggle points visibility on button click
    removePointsBtn.addEventListener("click", () => {
      const current = images[currentImageIndex];

      if (pointsVisible) {
        current.hiddenPoints = current.points; // Temporarily store current points
        current.points = []; // Clear points
        pointsDrawn = false;
        removePointsBtn.textContent = "Show Points"; // Update button label
      } else {
        current.points = current.hiddenPoints || []; // Restore points
        pointsDrawn = true;
        removePointsBtn.textContent = "Remove Points"; // Update button label
      }

      pointsVisible = !pointsVisible; // Toggle the state
      draw(); // Redraw the canvas
    });


    function drawSelectionRectangle() {
      if (!rectStart || !rectEnd) return;
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 0, 255, 0.6)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 2]);
      ctx.strokeRect(
        Math.min(rectStart.x, rectEnd.x),
        Math.min(rectStart.y, rectEnd.y),
        Math.abs(rectStart.x - rectEnd.x),
        Math.abs(rectStart.y - rectEnd.y)
      );
      ctx.restore();
    }

    let drawingRectangle = false;
    let rectStart = null;
    let rectEnd = null;
    let lockAspectRatio = false;
    let mousePosition = null;

    function fixMouse(e) {
      const rect = canvas.getBoundingClientRect();

      // CSS mouse position relative to canvas
      const cssX = e.clientX - rect.left;
      const cssY = e.clientY - rect.top;

      // Ratio of internal canvas size vs displayed size
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;

      return {
        x: cssX * scaleX,
        y: cssY * scaleY
      };
    }


    // Change cursor when entering/leaving canvas
    canvas.addEventListener("mouseenter", () => {
      canvas.style.cursor = "crosshair"; // crosshair when inside
    });

    canvas.addEventListener("mouseleave", () => {
      canvas.style.cursor = "default"; // normal cursor outside
    });

    canvas.addEventListener("mouseleave", () => {
      mousePosition = null;
      draw(); // Redraw without guides
    });

    canvas.addEventListener("mousedown", (e) => {
      const current = images[currentImageIndex];
      const m = fixMouse(e);
      const x = m.x;
      const y = m.y;

      draggingPoint = null;

      for (let pt of current.points) {
        const dx = pt.x - x;
        const dy = pt.y - y;
        if (dx * dx + dy * dy < 100) {
          draggingPoint = pt;
          return;
        }
      }

      for (let i = 0; i < current.points.length; i++) {
        const a = current.points[i];
        const b = current.points[(i + 1) % current.points.length];
        if (pointNearLine(x, y, a, b, 6)) {
          draggingPoint = { line: [a, b], dx: x, dy: y };
          return;
        }
      }

      if (e.shiftKey) {
        rectStart = { x, y };
        rectEnd = { x, y };
        drawingRectangle = true;
        lockAspectRatio = e.ctrlKey;
      }
    });


    canvas.addEventListener("dblclick", (e) => {
      const m = fixMouse(e);
      const x = m.x;
      const y = m.y;

      rectStart = { x, y };
      rectEnd = { x, y };
      drawingRectangle = true;
      lockAspectRatio = e.ctrlKey;
    });



    canvas.addEventListener("mousemove", (e) => {
      const m = fixMouse(e);
      const x = m.x;
      const y = m.y;

      mousePosition = { x, y };

      if (draggingPoint) {
        const current = images[currentImageIndex];
        if (draggingPoint.line) {
          const [a, b] = draggingPoint.line;
          const dx = x - draggingPoint.dx;
          const dy = y - draggingPoint.dy;
          a.x += dx; a.y += dy;
          b.x += dx; b.y += dy;
          draggingPoint.dx = x;
          draggingPoint.dy = y;
        } else {
          draggingPoint.x = x;
          draggingPoint.y = y;
        }
        canvas.style.cursor = "grabbing";
        draw();
        
      }

      if (drawingRectangle) {
        let x2 = x;
        let y2 = y;

        if (lockAspectRatio) {
          const ratio = 35 / 45;
          const dx = x - rectStart.x;
          const dy = y - rectStart.y;
          if (Math.abs(dx) > Math.abs(dy)) {
            x2 = rectStart.x + dx;
            y2 = rectStart.y + (Math.sign(dx) * Math.abs(dx)) / ratio;
          } else {
            y2 = rectStart.y + dy;
            x2 = rectStart.x + (Math.sign(dy) * Math.abs(dy)) * ratio;
          }
        }

        rectEnd = { x: x2, y: y2 };
      }

      draw();
      drawSelectionRectangle();

      if (e.shiftKey) {
        drawGuides();
      }
      // 🔍 zoom helper
  //drawZoomHelper(x, y);
    });

    function drawZoomHelper(mx, my) {
  const zoom = 5;
  const size = 40;
  const padding = 10;

  const destW = size * zoom;
  const destH = size * zoom;

  // Default position (bottom-right of cursor)
  let dx = mx + padding;
  let dy = my + padding;

  // Clamp to canvas bounds
  if (dx + destW > canvas.width) {
    dx = mx - padding - destW;
  }
  if (dy + destH > canvas.height) {
    dy = my - padding - destH;
  }

  // Final safety clamp (in case cursor is near edges)
  dx = Math.max(0, Math.min(dx, canvas.width - destW));
  dy = Math.max(0, Math.min(dy, canvas.height - destH));

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  ctx.drawImage(
    canvas,
    mx - size / 2,
    my - size / 2,
    size,
    size,
    dx,
    dy,
    destW,
    destH
  );

  ctx.strokeStyle = "limegreen";
  ctx.lineWidth = 2;
  ctx.strokeRect(dx, dy, destW, destH);

  ctx.restore();
}




    canvas.addEventListener("mouseup", () => {
      if (drawingRectangle && rectStart && rectEnd) {
        const current = images[currentImageIndex];

        // Define corners in clockwise order: TL, TR, BR, BL
        const x1 = rectStart.x;
        const y1 = rectStart.y;
        const x2 = rectEnd.x;
        const y2 = rectEnd.y;

        current.points = [
          { x: Math.min(x1, x2), y: Math.min(y1, y2) },
          { x: Math.max(x1, x2), y: Math.min(y1, y2) },
          { x: Math.max(x1, x2), y: Math.max(y1, y2) },
          { x: Math.min(x1, x2), y: Math.max(y1, y2) }
        ];

        pointsDrawn = true;
        rectStart = rectEnd = null;
        drawingRectangle = false;
        lockAspectRatio = false;
        draw();
      }

      draggingPoint = null;
    });

    function drawGuides() {
      if (!mousePosition) return;

      ctx.save();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);

      ctx.beginPath();
      ctx.moveTo(mousePosition.x, 0);
      ctx.lineTo(mousePosition.x, canvas.height);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, mousePosition.y);
      ctx.lineTo(canvas.width, mousePosition.y);
      ctx.stroke();

      ctx.restore();
    }

    function sharpenImage() {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;
      const width = imageData.width;
      const height = imageData.height;

      // Sharpening kernel
      const kernel = [
        0, -1, 0,
        -1, 5, -1,
        0, -1, 0
      ];

      const newData = new Uint8ClampedArray(data.length);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let r = 0, g = 0, b = 0;

          // Apply the kernel
          for (let ky = -1; ky <= 1; ky++) {
            for (let kx = -1; kx <= 1; kx++) {
              const pixelX = x + kx;
              const pixelY = y + ky;
              const pixelIndex = ((pixelY * width) + pixelX) * 4;

              if (pixelX >= 0 && pixelX < width && pixelY >= 0 && pixelY < height) {
                const kernelValue = kernel[(ky + 1) * 3 + (kx + 1)];
                r += data[pixelIndex] * kernelValue;
                g += data[pixelIndex + 1] * kernelValue;
                b += data[pixelIndex + 2] * kernelValue;
              }
            }
          }

          const newPixelIndex = (y * width + x) * 4;
          newData[newPixelIndex] = Math.min(255, Math.max(0, r));     // Red
          newData[newPixelIndex + 1] = Math.min(255, Math.max(0, g)); // Green
          newData[newPixelIndex + 2] = Math.min(255, Math.max(0, b)); // Blue
          newData[newPixelIndex + 3] = data[newPixelIndex + 3];       // Alpha
        }
      }

      // Update the canvas with the new image data
      const newImageData = new ImageData(newData, width, height);
      ctx.putImageData(newImageData, 0, 0);
      window.image = newImageData;
    }

    const sharpen = (ctx, w, h, mix) => {
      var x, sx, sy, r, g, b, a, dstOff, srcOff, wt, cx, cy, scy, scx,
        weights = [0, -1, 0, -1, 5, -1, 0, -1, 0],
        katet = Math.round(Math.sqrt(weights.length)),
        half = (katet * 0.5) | 0,
        dstData = ctx.createImageData(w, h),
        dstBuff = dstData.data,
        srcBuff = ctx.getImageData(0, 0, w, h).data,
        y = h;
      while (y--) {
        x = w;
        while (x--) {
          sy = y;
          sx = x;
          dstOff = (y * w + x) * 4;
          r = 0;
          g = 0;
          b = 0;
          a = 0;
          if (x > 0 && y > 0 && x < w - 1 && y < h - 1) {
            for (cy = 0; cy < katet; cy++) {
              for (cx = 0; cx < katet; cx++) {
                scy = sy + cy - half;
                scx = sx + cx - half;

                if (scy >= 0 && scy < h && scx >= 0 && scx < w) {
                  srcOff = (scy * w + scx) * 4;
                  wt = weights[cy * katet + cx];

                  r += srcBuff[srcOff] * wt;
                  g += srcBuff[srcOff + 1] * wt;
                  b += srcBuff[srcOff + 2] * wt;
                  a += srcBuff[srcOff + 3] * wt;
                }
              }
            }

            dstBuff[dstOff] = r * mix + srcBuff[dstOff] * (1 - mix);
            dstBuff[dstOff + 1] = g * mix + srcBuff[dstOff + 1] * (1 - mix);
            dstBuff[dstOff + 2] = b * mix + srcBuff[dstOff + 2] * (1 - mix);
            dstBuff[dstOff + 3] = srcBuff[dstOff + 3];
          } else {
            dstBuff[dstOff] = srcBuff[dstOff];
            dstBuff[dstOff + 1] = srcBuff[dstOff + 1];
            dstBuff[dstOff + 2] = srcBuff[dstOff + 2];
            dstBuff[dstOff + 3] = srcBuff[dstOff + 3];
          }
        }
      }

      ctx.putImageData(dstData, 0, 0);
    }

    /*
    document.querySelector('#sharpenImage').addEventListener("click", function(){
    sharpenImage();  
  })
    */

    document.querySelector('#sharpenImage').addEventListener("click", function () {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      sharpen(ctx, canvas.width, canvas.height, 1.0);  // Full sharpening (mix = 1.0)
    });
    
    document.querySelector('#copyImage').addEventListener("click", async function () {
    const canvas = document.querySelector("canvas");
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    
    // Convert the canvas to a Blob and copy it to the clipboard
    canvas.toBlob(async function(blob) {
        if (!blob) {
            console.error("Failed to create blob from canvas.");
            return;
        }

        try {
            const item = new ClipboardItem({ "image/png": blob });
            await navigator.clipboard.write([item]);
            console.log("Image copied to clipboard successfully!");
            
            // Optional: Give visual feedback to the user
            // e.g., this.textContent = "Copied!";
        } catch (err) {
            console.error("Failed to copy image to clipboard: ", err);
        }
    }, "image/png");
});

document.querySelector('#copyPdf').addEventListener("click", async function () {
    const canvas = document.querySelector("canvas");
    
    if (!canvas) {
        console.error("Canvas element not found.");
        return;
    }

    // Convert canvas to a Blob (PNG format)
    canvas.toBlob(async function(blob) {
        if (!blob) {
            console.error("Failed to create blob from canvas.");
            return;
        }

        try {
            // Read blob as ArrayBuffer for pdf-lib
            const arrayBuffer = await blob.arrayBuffer();

            // Create a new PDF document using pdf-lib
            const pdfDoc = await PDFLib.PDFDocument.create();
            
            // Embed the PNG image bytes into the PDF
            const pngImage = await pdfDoc.embedPng(arrayBuffer);

            // Add a page matching the exact pixel dimensions of your canvas
            const page = pdfDoc.addPage([canvas.width, canvas.height]);

            // Draw the image to fill the page entirely
            page.drawImage(pngImage, {
                x: 0,
                y: 0,
                width: canvas.width,
                height: canvas.height,
            });

            // Serialize the PDF to bytes
            const pdfBytes = await pdfDoc.save();

            // Generate a formatted timestamp string for the filename
            const now = new Date();
            const year = now.getFullYear();
            const month = String(now.getMonth() + 1).padStart(2, '0');
            const day = String(now.getDate()).padStart(2, '0');
            const hours = String(now.getHours()).padStart(2, '0');
            const minutes = String(now.getMinutes()).padStart(2, '0');
            const seconds = String(now.getSeconds()).padStart(2, '0');
            const timestamp = `${year}-${month}-${day}_${hours}-${minutes}-${seconds}`;

            // Trigger browser download via a temporary blob URL with dynamic name
            const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
            const pdfUrl = URL.createObjectURL(pdfBlob);
            
            const link = document.createElement('a');
            link.href = pdfUrl;
            link.download = `PDF-${timestamp}.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            
            // Clean up the URL object
            URL.revokeObjectURL(pdfUrl);

            console.log("PDF generated and downloaded successfully using pdf-lib!");
            
            // Optional: Give visual feedback to the user
            // this.textContent = "Downloaded PDF!";
        } catch (err) {
            console.error("Failed to generate PDF with pdf-lib: ", err);
        }
    }, "image/png");
});

    document.querySelector("#oneidcard").addEventListener("click", function () {
      document.querySelectorAll("img").forEach(function (e) {
        e.style.width = "3.4in";
        e.style.height = "2.2in";
      });
      document.querySelector("table").style.margin = "0 auto";
      document.querySelector("table").style.borderSpacing = "45px 15px";
      document.querySelector("table").style.pageBreakAfter = "always";

      // Clone the table node
      const clonedNode = document.querySelector('#array table').cloneNode(true);
      // Set padding style
      clonedNode.style.paddingTop = '0.1in';
      // Append the cloned node
      document.querySelector("#array").appendChild(clonedNode);

      document.querySelectorAll("#array table:nth-child(1) tr td:nth-child(1) img").forEach(function (e) {
        e.parentElement.style.width = "3.4in";
        e.remove();

      });

      let imgs = document.querySelectorAll("#array table:nth-child(1) td:nth-child(2) img");

      for (let i = 0; i < Math.ceil((imgs.length - 1) / 2); i++) {
        let tds = document.querySelectorAll("#array table:nth-child(1) td:nth-child(1)");
        let emptyTd = Array.from(tds).find(td => !td.querySelector("img"));
        if (emptyTd) {
          emptyTd.replaceChildren(imgs[imgs.length - 1 - i]);
        }
      }

      document.querySelectorAll("#array table:last-child tr td:nth-child(2) img").forEach(function (e) {
        e.parentElement.style.width = "3.4in";
        e.remove();
        //e.parentElement.replaceChildren(e.closest("tr").nextElementSibling.querySelector("td:nth-child(1) img"))
      });

      let imgs1 = document.querySelectorAll("#array table:nth-of-type(2) td:nth-child(1) img");

      for (let i = 0; i < Math.ceil((imgs1.length - 1) / 2); i++) {
        let tds = document.querySelectorAll("#array table:nth-of-type(2) td:nth-child(2)");
        let emptyTd = Array.from(tds).find(td => !td.querySelector("img"));
        if (emptyTd) {
          emptyTd.replaceChildren(imgs1[imgs1.length - 1 - i]);
        }
      }

    })

    function idcard() {
      //await generatePortraitPDF();

      const tds = document.querySelectorAll("#array table td");

images.forEach(function (e, index) {
    if (tds[index]) {
        tds[index].innerHTML = `<img src="${e.img.src}" style="width:3.4in; height:2.2in;">`;
    }
});
      
      document.querySelector("table").style.margin = "0 auto";
      document.querySelector("table").style.borderSpacing = "0.4in 0.2in";
      document.querySelector("table").style.pageBreakAfter = "always";
    document.querySelector("#array").style.display = "block";

      // Ask the user
      const printType = confirm("Click OK for double-sided printing, or Cancel for single-sided printing.");

      if (printType) {
        // Clone the table node
        const clonedNode = document.querySelector('#array table').cloneNode(true);

        // Set padding style
        clonedNode.style.paddingTop = '0.1in';

        // Append the cloned node
        document.querySelector("#array").appendChild(clonedNode);

        window.print();
      } else {
        window.print();
        window.print();
      }

    }

    document.querySelector('#idcardstacked').addEventListener("click", function () {

      const table = document.querySelector("table");
      table.style.margin = "0 auto";
      table.style.marginTop = "0.1in";
      //table.style.borderSpacing = "20px";

      // Resize all images
      document.querySelectorAll("img").forEach(function (e) {
        e.style.width = "3.4in";
        e.style.height = "2.2in";
      });

      document.querySelectorAll("#array img").forEach((img, index) => {
        document.querySelectorAll("#array td:nth-child(1)")[index].appendChild(img);
      });

      document.querySelectorAll("#array td:nth-child(2)").forEach(function (e) {
        e.remove();
      })

      document.querySelectorAll("img")[1].style.scale = "-1";

    });

    // Declare `dirHandle` as a global variable.
    let dirHandle;

    document.querySelector('#resizeimage').addEventListener("click", async function () {
      if (document.querySelector('.selected')) {
        document.querySelector('.selected').style.outline = '';

        const selectedImg = document.querySelector('.selected');
        images.push(new ImageObject(selectedImg, selectedImg.file || null));

        document.querySelector('.selected').classList.remove('selected');
        currentImageIndex = images.length - 1;
        images[currentImageIndex].points = []; // Clear points
        pointsDrawn = false;  // Enable drawing points/lines after switching images

        updateImageSelector();
        loadCurrentImage();
      }

      const originalCanvas = document.querySelector('canvas');
      const input = document.querySelector("#output");
      const targetSizeKB = parseFloat(input.value) - 0.2;  // Assuming input is a number

      function resizeCanvas(canvas, scale) {
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = canvas.width * scale;
        tempCanvas.height = canvas.height * scale;
        const ctx = tempCanvas.getContext('2d');
        ctx.drawImage(canvas, 0, 0, tempCanvas.width, tempCanvas.height);
        return tempCanvas;
      }

      function getJPEGBlob(canvas, quality, callback) {
        canvas.toBlob((blob) => {
          callback(blob);
        }, 'image/jpeg', quality);
      }

      function findBestJPEGQuality(canvas, targetKB, callback) {
        let low = 0.1;
        let high = 1.0;
        let iterations = 10;
        let i = 0;

        function next() {
          if (i >= iterations) {
            getJPEGBlob(canvas, (low + high) / 2, callback);
            return;
          }

          const mid = (low + high) / 2;

          getJPEGBlob(canvas, mid, (blob) => {
            const sizeKB = blob.size / 1024;
            console.log(
              "Quality " + mid.toFixed(2) + " → " + sizeKB.toFixed(2) + "KB"
            );

            if (sizeKB > targetKB) {
              high = mid;
            } else {
              low = mid;
            }

            i++;
            next();
          });
        }

        next();
      }

      // Slightly resize canvas (e.g., 90%)
      const resizedCanvas = resizeCanvas(originalCanvas, 0.9);

      // Then compress to JPEG to reach target file size
      findBestJPEGQuality(resizedCanvas, targetSizeKB, async (blob) => {
        const finalSizeKB = (blob.size / 1024).toFixed(2);
        console.log("✅ Final size: " + finalSizeKB + " KB");

        // First check if `dirHandle` is in localStorage
        if (!dirHandle) {
          try {
            // Check if the `dirHandle` exists in localStorage
            const storedHandle = localStorage.getItem('dirHandle');
            if (storedHandle) {
              // If the handle exists, retrieve it and parse it
              dirHandle = JSON.parse(storedHandle);
            } else {
              // Request the directory picker if not available
              const handle = await window.showDirectoryPicker();
              const permission = await handle.requestPermission({ mode: 'readwrite' });

              if (permission === 'granted') {
                dirHandle = handle;
                // Store the `dirHandle` in localStorage for future use
                localStorage.setItem('dirHandle', JSON.stringify(dirHandle));
              } else {
                console.log('Permission denied.');
                return;
              }
            }
          } catch (err) {
            console.log(`Error: ${err.message}`);
            return;
          }
        }

        // Save the optimized image file to the selected directory
        try {
          const fileHandle = await dirHandle.getFileHandle(`${Date.now()}.jpg`, { create: true });
          const writable = await fileHandle.createWritable();
          await writable.write(blob);
          await writable.close();
          console.log('File written: optimized_canvas_image.jpg');
        } catch (err) {
          console.log(`Error writing file: ${err.message}`);
        }
      });
    });

    // Listen for the beforeunload event to clear the localStorage entry when the page is closed
    window.addEventListener('beforeunload', () => {
      localStorage.removeItem('dirHandle');
      console.log("✅ Removed dirHandle from localStorage on page close.");
    });

    // Utility to get touch coordinates
    // Utility to get touch coordinates scaled to canvas internal resolution
    function getTouchPos(touch, canvas) {
      const rect = canvas.getBoundingClientRect();
      
      // Account for potential CSS padding/borders inside the element box
      const style = window.getComputedStyle(canvas);
      const borderLeft = parseFloat(style.borderLeftWidth) || 0;
      const borderTop = parseFloat(style.borderTopWidth) || 0;
      const paddingLeft = parseFloat(style.paddingLeft) || 0;
      const paddingTop = parseFloat(style.paddingTop) || 0;

      // Effective rendered width/height of the canvas content area minus padding/borders
      const renderWidth = rect.width - borderLeft - borderTop - paddingLeft - paddingTop; // fallback safety
      
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;

      return {
        x: (touch.clientX - rect.left - borderLeft - paddingLeft) * scaleX,
        y: (touch.clientY - rect.top - borderTop - paddingTop) * scaleY
      };
    }

    canvas.addEventListener("touchstart", (e) => {
      if (e.touches.length > 1) return; // Ignore multi-touch
      const touch = e.touches[0];
      const pos = getTouchPos(touch, canvas);

      const current = images[currentImageIndex];
      draggingPoint = null;

      for (let pt of current.points) {
        const dx = pt.x - pos.x;
        const dy = pt.y - pos.y;
        if (dx * dx + dy * dy < 100) {
          draggingPoint = pt;
          return;
        }
      }

      for (let i = 0; i < current.points.length; i++) {
        const a = current.points[i];
        const b = current.points[(i + 1) % current.points.length];
        if (pointNearLine(pos.x, pos.y, a, b, 6)) {
          draggingPoint = { line: [a, b], dx: pos.x, dy: pos.y };
          return;
        }
      }

      // Start rectangle selection if user taps while holding shiftKey (won't work on mobile)
      rectStart = pos;
      rectEnd = pos;
      drawingRectangle = true;

      e.preventDefault();
    }, { passive: false });

    canvas.addEventListener("touchmove", (e) => {
      if (e.touches.length > 1) return;
      const touch = e.touches[0];
      const pos = getTouchPos(touch, canvas);

      if (draggingPoint) {
        const current = images[currentImageIndex];
        if (draggingPoint.line) {
          const [a, b] = draggingPoint.line;
          const dx = pos.x - draggingPoint.dx;
          const dy = pos.y - draggingPoint.dy;
          a.x += dx;
          a.y += dy;
          b.x += dx;
          b.y += dy;
          draggingPoint.dx = pos.x;
          draggingPoint.dy = pos.y;
        } else {
          draggingPoint.x = pos.x;
          draggingPoint.y = pos.y;
        }
        draw();
      }

      if (drawingRectangle) {
        rectEnd = pos;
        draw();
        drawSelectionRectangle();
      }

      e.preventDefault();
    }, { passive: false });

    canvas.addEventListener("touchend", () => {
      if (drawingRectangle && rectStart && rectEnd) {
        const current = images[currentImageIndex];
        const x1 = rectStart.x;
        const y1 = rectStart.y;
        const x2 = rectEnd.x;
        const y2 = rectEnd.y;

        current.points = [
          { x: Math.min(x1, x2), y: Math.min(y1, y2) },
          { x: Math.max(x1, x2), y: Math.min(y1, y2) },
          { x: Math.max(x1, x2), y: Math.max(y1, y2) },
          { x: Math.min(x1, x2), y: Math.max(y1, y2) }
        ];

        pointsDrawn = true;
        rectStart = rectEnd = null;
        drawingRectangle = false;
        draw();
      }

      draggingPoint = null;
    });

    function applyContrastStretching(brighten = false) {
      const canvas1 = document.getElementById("canvas");
      const ctx1 = canvas1.getContext("2d");

      const originalImage = ctx1.getImageData(0, 0, canvas1.width, canvas1.height);

      const imgData = new ImageData(
        new Uint8ClampedArray(originalImage.data),
        originalImage.width,
        originalImage.height
      );
      const data = imgData.data;

      // Find min and max for each color channel separately
      let minR = 255, maxR = 0;
      let minG = 255, maxG = 0;
      let minB = 255, maxB = 0;

      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < minR) minR = data[i];
        if (data[i] > maxR) maxR = data[i];
        if (data[i + 1] < minG) minG = data[i + 1];
        if (data[i + 1] > maxG) maxG = data[i + 1];
        if (data[i + 2] < minB) minB = data[i + 2];
        if (data[i + 2] > maxB) maxB = data[i + 2];
      }

      // Stretch contrast and optionally brighten for each channel
      for (let i = 0; i < data.length; i += 4) {
        // Stretch R
        let stretchedR = ((data[i] - minR) / (maxR - minR)) * 255;
        // Stretch G
        let stretchedG = ((data[i + 1] - minG) / (maxG - minG)) * 255;
        // Stretch B
        let stretchedB = ((data[i + 2] - minB) / (maxB - minB)) * 255;

        if (brighten) {
          stretchedR = Math.min(stretchedR * 1.2, 255);
          stretchedG = Math.min(stretchedG * 1.2, 255);
          stretchedB = Math.min(stretchedB * 1.2, 255);
        }

        data[i] = stretchedR;
        data[i + 1] = stretchedG;
        data[i + 2] = stretchedB;
      }

      // Create mask for text pixels using luminance (for mask only)
      const width = imgData.width;
      const height = imgData.height;
      const mask = new Uint8Array(width * height);

      // Use luminance for text detection: 0.299 R + 0.587 G + 0.114 B
      // Also check local contrast (3x3 neighborhood) on luminance

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = (y * width + x) * 4;
          const R = data[idx];
          const G = data[idx + 1];
          const B = data[idx + 2];

          const luminance = 0.299 * R + 0.587 * G + 0.114 * B;

          // Local min/max luminance for contrast
          let localMin = 255, localMax = 0;
          for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
            for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
              const nidx = (ny * width + nx) * 4;
              const nR = data[nidx];
              const nG = data[nidx + 1];
              const nB = data[nidx + 2];
              const nLum = 0.299 * nR + 0.587 * nG + 0.114 * nB;
              if (nLum < localMin) localMin = nLum;
              if (nLum > localMax) localMax = nLum;
            }
          }

          const localContrast = localMax - localMin;

          // Thresholds for text pixels
          mask[y * width + x] = (luminance < 40 && localContrast > 30) ? 1 : 0;
        }
      }

      // Darken text pixels by scaling down their RGB values (preserve color)
      for (let i = 0; i < data.length; i += 4) {
        const maskValue = mask[i / 4];
        if (maskValue) {
          data[i] = data[i] * 0.5;
          data[i + 1] = data[i + 1] * 0.5;
          data[i + 2] = data[i + 2] * 0.5;
        }
      }

      // Sharpen kernel
      const sharpenKernel = [
        -1, -1, -1,
        -1, 9, -1,
        -1, -1, -1
      ];

      // Apply selective sharpening twice on masked text pixels
      convolveSelective(imgData, sharpenKernel, 3, mask);
      convolveSelective(imgData, sharpenKernel, 3, mask);

      ctx1.putImageData(imgData, 0, 0);
    }


    // Selective convolution (unchanged)
    function convolveSelective(imageData, kernel, kernelSize, mask) {
      const side = kernelSize;
      const halfSide = Math.floor(side / 2);

      const src = imageData.data;
      const sw = imageData.width;
      const sh = imageData.height;

      const output = new Uint8ClampedArray(src.length);

      for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          const idx = y * sw + x;

          if (mask[idx]) {
            let r = 0, g = 0, b = 0;

            for (let ky = 0; ky < side; ky++) {
              for (let kx = 0; kx < side; kx++) {
                const posX = x + kx - halfSide;
                const posY = y + ky - halfSide;

                if (posX >= 0 && posX < sw && posY >= 0 && posY < sh) {
                  const offset = (posY * sw + posX) * 4;
                  const weight = kernel[ky * side + kx];

                  r += src[offset] * weight;
                  g += src[offset + 1] * weight;
                  b += src[offset + 2] * weight;
                }
              }
            }

            const dstOffset = idx * 4;
            output[dstOffset] = Math.min(Math.max(r, 0), 255);
            output[dstOffset + 1] = Math.min(Math.max(g, 0), 255);
            output[dstOffset + 2] = Math.min(Math.max(b, 0), 255);
            output[dstOffset + 3] = src[dstOffset + 3];
          } else {
            // Copy original pixel for non-text pixels
            const srcOffset = idx * 4;
            output[srcOffset] = src[srcOffset];
            output[srcOffset + 1] = src[srcOffset + 1];
            output[srcOffset + 2] = src[srcOffset + 2];
            output[srcOffset + 3] = src[srcOffset + 3];
          }
        }
      }

      // Copy output back to imageData
      for (let i = 0; i < src.length; i++) {
        src[i] = output[i];
      }
    }

    document.querySelectorAll("#canvastoimage").forEach(function (e) {
      e.addEventListener("click", function (e) {
        pointsDrawn = false;
        //draw();

        const canvas = document.querySelector("canvas");
        const imgData = canvas.toDataURL();
        const img = document.createElement("img");
        img.src = imgData;

        const tbody = document.querySelector("table tbody"); // Use tbody instead of table
        const tds = document.querySelectorAll("table td");

        let placed = false;

        for (let td of tds) {
          if (!td.querySelector("img")) {
            td.appendChild(img);
            placed = true;
            break; // Stop after placing the image
          }
        }

        // If image wasn't placed, add a new row to tbody
        if (!placed) {
          const newRow = document.createElement("tr");

          const td1 = document.createElement("td");
          td1.appendChild(img); // Place the image here

          const td2 = document.createElement("td");

          newRow.appendChild(td1);
          newRow.appendChild(td2);

          tbody.appendChild(newRow); // Append to tbody
        }


        const imgs = document.querySelectorAll('#array table td img');

        imgs.forEach(img => {
          const wrapper = img.parentNode; // Use <td> as the wrapper
          wrapper.style.position = 'relative'; // Ensure relative positioning

          // Only add the buttons if they don't already exist
          if (!wrapper.querySelector('.edit-btn') && !wrapper.querySelector('.select-btn')) {
            // Create edit button
            const editBtn = document.createElement('button');
            editBtn.textContent = '✎';
            editBtn.className = 'edit-btn';
            Object.assign(editBtn.style, {
              position: 'absolute',
              top: '2px',
              left: '2px',
              width: '22px',
              height: '22px',
              backgroundColor: 'rgba(0, 123, 255, 0.85)', // Blue
              border: 'none',
              borderRadius: '50%',
              color: 'white',
              fontWeight: 'bold',
              fontSize: '14px',
              cursor: 'pointer',
              display: 'none',
              padding: '0',
              lineHeight: '22px',
              textAlign: 'center',
              userSelect: 'none',
              zIndex: '10',
            });

            // Create select button
            const selBtn = document.createElement('button');
            selBtn.textContent = '✓';
            selBtn.className = 'select-btn';
            Object.assign(selBtn.style, {
              position: 'absolute',
              top: '2px',
              right: '2px',
              width: '22px',
              height: '22px',
              backgroundColor: 'rgba(0, 128, 0, 0.85)', // Green
              border: 'none',
              borderRadius: '50%',
              color: 'white',
              fontWeight: 'bold',
              fontSize: '16px',
              cursor: 'pointer',
              display: 'none',
              padding: '0',
              lineHeight: '22px',
              textAlign: 'center',
              userSelect: 'none',
              zIndex: '10',
            });

            wrapper.appendChild(editBtn);
            wrapper.appendChild(selBtn);

            // Show buttons on hover
            wrapper.addEventListener('mouseenter', () => {
              editBtn.style.display = 'block';
              selBtn.style.display = 'block';
            });
            wrapper.addEventListener('mouseleave', () => {
              editBtn.style.display = 'none';
              selBtn.style.display = 'none';
            });

            // Edit button click
            editBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              alert('Edit action for this image');
              // 🔹 Replace with your edit modal / crop / editor logic
            });

            // Select button click
            selBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              // Toggle "selected" state with outline
              if (img.classList.contains('selected')) {
                img.classList.remove('selected');
                img.style.outline = '';
              } else {
                img.classList.add('selected');
                img.style.outline = '3px solid limegreen';
              }
            });
          }

          // Make img draggable
          img.setAttribute('draggable', true);
          /*
            img.addEventListener('dragstart', (e) => {
              e.dataTransfer.setData('text/plain', e.target.src);
              e.dataTransfer.effectAllowed = 'move';
              e.target.classList.add('dragging');
            });
            */

          img.addEventListener('dragstart', async (e) => {
            const img = e.target;
            const url = img.src;

            try {
              const response = await fetch(url);
              const blob = await response.blob();

              // 🔁 Generate a unique filename:
              const ext = blob.type.split('/')[1] || 'png'; // e.g. "jpeg", "png"

              // Example 1: Use timestamp
              const filename = `image-${Date.now()}.${ext}`;

              // Example 2: Use image index (optional, if you're looping)
              // const index = [...document.querySelectorAll('img')].indexOf(img);
              // const filename = `photo-${index}.${ext}`;

              // Example 3: Use data attribute (e.g. <img data-filename="cat1.png">)
              // const filename = img.getAttribute('data-filename') || `image-${Date.now()}.${ext}`;

              // Add file info so dragging out downloads the image
              e.dataTransfer.setData('DownloadURL', `${blob.type}:${filename}:${url}`);

              e.dataTransfer.setData('text/plain', url); // Still used for internal swapping
              e.dataTransfer.setDragImage(img, 0, 0);    // Optional
              img.classList.add('dragging');
            } catch (error) {
              console.error('Failed to fetch image blob:', error);
            }
          });

          img.addEventListener('dragend', (e) => {
            e.target.classList.remove('dragging');
          });

          // Allow dropping on the image
          img.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          });

          img.addEventListener('drop', (e) => {
            e.preventDefault();
            const draggedSrc = e.dataTransfer.getData('text/plain');
            const target = e.target;
            const draggedImg = [...document.querySelectorAll('#array table td img')].find(i => i.src === draggedSrc);

            if (draggedImg && draggedImg !== target) {
              // Swap the src attributes of the dragged and target images
              const tempSrc = target.src;
              target.src = draggedImg.src;
              draggedImg.src = tempSrc;
            }
          });
        });
      })
    })

    document.getElementById('generatePdf').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;

  try {
    if (typeof images === 'undefined' || !Array.isArray(images) || images.length === 0) {
      throw new Error('No images found in images array.');
    }

    const fileList = images
      .map((imageObj) => imageObj?.img)
      .filter((imgElement) => Boolean(imgElement));

    if (fileList.length === 0) {
      throw new Error('No valid image elements found in images array.');
    }

    const pdfDoc = await PDFLib.PDFDocument.create();

    const toPngDataUrl = (imgElement) => {
      const canvas = document.createElement('canvas');
      canvas.width = imgElement.naturalWidth || imgElement.width;
      canvas.height = imgElement.naturalHeight || imgElement.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(imgElement, 0, 0);
      return canvas.toDataURL('image/png');
    };

    const embedImgElement = async (imgElement) => {
      const src = imgElement.currentSrc || imgElement.src;
      if (!src) throw new Error('Image element has no src.');

      let dataUrl = src;
      let mimeType = '';

      if (src.startsWith('data:image/')) {
        mimeType = src.slice(5, src.indexOf(';'));
      } else {
        const response = await fetch(src, { mode: 'cors' });
        if (!response.ok) {
          throw new Error(`Failed to fetch image (${response.status})`);
        }
        const blob = await response.blob();
        mimeType = blob.type;
        dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('Failed to read image blob.'));
          reader.readAsDataURL(blob);
        });
      }

      if (mimeType === 'image/png') {
        return pdfDoc.embedPng(dataUrl);
      }
      if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
        return pdfDoc.embedJpg(dataUrl);
      }

      const fallbackPng = toPngDataUrl(imgElement);
      return pdfDoc.embedPng(fallbackPng);
    };

    let embeddedCount = 0;
    for (const imgElement of fileList) {
      try {
        const image = await embedImgElement(imgElement);
        const { width, height } = image.scale(1);
        const page = pdfDoc.addPage([width, height]);
        page.drawImage(image, { x: 0, y: 0, width, height });
        embeddedCount += 1;
      } catch (err) {
        console.error('Failed to embed image:', imgElement.src, err);
      }
    }

    if (embeddedCount === 0) {
      throw new Error('All images failed to embed.');
    }

    const pdfBytes = await pdfDoc.save();
    const rawName = document.querySelector('#output')?.innerText.trim() || '';
    const sanitizedName = rawName.replace(/[<>:"/\\|?*\x00-\x1F]/g, '').trim();

    const createFileName = () => {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      return `PDF ${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()} `
        + `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}.pdf`;
    };

    const fileName = sanitizedName
      ? (sanitizedName.toLowerCase().endsWith('.pdf') ? sanitizedName : `${sanitizedName}.pdf`)
      : createFileName();

    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();

    // Optional: open in new tab using the same blobUrl
    // window.open(blobUrl, '_blank', 'noopener');

    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  } catch (err) {
    console.error('PDF generation failed:', err);
    alert(err.message || 'Could not generate PDF.');
  } finally {
    button.disabled = false;
  }
});

    const select = document.getElementById('imageSelector');

    document.body.addEventListener('keydown', function (event) {
      let selectedIndex = select.selectedIndex;

      if (event.key === 'PageDown') {
        event.preventDefault();
        if (selectedIndex < select.options.length - 1) {
          select.selectedIndex = selectedIndex + 1;
          // Dispatch change event
          select.dispatchEvent(new Event('change'));
        }
      } else if (event.key === 'PageUp') {
        event.preventDefault();
        if (selectedIndex > 0) {
          select.selectedIndex = selectedIndex - 1;
          // Dispatch change event
          select.dispatchEvent(new Event('change'));
        }
      }
    });

    // Optional: listen for changes on the select
    select.addEventListener('change', () => {
      console.log('Selected image:', select.value);
    });


    document.querySelector('#invertcolor').addEventListener("click", function () {
      invertcolor();
    });

    document.querySelector('#InvertContrastStreching').addEventListener("click", function () {
      invertcolor();
      applyContrastStretching();
      invertcolor();
    })

    function invertcolor() {
      const ctx = document.querySelector("canvas").getContext('2d', { willReadFrequently: true });
      // Get the image data from the canvas
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      // Loop through every pixel and invert the colors
      for (let i = 0; i < data.length; i += 4) {
        // Invert Red, Green, Blue channels
        data[i] = 255 - data[i];     // Red
        data[i + 1] = 255 - data[i + 1]; // Green
        data[i + 2] = 255 - data[i + 2]; // Blue
        // Alpha (data[i + 3]) remains the same
      }

      // Put the modified image data back to the canvas
      ctx.putImageData(imageData, 0, 0);
    }

    // Apply Gamma Correction
    function applyGammaCorrection() {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");

      const gamma = 0.8;
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.pow(data[i] / 255, gamma) * 255;         // R
        data[i + 1] = Math.pow(data[i + 1] / 255, gamma) * 255; // G
        data[i + 2] = Math.pow(data[i + 2] / 255, gamma) * 255; // B
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function applyRetinexToShadows(shadowThreshold = 80, alpha = 0.8) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const width = canvas.width;
      const height = canvas.height;
      const imageData = ctx.getImageData(0, 0, width, height);
      const data = imageData.data;

      const sigma = 15;

      // Calculate intensity (luminance) + offset
      const intensity = new Float32Array(width * height);
      for (let i = 0; i < data.length; i += 4) {
        const idx = i / 4;
        intensity[idx] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] + 1;
      }

      // Blur intensity
      const blurredIntensity = separableBoxBlur(intensity, width, height, sigma);

      // Compute Retinex intensity (log difference)
      const retinexIntensity = new Float32Array(width * height);
      let minVal = Infinity, maxVal = -Infinity;
      for (let i = 0; i < intensity.length; i++) {
        retinexIntensity[i] = Math.log(intensity[i]) - Math.log(blurredIntensity[i] + 1e-5);
        if (retinexIntensity[i] < minVal) minVal = retinexIntensity[i];
        if (retinexIntensity[i] > maxVal) maxVal = retinexIntensity[i];
      }
      const scale = 255 / (maxVal - minVal);

      for (let i = 0; i < data.length; i += 4) {
        const idx = i / 4;
        const pixelIntensity = (intensity[idx] - 1); // remove offset
        if (pixelIntensity < shadowThreshold) {
          // This is a shadow pixel — apply Retinex enhancement here

          const normRetinex = (retinexIntensity[idx] - minVal) * scale;
          const origIntensity = intensity[idx];

          const factor = normRetinex / origIntensity;

          // Scale RGB by factor but blend with original color to keep naturalness
          data[i] = clamp(alpha * data[i] * factor + (1 - alpha) * data[i]);
          data[i + 1] = clamp(alpha * data[i + 1] * factor + (1 - alpha) * data[i + 1]);
          data[i + 2] = clamp(alpha * data[i + 2] * factor + (1 - alpha) * data[i + 2]);
        }
        // else: leave pixel unchanged
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function smoothStep(edge0, edge1, x) {
      const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
      return t * t * (3 - 2 * t);
    }



    // Clamp value between 0 and 255
    function clamp(val) {
      return val < 0 ? 0 : val > 255 ? 255 : val;
    }

    // Separable Box Blur (fast approx Gaussian blur)
    // Blur radius ~ sigma; number of passes = 3 for better approx
    function separableBoxBlur(src, width, height, sigma) {
      // Number of box blur passes - 3 is a good approx of Gaussian
      const passes = 3;

      // Calculate box sizes for approx Gaussian based on sigma
      // Formula from: https://www.peterkovesi.com/papers/FastGaussianSmoothing.pdf
      const boxSizes = calculateBoxesForGaussian(sigma, passes);

      let temp = new Float32Array(src.length);
      let out = new Float32Array(src.length);

      src.forEach((v, i) => temp[i] = v);

      for (let i = 0; i < passes; i++) {
        boxBlurHorizontal(temp, out, width, height, Math.floor((boxSizes[i] - 1) / 2));
        boxBlurVertical(out, temp, width, height, Math.floor((boxSizes[i] - 1) / 2));
      }

      return temp; // after odd passes, result is in temp
    }

    // Calculate sizes of boxes to approximate Gaussian blur with given sigma and passes
    function calculateBoxesForGaussian(sigma, n) {
      // Ideal filter width
      const wIdeal = Math.sqrt((12 * sigma * sigma / n) + 1);
      let wl = Math.floor(wIdeal);
      if (wl % 2 === 0) wl--;
      const wu = wl + 2;

      const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
      const m = Math.round(mIdeal);

      const sizes = [];
      for (let i = 0; i < n; i++) {
        sizes.push(i < m ? wl : wu);
      }
      return sizes;
    }

    // Box blur horizontal pass
    function boxBlurHorizontal(src, dst, width, height, radius) {
      const iarr = 1 / (radius + radius + 1);
      for (let y = 0; y < height; y++) {
        let ti = y * width, li = ti, ri = ti + radius;
        let val = 0;

        for (let i = 0; i < radius; i++) val += src[ti + i];
        for (let i = 0; i <= radius; i++) val += src[ri++];

        for (let x = 0; x < width; x++) {
          dst[ti++] = val * iarr;
          val -= src[li++];
          if (ri < (y + 1) * width) val += src[ri++];
        }
      }
    }

    // Box blur vertical pass
    function boxBlurVertical(src, dst, width, height, radius) {
      const iarr = 1 / (radius + radius + 1);
      for (let x = 0; x < width; x++) {
        let ti = x, li = ti, ri = ti + radius * width;
        let val = 0;

        for (let i = 0; i < radius; i++) val += src[ti + i * width];
        for (let i = 0; i <= radius; i++) val += src[ri];
        ri += width;

        for (let y = 0; y < height; y++) {
          dst[ti] = val * iarr;
          ti += width;
          val -= src[li];
          li += width;
          if (ri < width * height) val += src[ri];
          ri += width;
        }
      }
    }


    // Box blur for luminance
    function boxBlurLuminance(src, width, height, radius) {
      const dst = new Float32Array(width * height);
      const size = radius * 2 + 1;

      // Horizontal pass
      const temp = new Float32Array(width * height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let sum = 0;
          let count = 0;
          for (let dx = -radius; dx <= radius; dx++) {
            const nx = x + dx;
            if (nx >= 0 && nx < width) {
              sum += src[y * width + nx];
              count++;
            }
          }
          temp[y * width + x] = sum / count;
        }
      }

      // Vertical pass
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let sum = 0;
          let count = 0;
          for (let dy = -radius; dy <= radius; dy++) {
            const ny = y + dy;
            if (ny >= 0 && ny < height) {
              sum += temp[ny * width + x];
              count++;
            }
          }
          dst[y * width + x] = sum / count;
        }
      }

      return dst;
    }

    // RGB → HSV
    function rgbToHsv(r, g, b) {
      let max = Math.max(r, g, b), min = Math.min(r, g, b);
      let h, s, v = max;

      let d = max - min;
      s = max === 0 ? 0 : d / max;

      if (max === min) {
        h = 0;
      } else {
        switch (max) {
          case r: h = (g - b) / d + (g < b ? 6 : 0); break;
          case g: h = (b - r) / d + 2; break;
          case b: h = (r - g) / d + 4; break;
        }
        h /= 6;
      }

      return { h, s, v };
    }

    // HSV → RGB
    function hsvToRgb(h, s, v) {
      let r, g, b;

      let i = Math.floor(h * 6);
      let f = h * 6 - i;
      let p = v * (1 - s);
      let q = v * (1 - f * s);
      let t = v * (1 - (1 - f) * s);

      switch (i % 6) {
        case 0: r = v; g = t; b = p; break;
        case 1: r = q; g = v; b = p; break;
        case 2: r = p; g = v; b = t; break;
        case 3: r = p; g = q; b = v; break;
        case 4: r = t; g = p; b = v; break;
        case 5: r = v; g = p; b = q; break;
      }

      return { r, g, b };
    }



    // Apply Brightness Adjustment
    function applyBrightnessAdjustment() {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");

      const brightness = 30;
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.min(Math.max(data[i] + brightness, 0), 255);
        data[i + 1] = Math.min(Math.max(data[i + 1] + brightness, 0), 255);
        data[i + 2] = Math.min(Math.max(data[i + 2] + brightness, 0), 255);
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function globalContrastStretching(canvas = document.querySelector("canvas")) {
      if (!canvas) {
        console.error("Canvas element not found.");
        return;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        console.error("2D context not available.");
        return;
      }

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      // Find the minimum and maximum pixel intensity (consider RGB channels only)
      let minIntensity = 255;
      let maxIntensity = 0;

      for (let i = 0; i < data.length; i += 4) {
        // Consider R, G, B channels
        minIntensity = Math.min(minIntensity, data[i], data[i + 1], data[i + 2]);
        maxIntensity = Math.max(maxIntensity, data[i], data[i + 1], data[i + 2]);
      }

      // Prevent division by zero in case min and max are equal
      const intensityRange = maxIntensity - minIntensity;
      if (intensityRange === 0) {
        console.warn("Image has uniform color; contrast stretching is not applicable.");
        return;
      }

      const scale = 255 / intensityRange;

      // Stretch contrast for each RGB pixel
      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.min(255, Math.max(0, Math.round((data[i] - minIntensity) * scale)));
        data[i + 1] = Math.min(255, Math.max(0, Math.round((data[i + 1] - minIntensity) * scale)));
        data[i + 2] = Math.min(255, Math.max(0, Math.round((data[i + 2] - minIntensity) * scale)));
        // Alpha channel remains unchanged (data[i + 3])
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function toneMapReinhardWithExposure(canvas = document.querySelector("canvas"), exposure = 2.0) {
      if (!canvas) {
        console.error("Canvas element not found.");
        return;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        console.error("2D context not available.");
        return;
      }

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      for (let i = 0; i < data.length; i += 4) {
        let r = data[i] / 255;
        let g = data[i + 1] / 255;
        let b = data[i + 2] / 255;

        // Scale RGB by exposure
        r *= exposure;
        g *= exposure;
        b *= exposure;

        // Compute luminance
        const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;

        // Reinhard tone mapping
        const toneMappedL = luminance / (1.0 + luminance);
        const scale = luminance > 0 ? toneMappedL / luminance : 0;

        // Apply tone mapping
        r = r * scale;
        g = g * scale;
        b = b * scale;

        data[i] = Math.min(255, Math.max(0, Math.round(r * 255)));
        data[i + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
        data[i + 2] = Math.min(255, Math.max(0, Math.round(b * 255)));
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function applyMagicFilter(threshold = 180) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      const histogram = new Array(256).fill(0);
      const luminances = [];

      // Step 1: Calculate luminance and collect foreground pixels
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        luminances.push(lum);

        if (lum < threshold) {
          histogram[Math.floor(lum)]++;
        }
      }

      // Step 2: Compute CDF (Cumulative Distribution Function)
      const cdf = new Array(256).fill(0);
      cdf[0] = histogram[0];
      for (let i = 1; i < 256; i++) {
        cdf[i] = cdf[i - 1] + histogram[i];
      }

      const cdfMin = cdf.find(v => v > 0);
      const totalPixels = cdf[255];
      const lookup = cdf.map(v =>
        totalPixels > cdfMin ? Math.round(((v - cdfMin) / (totalPixels - cdfMin)) * 255) : 0
      );

      // Step 3: Apply filter
      for (let i = 0; i < data.length; i += 4) {
        const lum = luminances[i / 4];

        if (lum < threshold) {
          // Foreground: apply histogram equalization
          data[i] = lookup[data[i]];
          data[i + 1] = lookup[data[i + 1]];
          data[i + 2] = lookup[data[i + 2]];
        } else {
          // Background: make it white
          data[i] = 255;
          data[i + 1] = 255;
          data[i + 2] = 255;
        }
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function applyBiHistogramEqualizationWithEdgePreservation() {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const width = canvas.width;
      const height = canvas.height;

      // Get original image data
      const originalImageData = ctx.getImageData(0, 0, width, height);
      const originalData = originalImageData.data;

      // Clone original to work on equalized image
      const equalizedImageData = ctx.getImageData(0, 0, width, height);
      const data = equalizedImageData.data;

      // ===== Step 1: Bi-Histogram Equalization on equalizedImageData =====
      // (Same as before, HSL based)
      // Build histogram and lightness array
      const histogram = new Array(256).fill(0);
      const lightnessValues = [];

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i] / 255;
        const g = data[i + 1] / 255;
        const b = data[i + 2] / 255;

        const [h, s, l] = rgbToHsl(r, g, b);
        const lum = Math.round(l * 255);

        lightnessValues.push({ h, s, l, index: i });
        histogram[lum]++;
      }

      let sum = 0, total = lightnessValues.length;
      for (let i = 0; i < 256; i++) sum += i * histogram[i];
      const mean = Math.floor(sum / total);

      const cdfLower = new Array(256).fill(0);
      const cdfUpper = new Array(256).fill(0);
      let cdfL = 0, cdfU = 0;

      for (let i = 0; i <= mean; i++) {
        cdfL += histogram[i];
        cdfLower[i] = cdfL;
      }
      for (let i = mean + 1; i < 256; i++) {
        cdfU += histogram[i];
        cdfUpper[i] = cdfU;
      }

      const totalL = cdfLower[mean];
      const totalU = cdfUpper[255];
      const baseUpper = cdfUpper[mean];

      const map = new Array(256);
      for (let i = 0; i <= mean; i++) {
        map[i] = (cdfLower[i] / totalL) * mean;
      }
      for (let i = mean + 1; i < 256; i++) {
        map[i] = ((cdfUpper[i] - baseUpper) / (totalU - baseUpper)) * (255 - mean - 1) + mean + 1;
      }

      for (const { h, s, l, index } of lightnessValues) {
        const oldLum = Math.round(l * 255);
        const newLum = map[oldLum] / 255;
        const [r, g, b] = hslToRgb(h, s, newLum);

        data[index] = Math.round(r * 255);
        data[index + 1] = Math.round(g * 255);
        data[index + 2] = Math.round(b * 255);
      }

      // ===== Step 2: Edge-preserving sharpening =====
      // Blur original image (small kernel)
      const blurredOriginal = boxBlur(originalImageData, width, height);

      // Extract edges by subtracting blurred original from original
      const edges = new Uint8ClampedArray(originalData.length);
      for (let i = 0; i < originalData.length; i += 4) {
        edges[i] = clamp(originalData[i] - blurredOriginal.data[i]);
        edges[i + 1] = clamp(originalData[i + 1] - blurredOriginal.data[i + 1]);
        edges[i + 2] = clamp(originalData[i + 2] - blurredOriginal.data[i + 2]);
        edges[i + 3] = 255;
      }

      // Add edges back to equalized image with an amount factor
      const amount = 1.0; // tweak between 0 (no sharpening) to ~2 (strong)
      for (let i = 0; i < data.length; i += 4) {
        data[i] = clamp(data[i] + amount * edges[i]);
        data[i + 1] = clamp(data[i + 1] + amount * edges[i + 1]);
        data[i + 2] = clamp(data[i + 2] + amount * edges[i + 2]);
        // alpha unchanged
      }

      ctx.putImageData(equalizedImageData, 0, 0);
    }

    // Helpers (same as before) ...
    function boxBlur(imageData, width, height) {
      const data = imageData.data;
      const result = new Uint8ClampedArray(data.length);
      const kernelSize = 3;
      const half = Math.floor(kernelSize / 2);

      const getIndex = (x, y) => 4 * (y * width + x);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          let r = 0, g = 0, b = 0, count = 0;

          for (let ky = -half; ky <= half; ky++) {
            for (let kx = -half; kx <= half; kx++) {
              const nx = x + kx;
              const ny = y + ky;
              if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
                const idx = getIndex(nx, ny);
                r += data[idx];
                g += data[idx + 1];
                b += data[idx + 2];
                count++;
              }
            }
          }

          const idx = getIndex(x, y);
          result[idx] = r / count;
          result[idx + 1] = g / count;
          result[idx + 2] = b / count;
          result[idx + 3] = data[idx + 3]; // alpha
        }
      }

      return new ImageData(result, width, height);
    }

    function clamp(value) {
      return Math.min(255, Math.max(0, value));
    }

    function rgbToHsl(r, g, b) {
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      let h = 0, s = 0;
      const l = (max + min) / 2;

      if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
          case r: h = (g - b) / d + (g < b ? 6 : 0); break;
          case g: h = (b - r) / d + 2; break;
          case b: h = (r - g) / d + 4; break;
        }
        h /= 6;
      }

      return [h, s, l];
    }

    function hslToRgb(h, s, l) {
      if (s === 0) return [l, l, l];

      const hue2rgb = (p, q, t) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };

      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;

      const r = hue2rgb(p, q, h + 1 / 3);
      const g = hue2rgb(p, q, h);
      const b = hue2rgb(p, q, h - 1 / 3);

      return [r, g, b];
    }



    function applyGaussianBlur(kernelSize = 5, sigma = 1.0) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const width = canvas.width, height = canvas.height;
      const data = imageData.data;
      const output = new Uint8ClampedArray(data);

      // Generate Gaussian kernel
      function gaussian(x, y) {
        return (1 / (2 * Math.PI * sigma * sigma)) *
          Math.exp(-(x * x + y * y) / (2 * sigma * sigma));
      }

      const half = Math.floor(kernelSize / 2);
      const kernel = [];
      let sum = 0;

      for (let y = -half; y <= half; y++) {
        for (let x = -half; x <= half; x++) {
          const g = gaussian(x, y);
          kernel.push(g);
          sum += g;
        }
      }

      // Normalize the kernel
      for (let i = 0; i < kernel.length; i++) {
        kernel[i] /= sum;
      }

      function getIndex(x, y) {
        return (y * width + x) * 4;
      }

      for (let y = half; y < height - half; y++) {
        for (let x = half; x < width - half; x++) {
          let r = 0, g = 0, b = 0;
          let k = 0;
          for (let ky = -half; ky <= half; ky++) {
            for (let kx = -half; kx <= half; kx++) {
              const i = getIndex(x + kx, y + ky);
              r += data[i] * kernel[k];
              g += data[i + 1] * kernel[k];
              b += data[i + 2] * kernel[k];
              k++;
            }
          }

          const idx = getIndex(x, y);
          output[idx] = r;
          output[idx + 1] = g;
          output[idx + 2] = b;
        }
      }

      imageData.data.set(output);
      ctx.putImageData(imageData, 0, 0);
    }

    function applyGuidedFilter(radius = 8, epsilon = 0.02) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const width = canvas.width, height = canvas.height;
      const data = imageData.data;
      const output = new Uint8ClampedArray(data.length);

      const N = (2 * radius + 1) ** 2;

      // Box filter with integral image for fast local sum calculation
      function boxFilter(img, width, height, r) {
        const result = new Float32Array(width * height);
        const integral = new Float32Array((width + 1) * (height + 1));

        // Compute integral image
        for (let y = 0; y < height; y++) {
          let sum = 0;
          for (let x = 0; x < width; x++) {
            sum += img[y * width + x];
            integral[(y + 1) * (width + 1) + (x + 1)] = integral[y * (width + 1) + (x + 1)] + sum;
          }
        }

        // Compute box filter by integral image sums
        for (let y = 0; y < height; y++) {
          const y1 = Math.max(0, y - r);
          const y2 = Math.min(height - 1, y + r);
          for (let x = 0; x < width; x++) {
            const x1 = Math.max(0, x - r);
            const x2 = Math.min(width - 1, x + r);

            const A = integral[y1 * (width + 1) + x1];
            const B = integral[y1 * (width + 1) + (x2 + 1)];
            const C = integral[(y2 + 1) * (width + 1) + x1];
            const D = integral[(y2 + 1) * (width + 1) + (x2 + 1)];

            result[y * width + x] = D - B - C + A;
          }
        }
        return result;
      }

      // Split channels R, G, B into separate float arrays normalized [0..1]
      const I_r = new Float32Array(width * height);
      const I_g = new Float32Array(width * height);
      const I_b = new Float32Array(width * height);

      for (let i = 0; i < width * height; i++) {
        const idx = i * 4;
        I_r[i] = data[idx] / 255;
        I_g[i] = data[idx + 1] / 255;
        I_b[i] = data[idx + 2] / 255;
      }

      // Guided filter helper for one channel
      function guidedFilterChannel(I) {
        // mean_I
        const mean_I = boxFilter(I, width, height, radius).map(v => v / N);
        // corr_I = mean of I*I
        const II = I.map(v => v * v);
        const corr_I = boxFilter(II, width, height, radius).map(v => v / N);

        // variance of I in window
        const var_I = new Float32Array(width * height);
        for (let i = 0; i < var_I.length; i++) {
          var_I[i] = corr_I[i] - mean_I[i] * mean_I[i];
        }

        // Since we're filtering the input image itself (p = I), covariance cov_Ip = var_I
        // a = cov_Ip / (var_I + epsilon) = var_I / (var_I + epsilon)
        const a = new Float32Array(width * height);
        for (let i = 0; i < a.length; i++) {
          a[i] = var_I[i] / (var_I[i] + epsilon);
        }

        // b = mean_p - a * mean_I; p = I, so mean_p = mean_I
        const b = new Float32Array(width * height);
        for (let i = 0; i < b.length; i++) {
          b[i] = mean_I[i] - a[i] * mean_I[i];
        }

        // mean_a and mean_b
        const mean_a = boxFilter(a, width, height, radius).map(v => v / N);
        const mean_b = boxFilter(b, width, height, radius).map(v => v / N);

        // q = mean_a * I + mean_b
        const q = new Float32Array(width * height);
        for (let i = 0; i < q.length; i++) {
          q[i] = mean_a[i] * I[i] + mean_b[i];
        }

        return q;
      }

      // Apply guided filter to each color channel
      const out_r = guidedFilterChannel(I_r);
      const out_g = guidedFilterChannel(I_g);
      const out_b = guidedFilterChannel(I_b);

      // Write back to output Uint8ClampedArray
      for (let i = 0; i < width * height; i++) {
        const idx = i * 4;
        output[idx] = Math.min(255, Math.max(0, Math.round(out_r[i] * 255)));
        output[idx + 1] = Math.min(255, Math.max(0, Math.round(out_g[i] * 255)));
        output[idx + 2] = Math.min(255, Math.max(0, Math.round(out_b[i] * 255)));
        output[idx + 3] = data[idx + 3]; // preserve alpha channel
      }

      // Update canvas with filtered image
      imageData.data.set(output);
      ctx.putImageData(imageData, 0, 0);
    }



    function downscaleImage(canvas, maxWidth, maxHeight) {
      const originalWidth = canvas.width;
      const originalHeight = canvas.height;

      // Don't upscale
      if (originalWidth <= maxWidth && originalHeight <= maxHeight) return;

      let scale = Math.min(maxWidth / originalWidth, maxHeight / originalHeight);

      // Use an offscreen canvas to preserve the original
      let offCanvas = document.createElement("canvas");
      let offCtx = offCanvas.getContext("2d");

      offCanvas.width = originalWidth;
      offCanvas.height = originalHeight;
      offCtx.drawImage(canvas, 0, 0);

      let currentWidth = originalWidth;
      let currentHeight = originalHeight;

      // Progressive downscale
      while (currentWidth * scale > maxWidth * 1.5 || currentHeight * scale > maxHeight * 1.5) {
        currentWidth = Math.floor(currentWidth * 0.5);
        currentHeight = Math.floor(currentHeight * 0.5);

        const tempCanvas = document.createElement("canvas");
        tempCanvas.width = currentWidth;
        tempCanvas.height = currentHeight;
        const tempCtx = tempCanvas.getContext("2d");

        tempCtx.drawImage(offCanvas, 0, 0, offCanvas.width, offCanvas.height, 0, 0, currentWidth, currentHeight);

        offCanvas = tempCanvas;
        offCtx = tempCtx;
      }

      // Final downscale to target size
      const finalWidth = Math.floor(originalWidth * scale);
      const finalHeight = Math.floor(originalHeight * scale);

      canvas.width = finalWidth;
      canvas.height = finalHeight;

      const finalCtx = canvas.getContext("2d");
      finalCtx.drawImage(offCanvas, 0, 0, offCanvas.width, offCanvas.height, 0, 0, finalWidth, finalHeight);

      // Replace image with warped version
      const newImg = new Image();
      newImg.src = canvas.toDataURL();
      newImg.onload = () => {
        images[currentImageIndex] = new ImageObject(newImg);
        loadCurrentImage();
      };
    }

    async function downscaleAllImages(maxWidth, maxHeight) {
    for (let i = 0; i < images.length; i++) {
        const currentItem = images[i];
        const img = currentItem.img || currentItem; // supports ImageObject or Image

        // 1. Calculate target dimensions while preserving aspect ratio
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        if (width > maxWidth || height > maxHeight) {
            const ratio = Math.min(maxWidth / width, maxHeight / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
        }

        // 2. Create canvas with the target downscaled size
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        // 3. Convert to new Image object asynchronously
        await new Promise((resolve) => {
            const newImg = new Image();

            newImg.onload = () => {
                if (currentItem instanceof ImageObject) {
                    images[i] = new ImageObject(newImg);
                } else {
                    images[i] = newImg;
                }
                resolve();
            };

            newImg.src = canvas.toDataURL("image/png");
        });
    }

    loadCurrentImage();
}

    function upscaleAndSharpen(canvas, maxWidth, maxHeight, sharpenStrength = 0.3) {
    const originalWidth = canvas.width;
    const originalHeight = canvas.height;

    // Calculate scale to maintain aspect ratio
    const scale = Math.min(maxWidth / originalWidth, maxHeight / originalHeight);

    // Calculate new dimensions
    const targetWidth = Math.floor(originalWidth * scale);
    const targetHeight = Math.floor(originalHeight * scale);

    // Create offscreen canvas to perform upscale
    const upscaleCanvas = document.createElement("canvas");
    upscaleCanvas.width = targetWidth;
    upscaleCanvas.height = targetHeight;
    const upscaleCtx = upscaleCanvas.getContext("2d");

    // Enable high-quality image smoothing
    upscaleCtx.imageSmoothingEnabled = true;
    upscaleCtx.imageSmoothingQuality = "high";

    // Draw the original image scaled to target size
    upscaleCtx.drawImage(canvas, 0, 0, targetWidth, targetHeight);

    // Skip sharpening if we are downscaling (prevents heavy text noise/aliasing)
    if (scale <= 1.0) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        canvas.getContext("2d").drawImage(upscaleCanvas, 0, 0);
        return;
    }

    // Get image data for selective sharpening
    const imageData = upscaleCtx.getImageData(0, 0, targetWidth, targetHeight);
    const data = imageData.data;
    const copy = new Uint8ClampedArray(data);

    const width = targetWidth;
    const height = targetHeight;
    const kernelSize = 3;
    const half = Math.floor(kernelSize / 2);

    // Milder kernel to prevent harsh text halos
    const kernel = [
        0, -1,  0,
       -1,  4.2, -1,
        0, -1,  0
    ];

    // Apply sharpening filter with blending strength
    for (let y = half; y < height - half; y++) {
        for (let x = half; x < width - half; x++) {
            for (let c = 0; c < 3; c++) { // R, G, B channels
                let i = (y * width + x) * 4 + c;
                let sum = 0;

                for (let ky = -half; ky <= half; ky++) {
                    for (let kx = -half; kx <= half; kx++) {
                        const ii = ((y + ky) * width + (x + kx)) * 4 + c;
                        const weight = kernel[(ky + half) * kernelSize + (kx + half)];
                        sum += copy[ii] * weight;
                    }
                }

                // Blend original pixel with sharpened result using sharpenStrength (0.0 to 1.0)
                const sharpened = Math.min(255, Math.max(0, sum));
                data[i] = Math.min(255, Math.max(0, copy[i] * (1 - sharpenStrength) + sharpened * sharpenStrength));
            }
        }
    }

    // Update canvas with processed image data
    upscaleCtx.putImageData(imageData, 0, 0);

    // Resize original canvas and draw the processed image back
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(upscaleCanvas, 0, 0);
}


    function enhanceCanvasImageColorAndSharpen() {
      const canvas = document.querySelector("canvas");
      if (!canvas) {
        console.warn("No canvas found in the document.");
        return;
      }

      const ctx = canvas.getContext("2d");
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      // 1. Contrast Stretching per channel (R, G, B)
      for (let channel = 0; channel < 3; channel++) {
        let min = 255, max = 0;
        for (let i = channel; i < data.length; i += 4) {
          const val = data[i];
          if (val < min) min = val;
          if (val > max) max = val;
        }

        const scale = 255 / (max - min);
        for (let i = channel; i < data.length; i += 4) {
          data[i] = Math.min(255, Math.max(0, (data[i] - min) * scale));
        }
      }

      // 2. Sharpen using convolution kernel
      const kernel = [
        0, -1, 0,
        -1, 5, -1,
        0, -1, 0
      ];

      const width = canvas.width;
      const height = canvas.height;
      const output = new Uint8ClampedArray(data.length);

      const getIndex = (x, y) => (y * width + x) * 4;

      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          for (let c = 0; c < 3; c++) { // R, G, B
            let sum = 0;
            let k = 0;

            for (let ky = -1; ky <= 1; ky++) {
              for (let kx = -1; kx <= 1; kx++) {
                const px = x + kx;
                const py = y + ky;
                const idx = getIndex(px, py);
                sum += data[idx + c] * kernel[k];
                k++;
              }
            }

            const i = getIndex(x, y);
            output[i + c] = Math.min(255, Math.max(0, sum));
          }

          // Copy alpha channel
          const i = getIndex(x, y);
          output[i + 3] = data[i + 3];
        }
      }

      // 3. Put enhanced data back to canvas
      for (let i = 0; i < data.length; i++) {
        data[i] = output[i];
      }

      ctx.putImageData(imageData, 0, 0);
    }

    let selectedPagesToRemove = {}; // Map of file name to array of page indices to skip

    document.getElementById('mergePdfBtn').addEventListener('click', async () => {
      const pdfDoc = await PDFLib.PDFDocument.create();

      const processPdfFile = async (file) => {
        const pdfBytes = await file.arrayBuffer();
        const existingPdfDoc = await PDFLib.PDFDocument.load(pdfBytes);

        const totalPages = existingPdfDoc.getPageCount();
        const fileName = file.name;
        const pagesToSkip = selectedPagesToRemove[fileName] || [];

        const pageIndices = [...Array(totalPages).keys()].filter(index => !pagesToSkip.includes(index));

        const copiedPages = await pdfDoc.copyPages(existingPdfDoc, pageIndices);
        copiedPages.forEach(page => pdfDoc.addPage(page));
      };


      // Process all the selected files in the order they appear
      for (const fileObj of fileListPdf) {
        const file = fileObj.file;
        if (file.type === 'application/pdf') {
          await processPdfFile(file);
        }
      }

      // Serialize the PDF to bytes
      const pdfBytes = await pdfDoc.save();

      // Get the input value
      let pdfName = document.querySelector("#output").value.trim() || '';

      if (!pdfName) {
        // If the input is empty, use the current date and time as filename
        const now = new Date();
        const formattedDate = now.toISOString().replace(/[:.]/g, '-'); // Remove characters not safe for filenames
        pdfName = `PDF_${formattedDate}`;
      } else {
        // Ensure the file name ends with ".pdf"
        const fileName = pdfName.endsWith('.pdf') ? pdfName : `${pdfName}.pdf`;
      }

      // Create and download the PDF
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);

      // 1. Open in a new tab
      window.open(blobUrl, '_blank');

      // 2. Trigger a download (optional)
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = fileName;
      link.click();

      // 3. Clean up
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

    });

    document.getElementById('downloadFirstPages').addEventListener('click', async () => {
      const newPdfDoc = await PDFLib.PDFDocument.create();

      const fileList = fileListPdf.filter(f => f.file.type === 'application/pdf');

      if (fileList.length === 0) {
        alert('No PDFs found in the uploaded files.');
        return;
      }

      for (const { file } of fileList) {
        const bytes = await file.arrayBuffer();
        const originalPdf = await PDFLib.PDFDocument.load(bytes);
        const [firstPage] = await newPdfDoc.copyPages(originalPdf, [0]);
        newPdfDoc.addPage(firstPage);
      }

      const newPdfBytes = await newPdfDoc.save();

      const blob = new Blob([newPdfBytes], { type: 'application/pdf' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'first_pages_only.pdf';
      link.click();
    });
    
    document.getElementById('BookletPDF').addEventListener('click', async () => {
      const newPdfDoc = await PDFLib.PDFDocument.create();

      const fileList = fileListPdf.filter(f => f.file.type === 'application/pdf');

      if (fileList.length === 0) {
        alert('No PDFs found in the uploaded files.');
        return;
      }

      for (const { file } of fileList) {
        const bytes = await file.arrayBuffer();
  const originalPdf = await PDFLib.PDFDocument.load(bytes);

  const pageIndices = originalPdf.getPageIndices();
  const copiedPages = await newPdfDoc.copyPages(originalPdf, pageIndices);
///*
  // ---- Swap odd and even pages ----
  for (let i = 0; i < copiedPages.length - 1; i += 2) {
    // Swap page i (even index) with page i+1 (odd index)
    const temp = copiedPages[i];
    copiedPages[i] = copiedPages[i + 1];
    copiedPages[i + 1] = temp;
  }
    //*/

  // Add copied pages
  copiedPages.forEach(page => newPdfDoc.addPage(page));

  // ---- Ensure THIS PDF is divisible by 4 ----
  const pageCount = pageIndices.length;
  const remainder = pageCount % 4;
  console.log(remainder);

  if (remainder !== 0) {    

    // Match size of last page of this PDF
    const lastPage = copiedPages[copiedPages.length - 1];
    const { width, height } = lastPage.getSize();

    for (let i = 0; i < 4-remainder; i++) {
      newPdfDoc.addPage([width, height]); // blank page
    }
  }

      }

      const newPdfBytes = await newPdfDoc.save();

      const blob = new Blob([newPdfBytes], { type: 'application/pdf' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'Booklet.pdf';
      link.click();
    });

    document.getElementById('trueBookletPDF').addEventListener('click', async () => {
  const newPdfDoc = await PDFLib.PDFDocument.create();
  const fileList = fileListPdf.filter(f => f.file.type === 'application/pdf');

  if (fileList.length === 0) {
    alert('No PDFs found in the uploaded files.');
    return;
  }

  for (const { file } of fileList) {
    const bytes = await file.arrayBuffer();
    const originalPdf = await PDFLib.PDFDocument.load(bytes);

    const pageIndices = originalPdf.getPageIndices();
    let copiedPages = await newPdfDoc.copyPages(originalPdf, pageIndices);

    // Ensure total pages divisible by 4
    const remainder = copiedPages.length % 4;
    if (remainder !== 0) {
      const lastPage = copiedPages[copiedPages.length - 1];
      const { width, height } = lastPage.getSize();
      for (let i = 0; i < 4 - remainder; i++) {
        copiedPages.push(newPdfDoc.addPage([width, height])); // blank page
      }
    }

    // Booklet reordering algorithm
    const totalPages = copiedPages.length;
    const bookletPages = [];
    let left = 0;
    let right = totalPages - 1;

    while (left < right) {
      // One sheet: front side
      bookletPages.push(copiedPages[right]); // last page
      bookletPages.push(copiedPages[left]);  // first page

      // One sheet: back side
      left++;
      right--;
      bookletPages.push(copiedPages[left]);  // second page
      bookletPages.push(copiedPages[right]); // second-to-last page
      left++;
      right--;
    }

    // Add reordered pages to new PDF
    bookletPages.forEach(page => newPdfDoc.addPage(page));
  }

  const newPdfBytes = await newPdfDoc.save();
  const blob = new Blob([newPdfBytes], { type: 'application/pdf' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'Booklet.pdf';
  link.click();
});

    document.getElementById('cropPdf').addEventListener('click', async function () {
      const pdfFiles = fileListPdf.filter(f => f.file.type === 'application/pdf');

      if (pdfFiles.length === 0) {
        alert('No PDFs found in the uploaded files.');
        return;
      }

      const reader = new FileReader();
      const croppedPdfDoc = await PDFLib.PDFDocument.create();

      // Convert inches to points (1 inch = 72 points)
      const topCrop = 3.5 * 72;
      const bottomCrop = 2.5 * 72;

      for (const { file } of pdfFiles) {
        const arrayBuffer = await file.arrayBuffer();
        const pdfDoc = await PDFLib.PDFDocument.load(arrayBuffer);
        const pages = pdfDoc.getPages();

        pages.forEach(page => {
          const { width, height } = page.getSize();
          page.setCropBox(0, topCrop, width, height - topCrop - bottomCrop);
        });

        //const copiedPages = await croppedPdfDoc.copyPages(pdfDoc, pdfDoc.getPageIndices());For Allpages
        const copiedPages = await croppedPdfDoc.copyPages(pdfDoc, [0]);//For First Page Only
        copiedPages.forEach(page => croppedPdfDoc.addPage(page));
      }

      const croppedPdfBytes = await croppedPdfDoc.save();

      const blob = new Blob([croppedPdfBytes], { type: 'application/pdf' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'cropped.pdf';
      link.click();
    });

    document.getElementById('twopagecrop').addEventListener('click', async function () {
      const pdfFiles = fileListPdf.filter(f => f.file.type === 'application/pdf');

      if (pdfFiles.length === 0) {
        alert('No PDFs found in the uploaded files.');
        return;
      }

      const croppedPdfDoc = await PDFLib.PDFDocument.create();

      // Convert inches to points (1 inch = 72 points)
      const topCrop = 0 * 72;
      const bottomCrop = 4 * 72;
      const leftCrop = 3 * 72;
      const rightCrop = 1.7 * 72;

      for (const { file } of pdfFiles) {
        const arrayBuffer = await file.arrayBuffer();
        const pdfDoc = await PDFLib.PDFDocument.load(arrayBuffer);
        const pages = pdfDoc.getPages();

        pages.forEach(page => {
          const { width, height } = page.getSize();

          const cropX = leftCrop;
          const cropY = bottomCrop;
          const cropWidth = width - leftCrop - rightCrop;
          const cropHeight = height - bottomCrop - topCrop;

          // ✅ Apply the crop box correctly
          page.setCropBox(cropX, cropY, cropWidth, cropHeight);

          // Optional: force trim box and media box too, to match
          page.setMediaBox(cropX, cropY, cropWidth, cropHeight);
          page.setTrimBox(cropX, cropY, cropWidth, cropHeight);
        });

        const copiedPages = await croppedPdfDoc.copyPages(pdfDoc, pdfDoc.getPageIndices());
        copiedPages.forEach(page => croppedPdfDoc.addPage(page));
      }

      const croppedPdfBytes = await croppedPdfDoc.save();

      const blob = new Blob([croppedPdfBytes], { type: 'application/pdf' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'cropped.pdf';
      link.click();
    });

    function enhancePhoto(canvas, contrastFactor = 1.1, sharpenStrength = 1.0) {
      const ctx = canvas.getContext("2d");
      const { width, height } = canvas;
      const imageData = ctx.getImageData(0, 0, width, height);
      const data = imageData.data;

      // Step 1: Contrast Boost (linear)
      for (let i = 0; i < data.length; i += 4) {
        for (let j = 0; j < 3; j++) { // R, G, B
          let val = data[i + j];
          val = (val - 128) * contrastFactor + 128;
          data[i + j] = Math.max(0, Math.min(255, val));
        }
      }

      // Step 2: Clone image for blur (for unsharp mask)
      const blurredData = new Uint8ClampedArray(data);
      const blurRadius = 1;
      const kernel = [1, 2, 1, 2, 4, 2, 1, 2, 1];
      const kernelSum = 16;

      function blurPixel(x, y, c) {
        const get = (dx, dy) => {
          const nx = Math.min(width - 1, Math.max(0, x + dx));
          const ny = Math.min(height - 1, Math.max(0, y + dy));
          return data[(ny * width + nx) * 4 + c];
        };

        const weightedSum =
          get(-1, -1) * 1 + get(0, -1) * 2 + get(1, -1) * 1 +
          get(-1, 0) * 2 + get(0, 0) * 4 + get(1, 0) * 2 +
          get(-1, 1) * 1 + get(0, 1) * 2 + get(1, 1) * 1;

        return weightedSum / kernelSum;
      }

      // Step 3: Unsharp Mask
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          for (let c = 0; c < 3; c++) { // R, G, B
            const blurred = blurPixel(x, y, c);
            const orig = data[i + c];
            const sharpened = orig + sharpenStrength * (orig - blurred);
            blurredData[i + c] = Math.max(0, Math.min(255, sharpened));
          }
          blurredData[i + 3] = 255; // Alpha
        }
      }

      // Step 4: Apply final image
      const finalImage = new ImageData(blurredData, width, height);
      ctx.putImageData(finalImage, 0, 0);
    }

    function matchHistogram(referenceRegion, shadowRegion) {
      const refHist = new Array(256).fill(0);
      const shdHist = new Array(256).fill(0);

      for (const val of referenceRegion) refHist[val]++;
      for (const val of shadowRegion) shdHist[val]++;

      const refCdf = new Array(256).fill(0);
      const shdCdf = new Array(256).fill(0);
      refCdf[0] = refHist[0];
      shdCdf[0] = shdHist[0];

      for (let i = 1; i < 256; i++) {
        refCdf[i] = refCdf[i - 1] + refHist[i];
        shdCdf[i] = shdCdf[i - 1] + shdHist[i];
      }

      const mapping = new Uint8Array(256);
      let j = 0;
      for (let i = 0; i < 256; i++) {
        while (j < 255 && shdCdf[i] > refCdf[j]) j++;
        mapping[i] = j;
      }

      return mapping;
    }

    function applyHistogramCorrection(mapping) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      for (let i = 0; i < data.length; i += 4) {
        data[i] = mapping[data[i]];
        data[i + 1] = mapping[data[i + 1]];
        data[i + 2] = mapping[data[i + 2]];
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function segmentImageByLuminance(threshold = 100) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      for (let i = 0; i < data.length; i += 4) {
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        const val = lum < threshold ? 0 : 255;
        data[i] = data[i + 1] = data[i + 2] = val;
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function applySobelEdgeDetection() {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;
      const width = canvas.width;
      const height = canvas.height;

      const grayscale = new Uint8ClampedArray(width * height);
      for (let i = 0; i < data.length; i += 4) {
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        grayscale[i / 4] = lum;
      }

      const sobelData = new Uint8ClampedArray(data.length);
      const gx = [-1, 0, 1, -2, 0, 2, -1, 0, 1];
      const gy = [-1, -2, -1, 0, 0, 0, 1, 2, 1];

      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          let sumX = 0, sumY = 0;
          for (let ky = -1; ky <= 1; ky++) {
            for (let kx = -1; kx <= 1; kx++) {
              const px = x + kx;
              const py = y + ky;
              const val = grayscale[py * width + px];
              const idx = (ky + 1) * 3 + (kx + 1);
              sumX += val * gx[idx];
              sumY += val * gy[idx];
            }
          }
          const mag = Math.sqrt(sumX ** 2 + sumY ** 2);
          const i = (y * width + x) * 4;
          sobelData[i] = sobelData[i + 1] = sobelData[i + 2] = mag;
          sobelData[i + 3] = 255;
        }
      }

      const newImageData = new ImageData(sobelData, width, height);
      ctx.putImageData(newImageData, 0, 0);
    }

    function applySobelMask() {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;
      const width = canvas.width;
      const height = canvas.height;

      // Step 1: Convert to Grayscale
      const grayscale = new Uint8ClampedArray(width * height);
      for (let i = 0; i < data.length; i += 4) {
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        grayscale[i / 4] = lum;
      }

      // Step 2: Sobel Kernels
      const gx = [-1, 0, 1, -2, 0, 2, -1, 0, 1];
      const gy = [-1, -2, -1, 0, 0, 0, 1, 2, 1];

      // Output image (original image masked by edge map)
      const maskedData = new Uint8ClampedArray(data.length);

      // Step 3: Apply Sobel Filter and Build Mask
      const threshold = 100; // Adjustable: lower = more edges

      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          let sumX = 0, sumY = 0;

          for (let ky = -1; ky <= 1; ky++) {
            for (let kx = -1; kx <= 1; kx++) {
              const px = x + kx;
              const py = y + ky;
              const val = grayscale[py * width + px];
              const idx = (ky + 1) * 3 + (kx + 1);
              sumX += val * gx[idx];
              sumY += val * gy[idx];
            }
          }

          const mag = Math.sqrt(sumX ** 2 + sumY ** 2);
          const i = (y * width + x) * 4;

          if (mag > threshold) {
            // Keep original pixel where edge is strong
            maskedData[i] = data[i];
            maskedData[i + 1] = data[i + 1];
            maskedData[i + 2] = data[i + 2];
            maskedData[i + 3] = 255;
          } else {
            // Make pixel transparent (or black)
            maskedData[i] = 0;
            maskedData[i + 1] = 0;
            maskedData[i + 2] = 0;
            maskedData[i + 3] = 0; // transparent
          }
        }
      }

      const newImageData = new ImageData(maskedData, width, height);
      ctx.putImageData(newImageData, 0, 0);
    }


    function applyCorrection(shadowMask, imageData, mappings) {
      const data = imageData.data;

      for (let i = 0, j = 0; i < data.length; i += 4, j++) {
        if (shadowMask[j]) {
          data[i] = mappings.rMap[data[i]];
          data[i + 1] = mappings.gMap[data[i + 1]];
          data[i + 2] = mappings.bMap[data[i + 2]];
        }
      }

      return imageData;
    }

    function matchHistogram(source, reference) {
      const histSize = 256;
      const srcHist = new Array(histSize).fill(0);
      const refHist = new Array(histSize).fill(0);

      for (let val of source) srcHist[val]++;
      for (let val of reference) refHist[val]++;

      // Normalize histograms
      const srcCdf = cumulativeDistribution(srcHist, source.length);
      const refCdf = cumulativeDistribution(refHist, reference.length);

      // Create lookup table
      const mapping = new Uint8ClampedArray(256);
      let refIdx = 0;
      for (let srcIdx = 0; srcIdx < 256; srcIdx++) {
        while (refIdx < 255 && refCdf[refIdx] < srcCdf[srcIdx]) {
          refIdx++;
        }
        mapping[srcIdx] = refIdx;
      }

      return mapping;
    }

    function cumulativeDistribution(hist, total) {
      let cdf = [];
      let sum = 0;
      for (let i = 0; i < hist.length; i++) {
        sum += hist[i];
        cdf[i] = sum / total;
      }
      return cdf;
    }

    function computeHistogramMapping(shadowMask, imageData) {
      const data = imageData.data;
      const shadowPixels = [[], [], []]; // R, G, B
      const nonShadowPixels = [[], [], []];

      for (let i = 0, j = 0; i < data.length; i += 4, j++) {
        const r = data[i], g = data[i + 1], b = data[i + 2];

        if (shadowMask[j]) {
          shadowPixels[0].push(r);
          shadowPixels[1].push(g);
          shadowPixels[2].push(b);
        } else {
          nonShadowPixels[0].push(r);
          nonShadowPixels[1].push(g);
          nonShadowPixels[2].push(b);
        }
      }

      const mappings = [0, 1, 2].map(channel =>
        matchHistogram(shadowPixels[channel], nonShadowPixels[channel])
      );

      return {
        rMap: mappings[0],
        gMap: mappings[1],
        bMap: mappings[2],
      };
    }

    function detectShadowMask(imageData, threshold = 60) {
      const data = imageData.data;
      const width = imageData.width;
      const height = imageData.height;
      const mask = new Uint8ClampedArray(width * height); // 0 = non-shadow, 1 = shadow

      for (let i = 0, j = 0; i < data.length; i += 4, j++) {
        // Convert to grayscale
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;

        // Shadow if below threshold
        mask[j] = gray < threshold ? 1 : 0;
      }

      return mask;
    }

    function detectShadowMaskHSV(imageData, valueDrop = 0.4, satDrop = 0.3) {
      const data = imageData.data;
      const width = imageData.width;
      const height = imageData.height;
      const mask = new Uint8ClampedArray(width * height);

      for (let i = 0, j = 0; i < data.length; i += 4, j++) {
        const r = data[i] / 255;
        const g = data[i + 1] / 255;
        const b = data[i + 2] / 255;

        const { h, s, v } = rgbToHsv(r, g, b);

        // Use low brightness (v) and low saturation (s) to identify shadow-like pixels
        if (v < valueDrop && s < satDrop) {
          mask[j] = 1;
        } else {
          mask[j] = 0;
        }
      }

      return mask;
    }

    function rgbToHsv(r, g, b) {
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      let h = 0, s, v = max;
      const d = max - min;

      s = max === 0 ? 0 : d / max;

      if (max !== min) {
        if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
        else if (max === g) h = (b - r) / d + 2;
        else if (max === b) h = (r - g) / d + 4;
        h /= 6;
      }

      return { h, s, v };
    }

    // Helper: Convert Blob to Base64
    async function blobToBase64(blob) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    }

    // Helper: Resize an image to max width/height (returns base64)
    async function resizeImage(base64, maxWidthPx, maxHeightPx) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          let width = img.width;
          let height = img.height;

          // Maintain aspect ratio
          const aspect = width / height;
          if (width > maxWidthPx || height > maxHeightPx) {
            if (width / maxWidthPx > height / maxHeightPx) {
              width = maxWidthPx;
              height = width / aspect;
            } else {
              height = maxHeightPx;
              width = height * aspect;
            }
          }

          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL("image/jpeg", 0.9)); // 0.9 = high quality JPEG
        };
        img.src = base64;
      });
    }

    
    document.querySelector("#idcardcapture").addEventListener("click", async () => {
      let stream;

      const videoContainer = document.getElementById("video-container");
      const video = document.getElementById("camera");
      const capturedPhoto = document.getElementById("capturedPhoto");

      // Create or get buttons container
      let buttonsContainer = document.getElementById("buttons-container");
      if (!buttonsContainer) {
        buttonsContainer = document.createElement("div");
        buttonsContainer.id = "buttons-container";
        Object.assign(buttonsContainer.style, {
          marginTop: "10px",
          display: "flex",
          justifyContent: "center",
          gap: "10px",
        });
        document.body.appendChild(buttonsContainer);
      }
      buttonsContainer.style.display = "flex";

      // Helper to create button if missing
      function createButton(id, text, display = "inline-block") {
        let btn = buttonsContainer.querySelector(`#${id}`);
        if (!btn) {
          btn = document.createElement("button");
          btn.id = id;
          btn.textContent = text;
          buttonsContainer.appendChild(btn);
        }
        btn.style.display = display;
        btn.setAttribute("aria-label", text);
        return btn;
      }

      const captureBtn = createButton("captureBtn", "📸 Capture");
      const resetBtn = createButton("resetBtn", "🔄 Retake", "none");
      const captureAnotherBtn = createButton("captureAnotherBtn", "Capture Another", "none");

      // Disable capture button until video is ready
      captureBtn.disabled = true;

      async function startCamera() {
        if (stream) {
          stream.getTracks().forEach(t => t.stop());
        }

        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
          //stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
          video.srcObject = stream;
          video.muted = true;
          await video.play();

          videoContainer.style.display = "block";
          capturedPhoto.style.display = "none";

          captureBtn.style.display = "inline-block";
          captureBtn.disabled = false; // enable capture now that video is playing
          resetBtn.style.display = "none";
          captureAnotherBtn.style.display = "none";
        } catch (err) {
          alert("Camera access failed: " + err.message);
          console.error(err);
        }
      }

      function capturePhoto() {
        if (!video.videoWidth || !video.videoHeight) {
          return alert("Video not ready");
        }

        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext("2d").drawImage(video, 0, 0);

        // Use quality parameter (0.8)
        capturedPhoto.src = canvas.toDataURL("image/jpeg", 0.8);

        if (stream) {
          stream.getTracks().forEach(t => t.stop());
          stream = null;
        }

        videoContainer.style.display = "none";
        capturedPhoto.style.display = "block";

        captureBtn.style.display = "none";
        resetBtn.style.display = "inline-block";
        captureAnotherBtn.style.display = "inline-block";
      }

      function resetCamera() {
        capturedPhoto.src = "";
        capturedPhoto.style.display = "none";
        videoContainer.style.display = "block";

        captureBtn.disabled = true; // disable until video ready again

        startCamera();
      }

      captureBtn.onclick = capturePhoto;
      resetBtn.onclick = resetCamera;
      captureAnotherBtn.onclick = resetCamera;

      // Clean up stream on page unload
      window.addEventListener("beforeunload", () => {
        if (stream) {
          stream.getTracks().forEach(t => t.stop());
        }
      });

      startCamera();
    });

    function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
document.querySelector('#idcardsgenerate').addEventListener('click', async function () {
  const container = document.querySelector('#array');
  container.innerHTML = '';

  const entry = images?.[currentImageIndex];
  const raw = entry?.img ?? entry;
  let imageUrl = null;

  if (typeof raw === 'string') {
    imageUrl = raw;
  } else if (raw instanceof HTMLImageElement) {
    imageUrl = raw.currentSrc || raw.src || null;
    if (imageUrl && raw.complete && raw.naturalWidth > 0) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = raw.naturalWidth;
        canvas.height = raw.naturalHeight;
        canvas.getContext('2d').drawImage(raw, 0, 0);
        imageUrl = canvas.toDataURL('image/png');
      } catch {
        // Keep raw.currentSrc / raw.src if canvas export is tainted by CORS
      }
    }
  } else if (raw instanceof Blob) {
    imageUrl = await readFileAsDataURL(raw);
  } else if (raw && typeof raw === 'object') {
    imageUrl = raw.dataUrl || raw.src || raw.url || null;
    const blob = raw.file || raw.blob || null;
    if (!imageUrl && blob) {
      imageUrl = await readFileAsDataURL(blob);
    }
  }

  const svgNS = 'http://www.w3.org/2000/svg';
  const xlinkNS = 'http://www.w3.org/1999/xlink';
  const svgWidth = 794;
  const svgHeight = 1123;
  const cardW = 326.4; // 3.4in at 96 DPI
  const cardH = 211.2; // 2.2in at 96 DPI
  const rotatedW = cardH;
  const rotatedH = cardW;
  const topY = 48; // 0.5in at 96 DPI
  const gapX = (svgWidth - 3 * rotatedW) / 4;

  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', svgWidth);
  svg.setAttribute('height', svgHeight);
  svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
  svg.style.display = 'block';
  svg.style.margin = '0 auto';
  svg.style.pageBreakAfter = 'always';

  const defs = document.createElementNS(svgNS, 'defs');

  // Placeholder rect
  const slotTemplate = document.createElementNS(svgNS, 'rect');
  slotTemplate.setAttribute('id', 'idcard-slot-placeholder');
  slotTemplate.setAttribute('width', cardW);
  slotTemplate.setAttribute('height', cardH);
  slotTemplate.setAttribute('fill', 'none');
  slotTemplate.setAttribute('stroke', '#cccccc');
  slotTemplate.setAttribute('stroke-dasharray', '6 4');
  defs.appendChild(slotTemplate);

  // Pattern + rect definition for the current image
  if (imageUrl) {
    const pattern = document.createElementNS(svgNS, 'pattern');
    pattern.setAttribute('id', 'idcard-image-pattern');
    pattern.setAttribute('patternUnits', 'objectBoundingBox');
    pattern.setAttribute('width', '1');
    pattern.setAttribute('height', '1');

    const patternImg = document.createElementNS(svgNS, 'image');
    patternImg.setAttribute('href', imageUrl);
    patternImg.setAttributeNS(xlinkNS, 'href', imageUrl);
    patternImg.setAttribute('width', cardW);
    patternImg.setAttribute('height', cardH);
    patternImg.setAttribute('preserveAspectRatio', 'none');
    pattern.appendChild(patternImg);
    defs.appendChild(pattern);

    const cardRect = document.createElementNS(svgNS, 'rect');
    cardRect.setAttribute('id', 'idcard-current-image');
    cardRect.setAttribute('width', cardW);
    cardRect.setAttribute('height', cardH);
    cardRect.setAttribute('fill', 'url(#idcard-image-pattern)');
    defs.appendChild(cardRect);
  }

  svg.appendChild(defs);

  const pageBg = document.createElementNS(svgNS, 'rect');
  pageBg.setAttribute('width', svgWidth);
  pageBg.setAttribute('height', svgHeight);
  pageBg.setAttribute('fill', '#ffffff');
  svg.appendChild(pageBg);

  const targetHref = imageUrl ? '#idcard-current-image' : '#idcard-slot-placeholder';

  for (let i = 0; i < 3; i++) {
    const cx = gapX + i * (rotatedW + gapX) + rotatedW / 2;
    const cy = topY + rotatedH / 2;

    const group = document.createElementNS(svgNS, 'g');
    group.setAttribute(
      'transform',
      `translate(${cx}, ${cy}) rotate(90) translate(${-cardW / 2}, ${-cardH / 2})`
    );

    const useEl = document.createElementNS(svgNS, 'use');
    useEl.setAttribute('href', targetHref);
    useEl.setAttributeNS(xlinkNS, 'href', targetHref);
    group.appendChild(useEl);
    svg.appendChild(group);
  }

  container.appendChild(svg);
});

document.querySelector('#picxgenerate').addEventListener('click', async function () {
  const container = document.querySelector('#array');
  container.innerHTML = '';

  const cardCount = 5;
  const entry = images?.[currentImageIndex];
  const raw = entry?.img ?? entry;
  let imageUrl = null;

  if (typeof raw === 'string') {
    imageUrl = raw;
  } else if (raw instanceof HTMLImageElement) {
    imageUrl = raw.currentSrc || raw.src || null;
    if (imageUrl && raw.complete && raw.naturalWidth > 0) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = raw.naturalWidth;
        canvas.height = raw.naturalHeight;
        canvas.getContext('2d').drawImage(raw, 0, 0);
        imageUrl = canvas.toDataURL('image/png');
      } catch {
        // Keep raw.currentSrc / raw.src if canvas export is tainted by CORS
      }
    }
  } else if (raw instanceof Blob) {
    imageUrl = await readFileAsDataURL(raw);
  } else if (raw && typeof raw === 'object') {
    imageUrl = raw.dataUrl || raw.src || raw.url || null;
    const blob = raw.file || raw.blob || null;
    if (!imageUrl && blob) {
      imageUrl = await readFileAsDataURL(blob);
    }
  }

  const svgNS = 'http://www.w3.org/2000/svg';
  const xlinkNS = 'http://www.w3.org/1999/xlink';
  const dpi = 96;
  const svgWidth = 794;
  const svgHeight = 1123;

  // 1.5in x 1.9in at 96 DPI
  const cardW = 1.5 * dpi; // 144
  const cardH = 1.9 * dpi; // 182.4
  const topY = 0.5 * dpi; // 48
  const gapX = (svgWidth - cardCount * cardW) / (cardCount + 1); // 14.8

  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', svgWidth);
  svg.setAttribute('height', svgHeight);
  svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
  svg.style.display = 'block';
  svg.style.margin = '0 auto';
  svg.style.pageBreakAfter = 'always';

  const defs = document.createElementNS(svgNS, 'defs');

  const slotTemplate = document.createElementNS(svgNS, 'rect');
  slotTemplate.setAttribute('id', 'idcard-slot-placeholder');
  slotTemplate.setAttribute('width', cardW);
  slotTemplate.setAttribute('height', cardH);
  slotTemplate.setAttribute('fill', 'none');
  slotTemplate.setAttribute('stroke', '#cccccc');
  slotTemplate.setAttribute('stroke-dasharray', '6 4');
  defs.appendChild(slotTemplate);

  if (imageUrl) {
    const pattern = document.createElementNS(svgNS, 'pattern');
    pattern.setAttribute('id', 'idcard-image-pattern');
    pattern.setAttribute('patternUnits', 'objectBoundingBox');
    pattern.setAttribute('width', '1');
    pattern.setAttribute('height', '1');

    const patternImg = document.createElementNS(svgNS, 'image');
    patternImg.setAttribute('href', imageUrl);
    patternImg.setAttributeNS(xlinkNS, 'href', imageUrl);
    patternImg.setAttribute('width', cardW);
    patternImg.setAttribute('height', cardH);
    patternImg.setAttribute('preserveAspectRatio', 'none');
    pattern.appendChild(patternImg);
    defs.appendChild(pattern);

    const cardRect = document.createElementNS(svgNS, 'rect');
    cardRect.setAttribute('id', 'idcard-current-image');
    cardRect.setAttribute('width', cardW);
    cardRect.setAttribute('height', cardH);
    cardRect.setAttribute('fill', 'url(#idcard-image-pattern)');
    defs.appendChild(cardRect);
  }

  svg.appendChild(defs);

  const pageBg = document.createElementNS(svgNS, 'rect');
  pageBg.setAttribute('width', svgWidth);
  pageBg.setAttribute('height', svgHeight);
  pageBg.setAttribute('fill', '#ffffff');
  svg.appendChild(pageBg);

  const targetHref = imageUrl ? '#idcard-current-image' : '#idcard-slot-placeholder';

  for (let i = 0; i < cardCount; i++) {
    const x = gapX + i * (cardW + gapX);

    const useEl = document.createElementNS(svgNS, 'use');
    useEl.setAttribute('href', targetHref);
    useEl.setAttributeNS(xlinkNS, 'href', targetHref);
    useEl.setAttribute('x', x);
    useEl.setAttribute('y', topY);
    useEl.setAttribute('width', cardW);
    useEl.setAttribute('height', cardH);
    svg.appendChild(useEl);
  }

  container.appendChild(svg);
});

    document.querySelector('#embedsvgimages').addEventListener("click", async function () {
      const images = document.querySelectorAll("svg image");
      for (const e of images) {
        const href = e.getAttribute("href") || e.getAttribute("xlink:href");
        if (href) {
          try {
            const response = await fetch(href);
            const blob = await response.blob();
            const file = new File([blob], "embedded-image.png", { type: blob.type });
            await processFile(file);
          } catch (err) {
            console.error(`Error processing image ${href}:`, err);
          }
        }
      }
    });

    /*
    document.querySelector('#embedsvgimages').addEventListener("click", async function () {
    const images = document.querySelectorAll("svg image");
    for (const e of images) {
      const href = e.getAttribute("href") || e.getAttribute("xlink:href");
      if (href) {
        try {
          const response = await fetch(href);
          const blob = await response.blob();
    
          // Load image to check its dimensions
          const img = new Image();
          const objectURL = URL.createObjectURL(blob);
    
          await new Promise((resolve, reject) => {
            img.onload = () => {
              // Skip small watermark images, e.g., width < 100 and height < 50
              if (img.width < 100 && img.height < 50) {
                console.log("Skipped small image (possible watermark):", href);
                resolve(); // skip processing
              } else {
                const file = new File([blob], "embedded-image.png", { type: blob.type });
                processFile(file).then(resolve).catch(reject);
              }
              URL.revokeObjectURL(objectURL);
            };
            img.onerror = reject;
            img.src = objectURL;
          });
        } catch (err) {
          console.error(`Error processing image ${href}:`, err);
        }
      }
    }
    });
    */

    function otsuThreshold(gray) {
      const hist = new Array(256).fill(0);
      const total = gray.length;

      for (let i = 0; i < gray.length; i++) {
        hist[gray[i]]++;
      }

      let sum = 0;
      for (let t = 0; t < 256; t++) sum += t * hist[t];

      let sumB = 0, wB = 0, wF = 0, varMax = 0;
      let threshold = 0;

      for (let t = 0; t < 256; t++) {
        wB += hist[t];
        if (wB === 0) continue;

        wF = total - wB;
        if (wF === 0) break;

        sumB += t * hist[t];

        const mB = sumB / wB;
        const mF = (sum - sumB) / wF;

        const varBetween = wB * wF * (mB - mF) ** 2;
        if (varBetween > varMax) {
          varMax = varBetween;
          threshold = t;
        }
      }

      return threshold;
    }

    function segmentImageByOtsu() {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const width = canvas.width;
      const height = canvas.height;
      const imageData = ctx.getImageData(0, 0, width, height);
      const data = imageData.data;

      const gray = new Uint8Array(width * height);
      for (let i = 0; i < data.length; i += 4) {
        gray[i / 4] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      }

      const threshold = otsuThreshold(gray);
      console.log("Otsu Threshold:", threshold);

      for (let i = 0; i < gray.length; i++) {
        const val = gray[i] < threshold ? 0 : 255;
        const idx = i * 4;
        data[idx] = data[idx + 1] = data[idx + 2] = val;
        data[idx + 3] = 255;
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function adaptiveLuminanceSegmentation(blockSize = 15, offset = 10) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const width = canvas.width;
      const height = canvas.height;
      const imageData = ctx.getImageData(0, 0, width, height);
      const data = imageData.data;

      const gray = new Uint8ClampedArray(width * height);
      for (let i = 0; i < data.length; i += 4) {
        gray[i / 4] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      }

      // Build integral image
      const integral = new Float64Array((width + 1) * (height + 1));
      for (let y = 1; y <= height; y++) {
        for (let x = 1; x <= width; x++) {
          const idx = (y - 1) * width + (x - 1);
          const integralIdx = y * (width + 1) + x;
          integral[integralIdx] =
            gray[idx] +
            integral[(y - 1) * (width + 1) + x] +
            integral[y * (width + 1) + (x - 1)] -
            integral[(y - 1) * (width + 1) + (x - 1)];
        }
      }

      // Clamp helper to fit integral image indexing and avoid negative area
      function getSum(x1, y1, x2, y2) {
        x1 = Math.max(0, Math.min(width - 1, x1));
        y1 = Math.max(0, Math.min(height - 1, y1));
        x2 = Math.max(0, Math.min(width - 1, x2));
        y2 = Math.max(0, Math.min(height - 1, y2));

        if (x2 < x1 || y2 < y1) return 0;

        const A = integral[y1 * (width + 1) + x1];
        const B = integral[y1 * (width + 1) + (x2 + 1)];
        const C = integral[(y2 + 1) * (width + 1) + x1];
        const D = integral[(y2 + 1) * (width + 1) + (x2 + 1)];
        return D - B - C + A;
      }

      const result = new Uint8ClampedArray(data.length);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;

          const x1 = x - blockSize;
          const y1 = y - blockSize;
          const x2 = x + blockSize;
          const y2 = y + blockSize;

          const left = Math.max(0, x1);
          const top = Math.max(0, y1);
          const right = Math.min(width - 1, x2);
          const bottom = Math.min(height - 1, y2);

          const area = (right - left + 1) * (bottom - top + 1);

          const localMean = getSum(x1, y1, x2, y2) / area;
          const lum = gray[idx];

          const val = lum < localMean - offset ? 0 : 255;

          result[idx * 4] = result[idx * 4 + 1] = result[idx * 4 + 2] = val;
          result[idx * 4 + 3] = 255;
        }
      }

      const newImage = new ImageData(result, width, height);
      ctx.putImageData(newImage, 0, 0);
    }

    function adaptiveLuminanceMaskColor(blockSize = 15, offset = 10) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const width = canvas.width;
      const height = canvas.height;
      const imageData = ctx.getImageData(0, 0, width, height);
      const data = imageData.data;

      // Convert to grayscale
      const gray = new Uint8ClampedArray(width * height);
      for (let i = 0; i < data.length; i += 4) {
        gray[i / 4] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      }

      // Build integral image
      const integral = new Float64Array((width + 1) * (height + 1));
      for (let y = 1; y <= height; y++) {
        for (let x = 1; x <= width; x++) {
          const idx = (y - 1) * width + (x - 1);
          const integralIdx = y * (width + 1) + x;
          integral[integralIdx] =
            gray[idx] +
            integral[(y - 1) * (width + 1) + x] +
            integral[y * (width + 1) + (x - 1)] -
            integral[(y - 1) * (width + 1) + (x - 1)];
        }
      }

      // Helper to get sum over a region
      function getSum(x1, y1, x2, y2) {
        x1 = Math.max(0, Math.min(width - 1, x1));
        y1 = Math.max(0, Math.min(height - 1, y1));
        x2 = Math.max(0, Math.min(width - 1, x2));
        y2 = Math.max(0, Math.min(height - 1, y2));
        if (x2 < x1 || y2 < y1) return 0;

        const A = integral[y1 * (width + 1) + x1];
        const B = integral[y1 * (width + 1) + (x2 + 1)];
        const C = integral[(y2 + 1) * (width + 1) + x1];
        const D = integral[(y2 + 1) * (width + 1) + (x2 + 1)];
        return D - B - C + A;
      }

      const result = new Uint8ClampedArray(data.length);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;

          const x1 = x - blockSize;
          const y1 = y - blockSize;
          const x2 = x + blockSize;
          const y2 = y + blockSize;

          const left = Math.max(0, x1);
          const top = Math.max(0, y1);
          const right = Math.min(width - 1, x2);
          const bottom = Math.min(height - 1, y2);

          const area = (right - left + 1) * (bottom - top + 1);
          const localMean = getSum(x1, y1, x2, y2) / area;
          const lum = gray[idx];

          // ✅ Inverted logic: keep dark regions
          const keep = lum < localMean - offset;
          const i = idx * 4;

          if (keep) {
            result[i] = data[i];         // R
            result[i + 1] = data[i + 1]; // G
            result[i + 2] = data[i + 2]; // B
            result[i + 3] = 255;         // Opaque
          } else {
            result[i] = 0;
            result[i + 1] = 0;
            result[i + 2] = 0;
            result[i + 3] = 0;           // Transparent
          }
        }
      }

      const newImage = new ImageData(result, width, height);
      ctx.clearRect(0, 0, width, height); // Clear canvas for transparency
      ctx.putImageData(newImage, 0, 0);
    }

    function adaptiveLuminanceMaskWithContours(blockSize = 15, offset = 10, minContourSize = 50) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const width = canvas.width;
      const height = canvas.height;
      const imageData = ctx.getImageData(0, 0, width, height);
      const data = imageData.data;

      // Convert to grayscale
      const gray = new Uint8ClampedArray(width * height);
      for (let i = 0; i < data.length; i += 4) {
        gray[i / 4] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      }

      // Build integral image for adaptive mean
      const integral = new Float64Array((width + 1) * (height + 1));
      for (let y = 1; y <= height; y++) {
        for (let x = 1; x <= width; x++) {
          const idx = (y - 1) * width + (x - 1);
          const integralIdx = y * (width + 1) + x;
          integral[integralIdx] =
            gray[idx] +
            integral[(y - 1) * (width + 1) + x] +
            integral[y * (width + 1) + (x - 1)] -
            integral[(y - 1) * (width + 1) + (x - 1)];
        }
      }

      // Helper to get sum over a region
      function getSum(x1, y1, x2, y2) {
        x1 = Math.max(0, Math.min(width - 1, x1));
        y1 = Math.max(0, Math.min(height - 1, y1));
        x2 = Math.max(0, Math.min(width - 1, x2));
        y2 = Math.max(0, Math.min(height - 1, y2));
        if (x2 < x1 || y2 < y1) return 0;

        const A = integral[y1 * (width + 1) + x1];
        const B = integral[y1 * (width + 1) + (x2 + 1)];
        const C = integral[(y2 + 1) * (width + 1) + x1];
        const D = integral[(y2 + 1) * (width + 1) + (x2 + 1)];
        return D - B - C + A;
      }

      // Compute Sobel edges (binary mask)
      function computeSobelEdges(gray, width, height, threshold = 100) {
        const edges = new Uint8ClampedArray(width * height);
        for (let y = 1; y < height - 1; y++) {
          for (let x = 1; x < width - 1; x++) {
            const idx = y * width + x;

            const gx =
              -gray[(y - 1) * width + (x - 1)] + gray[(y - 1) * width + (x + 1)] +
              -2 * gray[y * width + (x - 1)] + 2 * gray[y * width + (x + 1)] +
              -gray[(y + 1) * width + (x - 1)] + gray[(y + 1) * width + (x + 1)];

            const gy =
              -gray[(y - 1) * width + (x - 1)] - 2 * gray[(y - 1) * width + x] - gray[(y - 1) * width + (x + 1)] +
              gray[(y + 1) * width + (x - 1)] + 2 * gray[(y + 1) * width + x] + gray[(y + 1) * width + (x + 1)];

            const mag = Math.sqrt(gx * gx + gy * gy);

            edges[idx] = mag > threshold ? 1 : 0;
          }
        }
        return edges;
      }

      // Find connected components (contours) in mask using DFS
      function findConnectedComponents(mask, width, height) {
        const labels = new Int32Array(width * height).fill(-1);
        let currentLabel = 0;
        const neighbors = [
          [-1, 0], [1, 0], [0, -1], [0, 1]
        ];

        function inBounds(x, y) {
          return x >= 0 && x < width && y >= 0 && y < height;
        }

        for (let i = 0; i < mask.length; i++) {
          if (mask[i] === 0 || labels[i] !== -1) continue;

          // BFS or DFS
          const stack = [i];
          labels[i] = currentLabel;
          while (stack.length) {
            const idx = stack.pop();
            const x = idx % width;
            const y = Math.floor(idx / width);

            for (const [dx, dy] of neighbors) {
              const nx = x + dx;
              const ny = y + dy;
              if (!inBounds(nx, ny)) continue;
              const nidx = ny * width + nx;
              if (mask[nidx] === 1 && labels[nidx] === -1) {
                labels[nidx] = currentLabel;
                stack.push(nidx);
              }
            }
          }

          currentLabel++;
        }

        return { labels, count: currentLabel };
      }

      // === Step 1: Create initial mask with adaptive luminance inverted logic + edges combined ===
      const initialMask = new Uint8ClampedArray(width * height);
      const edges = computeSobelEdges(gray, width, height, 100);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;

          const x1 = x - blockSize;
          const y1 = y - blockSize;
          const x2 = x + blockSize;
          const y2 = y + blockSize;

          const left = Math.max(0, x1);
          const top = Math.max(0, y1);
          const right = Math.min(width - 1, x2);
          const bottom = Math.min(height - 1, y2);

          const area = (right - left + 1) * (bottom - top + 1);
          const localMean = getSum(x1, y1, x2, y2) / area;
          const lum = gray[idx];

          // Inverted luminance threshold OR edge pixel
          initialMask[idx] = (lum < localMean - offset || edges[idx] === 1) ? 1 : 0;
        }
      }

      // === Step 2: Find contours (connected components) in initial mask ===
      const { labels, count } = findConnectedComponents(initialMask, width, height);

      // === Step 3: Calculate contour sizes ===
      const contourSizes = new Array(count).fill(0);
      for (let i = 0; i < labels.length; i++) {
        if (labels[i] >= 0) contourSizes[labels[i]]++;
      }

      // === Step 4: Create final mask — keep pixels that belong to sufficiently large contours ===
      // This preserves small logos/shapes by keeping contours bigger than minContourSize
      const finalMask = new Uint8ClampedArray(width * height);
      for (let i = 0; i < labels.length; i++) {
        const label = labels[i];
        finalMask[i] = (label >= 0 && contourSizes[label] >= minContourSize) ? 1 : 0;
      }

      // === Step 5: Apply final mask to original color image ===
      const result = new Uint8ClampedArray(data.length);
      for (let i = 0; i < width * height; i++) {
        const pixelIndex = i * 4;
        if (finalMask[i] === 1) {
          // Keep original color
          result[pixelIndex] = data[pixelIndex];
          result[pixelIndex + 1] = data[pixelIndex + 1];
          result[pixelIndex + 2] = data[pixelIndex + 2];
          result[pixelIndex + 3] = 255; // opaque
        } else {
          // Transparent
          result[pixelIndex] = 0;
          result[pixelIndex + 1] = 0;
          result[pixelIndex + 2] = 0;
          result[pixelIndex + 3] = 0; // transparent
        }
      }

      // Render result back on canvas
      const newImage = new ImageData(result, width, height);
      ctx.clearRect(0, 0, width, height);
      ctx.putImageData(newImage, 0, 0);
    }

    async function extractContoursHybrid({
  blockSize = 15,
  offset = 10,
  dtThreshold = 2,
  morphIterations = 1
} = {}) {
  const canvas = document.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // === 1. Grayscale ===
  const gray = new Uint8ClampedArray(width * height);
  for (let i = 0; i < data.length; i += 4) {
    gray[i / 4] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }

  // === 2. OTSU THRESHOLD ===
  function otsu(gray) {
    const hist = new Array(256).fill(0);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    const total = gray.length;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, wF = 0;
    let maxVar = 0, threshold = 0;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const variance = wB * wF * (mB - mF) ** 2;
      if (variance > maxVar) {
        maxVar = variance;
        threshold = t;
      }
    }
    return threshold;
  }

  const otsuThreshold = otsu(gray);
  const otsuMask = new Uint8ClampedArray(width * height);
  for (let i = 0; i < gray.length; i++) otsuMask[i] = gray[i] < otsuThreshold ? 1 : 0;

  // === 3. Integral Image ===
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 1; y <= height; y++) {
    for (let x = 1; x <= width; x++) {
      const idx = (y - 1) * width + (x - 1);
      const iIdx = y * (width + 1) + x;
      integral[iIdx] = gray[idx] + integral[(y - 1) * (width + 1) + x] + integral[y * (width + 1) + (x - 1)] - integral[(y - 1) * (width + 1) + (x - 1)];
    }
  }

  function getSum(x1, y1, x2, y2) {
    x1 = Math.max(0, x1); y1 = Math.max(0, y1);
    x2 = Math.min(width - 1, x2); y2 = Math.min(height - 1, y2);
    const A = integral[y1 * (width + 1) + x1];
    const B = integral[y1 * (width + 1) + (x2 + 1)];
    const C = integral[(y2 + 1) * (width + 1) + x1];
    const D = integral[(y2 + 1) * (width + 1) + (x2 + 1)];
    return D - B - C + A;
  }

  // === 4. Adaptive mask ===
  const adaptiveMask = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const mean = getSum(x - blockSize, y - blockSize, x + blockSize, y + blockSize) / ((blockSize * 2 + 1) ** 2);
      adaptiveMask[i] = gray[i] < mean - offset ? 1 : 0;
    }
  }

  // === 5. Sobel edges ===
  function sobel() {
    const edges = new Uint8ClampedArray(width * height);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        const gx = -gray[(y - 1) * width + (x - 1)] + gray[(y - 1) * width + (x + 1)] +
                   -2 * gray[y * width + (x - 1)] + 2 * gray[y * width + (x + 1)] +
                   -gray[(y + 1) * width + (x - 1)] + gray[(y + 1) * width + (x + 1)];
        const gy = -gray[(y - 1) * width + (x - 1)] - 2 * gray[(y - 1) * width + x] - gray[(y - 1) * width + (x + 1)] +
                   gray[(y + 1) * width + (x - 1)] + 2 * gray[(y + 1) * width + x] + gray[(y + 1) * width + (x + 1)];
        edges[i] = Math.sqrt(gx * gx + gy * gy) > 100 ? 1 : 0;
      }
    }
    return edges;
  }
  const edges = sobel();

  // === 6. HYBRID MASK ===
  let mask = new Uint8ClampedArray(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = ((adaptiveMask[i] && otsuMask[i]) || edges[i]) ? 1 : 0;

  // === 7. Morphology ===
  function dilate(m) {
    const o = m.slice();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let v = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx>=0 && ny>=0 && nx<width && ny<height && m[ny*width+nx]) v=1;
          }
        }
        o[y*width+x]=v;
      }
    }
    return o;
  }
  function erode(m) {
    const o = m.slice();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let v = 1;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx<0||ny<0||nx>=width||ny>=height||!m[ny*width+nx]) v=0;
          }
        }
        o[y*width+x]=v;
      }
    }
    return o;
  }
  for (let i=0;i<morphIterations;i++) mask=dilate(mask);
  for (let i=0;i<morphIterations;i++) mask=erode(mask);

  // === 8. Distance transform ===
  const dist = new Float32Array(width*height);
  for (let i=0;i<mask.length;i++) dist[i]=mask[i]?0:Infinity;
  for (let i=0;i<dist.length;i++){
    if (i%width) dist[i]=Math.min(dist[i],dist[i-1]+1);
    if (i>=width) dist[i]=Math.min(dist[i],dist[i-width]+1);
  }
  for (let i=dist.length-1;i>=0;i--){
    if (i%width!==width-1) dist[i]=Math.min(dist[i],dist[i+1]+1);
    if (i<dist.length-width) dist[i]=Math.min(dist[i],dist[i+width]+1);
  }
  for (let i=0;i<mask.length;i++) mask[i]=dist[i]<=dtThreshold?1:0;

  // === 9. APPLY MASK TO ORIGINAL CANVAS ===
  const out = new Uint8ClampedArray(data.length);
  for (let i=0;i<mask.length;i++){
    const p=i*4;
    if (mask[i]){
      out[p]=data[p];
      out[p+1]=data[p+1];
      out[p+2]=data[p+2];
      out[p+3]=255;
    } else {
      out[p]=0;
      out[p+1]=0;
      out[p+2]=0;
      out[p+3]=0;
    }
  }

  ctx.putImageData(new ImageData(out, width, height), 0, 0);
  console.log("Background removed, contours preserved.");
}

    function unsharpMasking(amount = 1.0, radius = 1.0, threshold = 10) {
  const canvas = document.querySelector("canvas");
  if (!canvas) {
    console.error("Canvas element not found.");
    return;
  }

  // Optimize context for frequent pixel manipulation
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    console.error("Failed to get 2D rendering context.");
    return;
  }

  const width = canvas.width;
  const height = canvas.height;
  if (width === 0 || height === 0) return;

  let imageData;
  try {
    imageData = ctx.getImageData(0, 0, width, height);
  } catch (e) {
    console.error("Failed to get image data (likely a CORS violation with cross-origin images):", e);
    return;
  }

  const data = imageData.data;
  const original = new Uint8ClampedArray(data); // Copy of original data
  
  const blurred = gaussianBlur(original, width, height, radius);
  if (!blurred) return;

  const len = data.length;
  
  for (let i = 0; i < len; i += 4) {
    // Red channel
    const rDiff = original[i] - blurred[i];
    data[i] = Math.abs(rDiff) > threshold ? original[i] + amount * rDiff : original[i];

    // Green channel
    const gDiff = original[i + 1] - blurred[i + 1];
    data[i + 1] = Math.abs(gDiff) > threshold ? original[i + 1] + amount * gDiff : original[i + 1];

    // Blue channel
    const bDiff = original[i + 2] - blurred[i + 2];
    data[i + 2] = Math.abs(bDiff) > threshold ? original[i + 2] + amount * bDiff : original[i + 2];

    // Alpha channel (i + 3) is untouched, preserving original transparency
  }

  ctx.putImageData(imageData, 0, 0);
}


    function laplacianEdgeAwareEnhancement({
      edgeStrength = 1.0,
      bilateralRadius = 3,
      sigmaSpatial = 3.0,
      sigmaRange = 30.0,
      adaptiveScaling = true,
      edgeSharpness = 0.1
    } = {}) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const width = canvas.width;
      const height = canvas.height;
      const imageData = ctx.getImageData(0, 0, width, height);
      const original = new Uint8ClampedArray(imageData.data); // Copy original

      // 1. Precompute spatial Gaussian weights for bilateral filter
      const diameter = bilateralRadius * 2 + 1;
      const spatialWeights = new Float32Array(diameter * diameter);
      let idxWeight = 0;
      for (let dy = -bilateralRadius; dy <= bilateralRadius; dy++) {
        for (let dx = -bilateralRadius; dx <= bilateralRadius; dx++) {
          const dist2 = dx * dx + dy * dy;
          spatialWeights[idxWeight++] = Math.exp(-dist2 / (2 * sigmaSpatial * sigmaSpatial));
        }
      }

      // 2. Apply bilateral filter on RGB channels only (skip borders)
      const bilateral = new Uint8ClampedArray(original.length);
      bilateral.set(original); // Initialize edges directly (for border pixels)

      // Helper function: pixel index
      const idx = (x, y) => (y * width + x) * 4;

      for (let y = bilateralRadius; y < height - bilateralRadius; y++) {
        for (let x = bilateralRadius; x < width - bilateralRadius; x++) {
          const centerIdx = idx(x, y);

          for (let c = 0; c < 3; c++) {
            const centerVal = original[centerIdx + c];
            let sum = 0, norm = 0;
            let wIdx = 0;

            for (let dy = -bilateralRadius; dy <= bilateralRadius; dy++) {
              for (let dx = -bilateralRadius; dx <= bilateralRadius; dx++) {
                const neighborIdx = idx(x + dx, y + dy);
                const neighborVal = original[neighborIdx + c];

                // Compute range weight based on intensity difference
                const diff = centerVal - neighborVal;
                const rangeWeight = Math.exp(- (diff * diff) / (2 * sigmaRange * sigmaRange));

                // Combined weight
                const weight = spatialWeights[wIdx++] * rangeWeight;

                sum += weight * neighborVal;
                norm += weight;
              }
            }
            bilateral[centerIdx + c] = norm > 0 ? sum / norm : centerVal;
          }
          bilateral[centerIdx + 3] = 255; // alpha stays opaque
        }
      }

      // 3. Compute Laplacian on bilateral filtered image
      const laplacianKernel = [
        0, 1, 0,
        1, -4, 1,
        0, 1, 0
      ];
      const laplacian = new Float32Array(original.length);

      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const centerIdx = idx(x, y);

          for (let c = 0; c < 3; c++) {
            let sum = 0;
            let k = 0;
            for (let ky = -1; ky <= 1; ky++) {
              for (let kx = -1; kx <= 1; kx++) {
                const neighborIdx = idx(x + kx, y + ky);
                sum += laplacianKernel[k++] * bilateral[neighborIdx + c];
              }
            }
            laplacian[centerIdx + c] = sum;
          }
        }
      }

      // 4. Compute edge magnitude map & apply adaptive enhancement
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const centerIdx = idx(x, y);

          // Edge magnitude is mean absolute Laplacian across channels
          const edgeMag = (
            Math.abs(laplacian[centerIdx]) +
            Math.abs(laplacian[centerIdx + 1]) +
            Math.abs(laplacian[centerIdx + 2])
          ) / 3;

          let weight;
          if (adaptiveScaling) {
            // Smooth sigmoid-like scaling to avoid harsh thresholding
            weight = edgeStrength * (edgeMag / (edgeMag + edgeSharpness * 255));
          } else {
            weight = edgeMag > 20 ? edgeStrength : 0;
          }

          // Apply enhancement to original image
          for (let c = 0; c < 3; c++) {
            const enhanced = original[centerIdx + c] - weight * laplacian[centerIdx + c];
            imageData.data[centerIdx + c] = Math.min(255, Math.max(0, enhanced));
          }
          imageData.data[centerIdx + 3] = 255; // preserve alpha
        }
      }

      // For border pixels (1 px edges), copy original without modification
      for (let y = 0; y < height; y++) {
        for (let x of [0, width - 1]) {
          const i = idx(x, y);
          for (let c = 0; c < 4; c++) {
            imageData.data[i + c] = original[i + c];
          }
        }
      }
      for (let x = 0; x < width; x++) {
        for (let y of [0, height - 1]) {
          const i = idx(x, y);
          for (let c = 0; c < 4; c++) {
            imageData.data[i + c] = original[i + c];
          }
        }
      }

      ctx.putImageData(imageData, 0, 0);
    }


    function bilateralFilter(data, width, height, radius, sigmaSpatial, sigmaRange) {
      const output = new Uint8ClampedArray(data.length);
      const spatialWeights = [];

      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const dist2 = dx * dx + dy * dy;
          spatialWeights.push(Math.exp(-dist2 / (2 * sigmaSpatial * sigmaSpatial)));
        }
      }

      const idx = (x, y) => (y * width + x) * 4;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const centerIdx = idx(x, y);  // <-- Moved here inside the loop!

          for (let c = 0; c < 3; c++) {
            let sum = 0;
            let norm = 0;
            let i = 0;

            const centerVal = data[centerIdx + c];

            for (let dy = -radius; dy <= radius; dy++) {
              for (let dx = -radius; dx <= radius; dx++) {
                const nx = x + dx;
                const ny = y + dy;
                if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
                  i++;
                  continue;
                }

                const nIdx = idx(nx, ny);
                const neighborVal = data[nIdx + c];
                const rangeWeight = Math.exp(
                  -Math.pow(centerVal - neighborVal, 2) / (2 * sigmaRange * sigmaRange)
                );
                const weight = spatialWeights[i] * rangeWeight;

                sum += weight * neighborVal;
                norm += weight;
                i++;
              }
            }

            output[centerIdx + c] = norm > 0 ? sum / norm : centerVal;
          }
          output[centerIdx + 3] = 255; // alpha
        }
      }

      return output;
    }


    function computeLaplacian(data, width, height) {
      const kernel = [
        0, 1, 0,
        1, -4, 1,
        0, 1, 0
      ];
      const output = new Float32Array(data.length);
      const idx = (x, y) => (y * width + x) * 4;

      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          for (let c = 0; c < 3; c++) {
            let sum = 0;
            for (let ky = -1; ky <= 1; ky++) {
              for (let kx = -1; kx <= 1; kx++) {
                const weight = kernel[(ky + 1) * 3 + (kx + 1)];
                const srcIdx = idx(x + kx, y + ky);
                sum += weight * data[srcIdx + c];
              }
            }
            output[idx(x, y) + c] = sum;
          }
        }
      }

      return output;
    }

function robustMixedAdaptiveThresholding(radius = 1.0, blockSize = 15, k = 0.35, R = 128) {
  const canvas = document.querySelector("canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const width = canvas.width;
  const height = canvas.height;
  const pixelCount = width * height;

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // 1. Single-pass grayscale & squared grayscale conversion
  const gray = new Float32Array(pixelCount);
  const graySq = new Float32Array(pixelCount);

  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    const g = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    gray[i] = g;
    graySq[i] = g * g;
  }

  // 2. Optional: Gaussian blur pre-filtering (if you want to smooth out high-frequency sensor noise)
  const smoothedGray = gaussianBlurGray(gray, width, height, radius);

  // 3. Build Padded Integral Images for Sum and Sum of Squares ((W+1) x (H+1))
  // This enables O(1) calculations for both mean and standard deviation regardless of block size.
  const intWidth = width + 1;
  const integralSum = new Float32Array(intWidth * (height + 1));
  const integralSq = new Float32Array(intWidth * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    let rowSqSum = 0;
    const yOffsetSrc = y * width;
    const yOffsetDst = (y + 1) * intWidth;
    const prevYOffsetDst = y * intWidth;

    for (let x = 0; x < width; x++) {
      const srcIdx = yOffsetSrc + x;
      rowSum += smoothedGray[srcIdx];
      rowSqSum += smoothedGray[srcIdx] * smoothedGray[srcIdx];

      const dstIdx = yOffsetDst + (x + 1);
      const prevDstIdx = prevYOffsetDst + (x + 1);

      integralSum[dstIdx] = rowSum + integralSum[prevDstIdx];
      integralSq[dstIdx] = rowSqSum + integralSq[prevDstIdx];
    }
  }

  // O(1) Region Stats Helper using padded integral coordinates
  function getRegionStats(x0, y0, x1, y1) {
    const rx0 = Math.max(0, x0);
    const ry0 = Math.max(0, y0);
    const rx1 = Math.min(width - 1, x1);
    const ry1 = Math.min(height - 1, y1);

    const count = (rx1 - rx0 + 1) * (ry1 - ry0 + 1);
    if (count <= 0) return { mean: 0, stdDev: 0 };

    const x0_p = rx0;
    const y0_p = ry0;
    const x1_p = rx1 + 1;
    const y1_p = ry1 + 1;

    const idxD = y1_p * intWidth + x1_p;
    const idxB = y0_p * intWidth + x1_p;
    const idxC = y1_p * intWidth + x0_p;
    const idxA = y0_p * intWidth + x0_p;

    const sum = integralSum[idxD] - integralSum[idxB] - integralSum[idxC] + integralSum[idxA];
    const sumSq = integralSq[idxD] - integralSq[idxB] - integralSq[idxC] + integralSq[idxA];

    const mean = sum / count;
    const variance = (sumSq / count) - (mean * mean);
    const stdDev = Math.sqrt(Math.max(0, variance));

    return { mean, stdDev };
  }

  const halfBlock = Math.floor(blockSize / 2);

  // 4. Fast Uint32 view over ImageData buffer (Little-Endian: ABGR)
  const buf32 = new Uint32Array(data.buffer);
  const WHITE = 0xFFFFFFFF;
  const BLACK = 0xFF000000;

  for (let y = 0; y < height; y++) {
    const y0 = y - halfBlock;
    const y1 = y + halfBlock;
    const yOffset = y * width;

    for (let x = 0; x < width; x++) {
      const x0 = x - halfBlock;
      const x1 = x + halfBlock;
      const idx = yOffset + x;

      const { mean, stdDev } = getRegionStats(x0, y0, x1, y1);

      // Sauvola's Adaptive Threshold Formula:
      // T = mean * [1 + k * ((stdDev / R) - 1)]
      const threshold = mean * (1.0 + k * ((stdDev / R) - 1.0));

      buf32[idx] = gray[idx] >= threshold ? WHITE : BLACK;
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

function gaussianBlurGray(gray, width, height, radius) {
  const kernel = createGaussianKernel(radius);
  const temp = new Float32Array(gray.length);
  const output = new Float32Array(gray.length);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const yOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      let weightSum = 0;
      
      for (let k = -radius; k <= radius; k++) {
        const ix = Math.min(width - 1, Math.max(0, x + k));
        const weight = kernel[k + radius];
        acc += gray[yOffset + ix] * weight;
        weightSum += weight;
      }
      
      temp[yOffset + x] = acc / weightSum;
    }
  }

  // Vertical pass
  for (let y = 0; y < height; y++) {
    const yOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      let weightSum = 0;
      
      for (let k = -radius; k <= radius; k++) {
        const iy = Math.min(height - 1, Math.max(0, y + k));
        const weight = kernel[k + radius];
        acc += temp[iy * width + x] * weight;
        weightSum += weight;
      }
      
      output[yOffset + x] = acc / weightSum;
    }
  }

  return output;
}

function createGaussianKernel(radius) {
  const kernelSize = 2 * radius + 1;
  const sigma = radius / 2;
  const kernel = new Float32Array(kernelSize);
  let sum = 0;

  for (let i = 0; i < kernelSize; i++) {
    const x = i - radius;
    kernel[i] = Math.exp(-(x * x) / (2 * sigma * sigma));
    sum += kernel[i];
  }

  // Normalize
  for (let i = 0; i < kernel.length; i++) {
    kernel[i] /= sum;
  }

  return kernel;
}


    //function adaptiveHistogramEqualization(tileSize = 100, clipLimit = 35) {
    function adaptiveHistogramEqualization(tileSize = 130, clipLimit = 50) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      const width = canvas.width;
      const height = canvas.height;

      // Create Lightness matrix (HSL)
      const lightness = new Array(height).fill(0).map(() => new Array(width).fill(0));
      const hslData = new Array(height).fill(0).map(() => new Array(width).fill([0, 0, 0]));

      function rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        let h = 0, s = 0, l = (max + min) / 2;

        if (max !== min) {
          const d = max - min;
          s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
          switch (max) {
            case r: h = ((g - b) / d + (g < b ? 6 : 0)); break;
            case g: h = ((b - r) / d + 2); break;
            case b: h = ((r - g) / d + 4); break;
          }
          h /= 6;
        }
        return [h, s, l];
      }

      function hslToRgb(h, s, l) {
        let r, g, b;

        if (s === 0) {
          r = g = b = l; // achromatic
        } else {
          const hue2rgb = (p, q, t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
          };
          const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
          const p = 2 * l - q;
          r = hue2rgb(p, q, h + 1 / 3);
          g = hue2rgb(p, q, h);
          b = hue2rgb(p, q, h - 1 / 3);
        }

        return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
      }

      // Convert image to HSL and extract Lightness
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
          lightness[y][x] = Math.round(l * 255);
          hslData[y][x] = [h, s, l]; // store for later
        }
      }

      // CLAHE Functions
      function clipHistogram(hist, limit) {
        let excess = 0;
        for (let i = 0; i < 256; i++) {
          if (hist[i] > limit) {
            excess += hist[i] - limit;
            hist[i] = limit;
          }
        }
        const redistribute = excess / 256;
        for (let i = 0; i < 256; i++) {
          hist[i] += redistribute;
        }
        return hist;
      }

      function equalizeTileCLAHE(tile, clipLimit) {
        const hist = new Array(256).fill(0);
        for (let y = 0; y < tile.length; y++) {
          for (let x = 0; x < tile[0].length; x++) {
            hist[tile[y][x]]++;
          }
        }
        clipHistogram(hist, clipLimit);
        const cdf = hist.slice();
        for (let i = 1; i < 256; i++) {
          cdf[i] += cdf[i - 1];
        }
        const cdfMin = cdf.find(v => v > 0);
        const total = cdf[255];
        const lut = cdf.map(v => Math.round(((v - cdfMin) / (total - cdfMin)) * 255));
        return tile.map(row => row.map(val => lut[val]));
      }

      // Apply CLAHE tile-wise
      for (let tileY = 0; tileY < height; tileY += tileSize) {
        for (let tileX = 0; tileX < width; tileX += tileSize) {
          const tile = [];
          for (let y = 0; y < tileSize && (tileY + y) < height; y++) {
            tile[y] = [];
            for (let x = 0; x < tileSize && (tileX + x) < width; x++) {
              tile[y][x] = lightness[tileY + y][tileX + x];
            }
          }

          const equalized = equalizeTileCLAHE(tile, clipLimit);

          for (let y = 0; y < equalized.length; y++) {
            for (let x = 0; x < equalized[0].length; x++) {
              const newL = equalized[y][x] / 255;
              const [h, s] = hslData[tileY + y][tileX + x];
              const [r, g, b] = hslToRgb(h, s, newL);
              const idx = ((tileY + y) * width + (tileX + x)) * 4;
              data[idx] = r;
              data[idx + 1] = g;
              data[idx + 2] = b;
            }
          }
        }
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function adaptiveHistogramEqualizationReinhard(tileSize = 100, baseClipLimit = 35, useToneCurve = true) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      const width = canvas.width;
      const height = canvas.height;

      const lightness = new Array(height).fill(0).map(() => new Array(width).fill(0));
      const hslData = new Array(height).fill(0).map(() => new Array(width).fill([0, 0, 0]));

      function rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        let h = 0, s = 0, l = (max + min) / 2;

        if (max !== min) {
          const d = max - min;
          s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
          switch (max) {
            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
            case g: h = (b - r) / d + 2; break;
            case b: h = (r - g) / d + 4; break;
          }
          h /= 6;
        }
        return [h, s, l];
      }

      function hslToRgb(h, s, l) {
        let r, g, b;
        if (s === 0) {
          r = g = b = l;
        } else {
          const hue2rgb = (p, q, t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
          };
          const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
          const p = 2 * l - q;
          r = hue2rgb(p, q, h + 1 / 3);
          g = hue2rgb(p, q, h);
          b = hue2rgb(p, q, h - 1 / 3);
        }
        return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
      }

      function clipHistogram(hist, limit) {
        let excess = 0;
        for (let i = 0; i < 256; i++) {
          if (hist[i] > limit) {
            excess += hist[i] - limit;
            hist[i] = limit;
          }
        }
        const redistribute = excess / 256;
        for (let i = 0; i < 256; i++) {
          hist[i] += redistribute;
        }
        return hist;
      }

      function equalizeTileCLAHE(tile, clipLimit) {
        const hist = new Array(256).fill(0);
        for (let y = 0; y < tile.length; y++) {
          for (let x = 0; x < tile[0].length; x++) {
            hist[tile[y][x]]++;
          }
        }
        clipHistogram(hist, clipLimit);
        const cdf = hist.slice();
        for (let i = 1; i < 256; i++) {
          cdf[i] += cdf[i - 1];
        }
        const cdfMin = cdf.find(v => v > 0);
        const total = cdf[255];
        const lut = cdf.map(v => Math.round(((v - cdfMin) / (total - cdfMin)) * 255));
        return tile.map(row => row.map(val => lut[val]));
      }

      function computeLocalContrast(tile) {
        let min = 255, max = 0;
        for (const row of tile) {
          for (const val of row) {
            if (val < min) min = val;
            if (val > max) max = val;
          }
        }
        return max - min;
      }

      function applyToneCurve(l) {
        const x = l / 255;
        const y = 0.5 * (Math.sin(Math.PI * (x - 0.5)) + 1); // S-curve
        return Math.round(y * 255);
      }

      // Convert image to HSL and extract Lightness
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
          lightness[y][x] = Math.round(l * 255);
          hslData[y][x] = [h, s, l];
        }
      }

      // Process tiles with adaptive CLAHE
      for (let tileY = 0; tileY < height; tileY += tileSize) {
        for (let tileX = 0; tileX < width; tileX += tileSize) {
          const tile = [];
          for (let y = 0; y < tileSize && (tileY + y) < height; y++) {
            tile[y] = [];
            for (let x = 0; x < tileSize && (tileX + x) < width; x++) {
              tile[y][x] = lightness[tileY + y][tileX + x];
            }
          }

          const contrast = computeLocalContrast(tile);
          const adaptiveClip = Math.max(baseClipLimit * (contrast / 128), 5);
          const equalized = equalizeTileCLAHE(tile, adaptiveClip);

          for (let y = 0; y < equalized.length; y++) {
            for (let x = 0; x < equalized[0].length; x++) {
              let newL = equalized[y][x];
              if (useToneCurve) {
                newL = applyToneCurve(newL);
              }
              newL /= 255;
              const [h, s] = hslData[tileY + y][tileX + x];
              const [r, g, b] = hslToRgb(h, s, newL);
              const idx = ((tileY + y) * width + (tileX + x)) * 4;
              data[idx] = r;
              data[idx + 1] = g;
              data[idx + 2] = b;
            }
          }
        }
      }

      ctx.putImageData(imageData, 0, 0);
    }


    function dualGammaCLAHE(tileSize = 64, clipLimit = 40, gammaLow = 0.6, gammaHigh = 1.5) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const { width, height } = canvas;
      const imageData = ctx.getImageData(0, 0, width, height);
      const data = imageData.data;

      const lightness = Array.from({ length: height }, () => new Array(width));
      const hslData = Array.from({ length: height }, () => new Array(width));

      function rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        let h = 0, s = 0, l = (max + min) / 2;
        if (max !== min) {
          const d = max - min;
          s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
          switch (max) {
            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
            case g: h = (b - r) / d + 2; break;
            case b: h = (r - g) / d + 4; break;
          }
          h /= 6;
        }
        return [h, s, l];
      }

      function hslToRgb(h, s, l) {
        const hue2rgb = (p, q, t) => {
          if (t < 0) t += 1;
          if (t > 1) t -= 1;
          if (t < 1 / 6) return p + (q - p) * 6 * t;
          if (t < 1 / 2) return q;
          if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
          return p;
        };
        let r, g, b;
        if (s === 0) r = g = b = l;
        else {
          const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
          const p = 2 * l - q;
          r = hue2rgb(p, q, h + 1 / 3);
          g = hue2rgb(p, q, h);
          b = hue2rgb(p, q, h - 1 / 3);
        }
        return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
      }

      // Extract lightness and cache HSL
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = (y * width + x) * 4;
          const [h, s, l] = rgbToHsl(data[idx], data[idx + 1], data[idx + 2]);
          hslData[y][x] = [h, s];
          lightness[y][x] = Math.round(l * 255);
        }
      }

      function clipHistogram(hist, limit) {
        let excess = 0;
        for (let i = 0; i < 256; i++) {
          if (hist[i] > limit) {
            excess += hist[i] - limit;
            hist[i] = limit;
          }
        }
        const increment = excess / 256;
        for (let i = 0; i < 256; i++) {
          hist[i] += increment;
        }
        return hist;
      }

      function computeCDF(tile, clipLimit) {
        const hist = new Array(256).fill(0);
        for (let y = 0; y < tile.length; y++) {
          for (let x = 0; x < tile[0].length; x++) {
            hist[tile[y][x]]++;
          }
        }
        clipHistogram(hist, clipLimit);
        const cdf = hist.slice();
        for (let i = 1; i < 256; i++) cdf[i] += cdf[i - 1];
        const cdfMin = cdf.find(v => v > 0);
        const total = cdf[255];
        const lut = cdf.map(v => Math.round(((v - cdfMin) / (total - cdfMin)) * 255));
        return lut;
      }

      function gammaCorrect(lut, gamma) {
        const corrected = new Array(256);
        for (let i = 0; i < 256; i++) {
          const g = Math.pow(i / 255, gamma) * 255;
          corrected[i] = Math.min(255, Math.max(0, Math.round(g)));
        }
        return corrected.map(i => lut[i]);
      }

      const tilesX = Math.ceil(width / tileSize);
      const tilesY = Math.ceil(height / tileSize);
      const luts = Array.from({ length: tilesY }, () => new Array(tilesX));

      for (let ty = 0; ty < tilesY; ty++) {
        for (let tx = 0; tx < tilesX; tx++) {
          const tile = [];
          for (let y = 0; y < tileSize && (ty * tileSize + y) < height; y++) {
            tile[y] = [];
            for (let x = 0; x < tileSize && (tx * tileSize + x) < width; x++) {
              tile[y][x] = lightness[ty * tileSize + y][tx * tileSize + x];
            }
          }
          const lut = computeCDF(tile, clipLimit);
          const low = gammaCorrect(lut, gammaLow);
          const high = gammaCorrect(lut, gammaHigh);
          luts[ty][tx] = { low, high };
        }
      }

      for (let y = 0; y < height; y++) {
        const ty = Math.floor(y / tileSize);
        const dy = (y % tileSize) / tileSize;
        for (let x = 0; x < width; x++) {
          const tx = Math.floor(x / tileSize);
          const dx = (x % tileSize) / tileSize;

          const l = lightness[y][x];
          const blendRatio = l / 255;

          function getLut(type, i, j) {
            const tY = Math.min(Math.max(j, 0), tilesY - 1);
            const tX = Math.min(Math.max(i, 0), tilesX - 1);
            return luts[tY][tX][type][l];
          }

          const ll = getLut("low", tx, ty);
          const lr = getLut("low", tx + 1, ty);
          const ul = getLut("low", tx, ty + 1);
          const ur = getLut("low", tx + 1, ty + 1);
          const lowVal = (1 - dx) * (1 - dy) * ll + dx * (1 - dy) * lr + (1 - dx) * dy * ul + dx * dy * ur;

          const hl = getLut("high", tx, ty);
          const hr = getLut("high", tx + 1, ty);
          const hu = getLut("high", tx, ty + 1);
          const hd = getLut("high", tx + 1, ty + 1);
          const highVal = (1 - dx) * (1 - dy) * hl + dx * (1 - dy) * hr + (1 - dx) * dy * hu + dx * dy * hd;

          // 🔄 Blend gamma-corrected values based on original lightness
          const finalL = Math.round((1 - blendRatio) * lowVal + blendRatio * highVal);
          const normL = Math.min(1, Math.max(0, finalL / 255));

          const [h, s] = hslData[y][x];
          const [r, g, b] = hslToRgb(h, s, normL);

          const idx = (y * width + x) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
        }
      }

      ctx.putImageData(imageData, 0, 0);
    }


    document.querySelector('#textlayerdisplay').addEventListener("click", function () {
      document.querySelectorAll('.text-layer').forEach(function (e) {
        e.style.display = e.style.display === "none" ? "block" : "none";
      });

    })

    function openWhatsApp() {
    const elementText = document.querySelector('#output').innerText || "";

    // Regex to match Pakistani mobile formats (03XX-XXXXXXX, +92 3XX XXXXXXX, etc.)
    const regex = /(?:\+92|0)?3\d{2}[\s\-]?\d{7}/;
    const match = elementText.match(regex);

    if (match) {
        let phoneNumber = match[0];

        // Format to international standard (923XXXXXXXXX)
        if (phoneNumber.startsWith("0")) {
            phoneNumber = "92" + phoneNumber.substring(1);
        } else if (phoneNumber.startsWith("+")) {
            phoneNumber = phoneNumber.replace("+", "");
        }
        
        // Remove remaining spaces or dashes
        phoneNumber = phoneNumber.replace(/\D/g, '');

        const message = encodeURIComponent("Tanveer Studio!"); 

        // Choose scheme based on your environment (or use app protocol with web fallback)
        // If you are strictly inside a Microsoft WinUI/WebView2 app where whatsapp:// is guaranteed to work:
        const whatsappAppUrl = `whatsapp://send?phone=${phoneNumber}&text=${message}`;                
        window.open(whatsappAppUrl, '_blank');        
    } else {
        alert("Please enter a valid phone number.");
    }
}
    function openWhatsAppWeb() {
    const elementText = document.querySelector('#output')?.innerText || "";
    const regex = /(?:\+92|0)?3\d{2}[\s\-]?\d{7}/;
    const match = elementText.match(regex);

    if (match) {
        let phoneNumber = match[0];

        // Format to international standard (923XXXXXXXXX)
        if (phoneNumber.startsWith("0")) {
            phoneNumber = "92" + phoneNumber.substring(1);
        } else if (phoneNumber.startsWith("+")) {
            phoneNumber = phoneNumber.replace("+", "");
        }
        
        // Remove any remaining non-digit characters (spaces/dashes) and ensure 92 prefix
        phoneNumber = phoneNumber.replace(/\D/g, '');
        if (phoneNumber.startsWith("3")) {
            phoneNumber = "92" + phoneNumber;
        }

        const rawMessage = "Aoa!";
        const encodedMessage = encodeURIComponent(rawMessage);
        const fallbackUrl = `https://web.whatsapp.com/send/?phone=${phoneNumber}&text=${encodedMessage}&type=phone_number&app_absent=0`;

        // Search for an already open web.whatsapp.com tab
        chrome.tabs.query({ url: "https://web.whatsapp.com/*" }, (tabs) => {
            if (tabs && tabs.length > 0) {
                const existingTab = tabs[0];

                // Bring the tab and its window into focus
                chrome.tabs.update(existingTab.id, { active: true });
                chrome.windows.update(existingTab.windowId, { focused: true });

                // Inject a script into WhatsApp Web's body to create, click, and remove the link
                chrome.scripting.executeScript({
                    target: { tabId: existingTab.id },
                    func: (phone, text) => {
                        const link = document.createElement('a');
                        // WhatsApp Web's internal router intercepts api.whatsapp.com links without a page reload
                        link.href = `https://api.whatsapp.com/send?phone=${phone}&text=${text}`;
                        link.style.display = 'none';
                        
                        document.body.appendChild(link);
                        link.click();
                        document.body.removeChild(link);
                    },
                    args: [phoneNumber, encodedMessage]
                });
            } else {
                // If no WhatsApp tab is open, open a new one normally
                chrome.tabs.create({ url: fallbackUrl });
            }
        });

    } else {
        alert("Please enter a valid phone number.");
    }
}

    document.getElementById('ManualdoublesideWithBlanks').addEventListener('click', async () => {
      const combinedPdfDoc = await PDFLib.PDFDocument.create();

      const A4_WIDTH = 595.28;
      const A4_HEIGHT = 841.89;

      for (const fileObj of fileListPdf) {
        const file = fileObj.file;

        if (file.type === 'application/pdf') {
          const pdfBytes = await file.arrayBuffer();
          const existingPdf = await PDFLib.PDFDocument.load(pdfBytes);
          let pageCount = existingPdf.getPageCount();

          // Copy all pages into combined PDF
          const copiedPages = await combinedPdfDoc.copyPages(existingPdf, existingPdf.getPageIndices());
          copiedPages.forEach(page => combinedPdfDoc.addPage(page));

          // If page count is odd, add a blank page
          if (pageCount % 2 === 1) {
            combinedPdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);
          }
        }
      }

      // After all PDFs combined and blank pages added:
      const totalPages = combinedPdfDoc.getPageCount();
      const pageIndices = [...Array(totalPages).keys()]; // [0, 1, 2, ..., totalPages - 1]

      const oddIndices = pageIndices.filter(i => i % 2 === 0);
      const evenIndices = pageIndices.filter(i => i % 2 === 1).reverse();

      // Create separate docs for odd and even
      const oddPdfDoc = await PDFLib.PDFDocument.create();
      const evenPdfDoc = await PDFLib.PDFDocument.create();

      const copiedOddPages = await oddPdfDoc.copyPages(combinedPdfDoc, oddIndices);
      copiedOddPages.forEach(page => oddPdfDoc.addPage(page));

      const copiedEvenPages = await evenPdfDoc.copyPages(combinedPdfDoc, evenIndices);
      copiedEvenPages.forEach(page => evenPdfDoc.addPage(page));

      // Download odd pages
      if (oddPdfDoc.getPageCount() > 0) {
        const oddBytes = await oddPdfDoc.save();
        const oddBlob = new Blob([oddBytes], { type: 'application/pdf' });
        const oddLink = document.createElement('a');
        oddLink.href = URL.createObjectURL(oddBlob);
        oddLink.download = 'odd_pages_with_blanks.pdf';
        oddLink.click();
      }

      // Download even pages
      if (evenPdfDoc.getPageCount() > 0) {
        const evenBytes = await evenPdfDoc.save();
        const evenBlob = new Blob([evenBytes], { type: 'application/pdf' });
        const evenLink = document.createElement('a');
        evenLink.href = URL.createObjectURL(evenBlob);
        evenLink.download = 'even_pages_reversed.pdf';
        evenLink.click();
      }
    });


    document.getElementById('ManualBookletWithBlanks').addEventListener('click', async () => {
      const A4_WIDTH = 595.28;
      const A4_HEIGHT = 841.89;

      const combinedPdfDoc = await PDFLib.PDFDocument.create();

      // 1. Combine all PDFs and add blank page if needed
      for (const fileObj of fileListPdf) {
        const file = fileObj.file;
        if (file.type === 'application/pdf') {
          const pdfBytes = await file.arrayBuffer();
          const loadedPdf = await PDFLib.PDFDocument.load(pdfBytes);
          const copiedPages = await combinedPdfDoc.copyPages(loadedPdf, loadedPdf.getPageIndices());
          copiedPages.forEach(p => combinedPdfDoc.addPage(p));

          // Add blank page if original PDF has odd number of pages
          if (loadedPdf.getPageCount() % 2 === 1) {
            combinedPdfDoc.addPage();
          }
        }
      }

      // 2. Pad to multiple of 4
      while (combinedPdfDoc.getPageCount() % 4 !== 0) {
        combinedPdfDoc.addPage();
      }

      const totalPages = combinedPdfDoc.getPageCount();
      const pageOrder = [];

      // 3. Build booklet page order: [last, first], [second, second-last], ...
      let left = 0;
      let right = totalPages - 1;

      while (left < right) {
        pageOrder.push([right, left]);   // front of sheet
        left++;
        right--;

        if (left < right) {
          pageOrder.push([left, right]); // back of sheet
          left++;
          right--;
        }
      }

      // 4. Create final booklet PDF
      const bookletPdf = await PDFLib.PDFDocument.create();

      for (const pair of pageOrder) {
        const [index1, index2] = pair;

        if (
          index1 >= 0 && index1 < totalPages &&
          index2 >= 0 && index2 < totalPages &&
          index1 !== index2
        ) {
          const copied = await bookletPdf.copyPages(combinedPdfDoc, [index1, index2]);
          const [page1, page2] = copied;

          const sheet = bookletPdf.addPage([A4_HEIGHT, A4_WIDTH]); // A4 Landscape

          // Left: page1
          sheet.drawPage(page1, {
            x: 0,
            y: 0,
            width: A4_WIDTH,
            height: A4_HEIGHT,
          });

          // Right: page2
          sheet.drawPage(page2, {
            x: A4_WIDTH,
            y: 0,
            width: A4_WIDTH,
            height: A4_HEIGHT,
          });
        }
      }

      // 5. Download the final booklet
      const finalBytes = await bookletPdf.save();
      const blob = new Blob([finalBytes], { type: 'application/pdf' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'booklet.pdf';
      link.click();
    });

    document.querySelector('#togglesvg').addEventListener("click", function () {
      const parent = document.querySelector('#svg-container');

      // Toggle between empty and "0 auto"
      if (parent.style.display === "none") {
        parent.style.display = "block"; // center horizontally    
      } else {
        parent.style.display = "none"; // reset to default
      }
    });

    async function generatePortraitPDF() {
      const { PDFDocument } = PDFLib;

      const pdfDoc = await PDFDocument.create();

      const pageWidth = 595;  // A4 Portrait width (points)
      const pageHeight = 842; // A4 Portrait height (points)

      const cols = 2;
      const rows = 4;
      const imagesPerPage = cols * rows;

      const cellWidth = pageWidth / cols;
      const cellHeight = pageHeight / rows;
      const padding = 10;

      //const images = Array.from(document.querySelectorAll("img"));

      let images = Array.from(document.querySelectorAll('.selected'));

      if (images.length === 0) {
        images = Array.from(document.querySelectorAll('img'));
      }

      images.forEach(img => {
        img.classList.remove('selected');
        img.style.outline = '';
      });

      for (let i = 0; i < images.length; i += imagesPerPage) {
        const page = pdfDoc.addPage([pageWidth, pageHeight]);
        const chunk = images.slice(i, i + imagesPerPage);

        for (let j = 0; j < chunk.length; j++) {
          const img = chunk[j];
          const base64 = img.src;

          const imgBytes = await fetch(base64).then(res => res.arrayBuffer());

          const embeddedImg = base64.startsWith("data:image/png")
            ? await pdfDoc.embedPng(imgBytes)
            : await pdfDoc.embedJpg(imgBytes);

          // Scale image to fit within the cell with padding
          const scale = Math.min(
            (cellWidth - padding * 2) / embeddedImg.width,
            (cellHeight - padding * 2) / embeddedImg.height
          );

          const drawWidth = embeddedImg.width * scale;
          const drawHeight = embeddedImg.height * scale;

          const col = j % cols;
          const row = Math.floor(j / cols);

          const x = col * cellWidth + (cellWidth - drawWidth) / 2;
          const y = pageHeight - ((row + 1) * cellHeight) + (cellHeight - drawHeight) / 2;

          page.drawImage(embeddedImg, {
            x,
            y,
            width: drawWidth,
            height: drawHeight,
          });
        }
      }

      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);

      const a = document.createElement("a");
      a.href = url;
      a.download = "portrait_id_cards.pdf";
      a.click();
    }

    function openMepcobill() {      
    let refno = document.getElementById("output").innerText.trim();        

    if (/^(\d{14}|\d{2}\s\d{5}\s\d{7})$/.test(refno)) {
        // Remove all whitespace characters before encoding
        let cleanRefno = refno.replace(/\s+/g, '');

        // Create a form dynamically
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = `https://bill.pitc.com.pk/gbill.aspx?refno=${encodeURIComponent(cleanRefno)}`;
        form.target = '_blank'; // Open in a new tab

        // Add to body and submit
        document.body.appendChild(form);
        form.submit();

        // Clean up
        document.body.removeChild(form);
    }
};

function openGasbill() {      
    let refno = document.getElementById("output").innerText.trim();        

    if (/^(\d{11})$/.test(refno)) {        
        window.open(`https://www.sngpl.com.pk/login.jsp?mdids=85&consumer=${encodeURIComponent(refno)}`, '_blank');        
    }
}

    
    function gradientShadowRemovalWithGuidedFilter(canvas = document.querySelector("canvas")) {
      if (!canvas) {
        console.error("Canvas element not found.");
        return;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        console.error("2D context not available.");
        return;
      }

      const width = canvas.width;
      const height = canvas.height;
      const imageData = ctx.getImageData(0, 0, width, height);
      const data = imageData.data;

      // Convert RGB imageData to grayscale luminance (0..1)
      function rgbToGray(data) {
        const gray = new Float32Array(data.length / 4);
        for (let i = 0; i < gray.length; i++) {
          const r = data[i * 4];
          const g = data[i * 4 + 1];
          const b = data[i * 4 + 2];
          // luminance with Rec.709 weights
          gray[i] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        }
        return gray;
      }

      // Box filter using integral image for fast mean computation
      function boxFilter(img, w, h, r) {
        const result = new Float32Array(img.length);
        const integral = new Float32Array((w + 1) * (h + 1));

        for (let y = 0; y <= h; y++) {
          for (let x = 0; x <= w; x++) {
            const idx = y * (w + 1) + x;
            if (x === 0 || y === 0) {
              integral[idx] = 0;
            } else {
              integral[idx] =
                img[(y - 1) * w + (x - 1)] +
                integral[idx - 1] +
                integral[idx - (w + 1)] -
                integral[idx - (w + 2)];
            }
          }
        }

        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const x1 = Math.max(x - r, 0);
            const x2 = Math.min(x + r, w - 1);
            const y1 = Math.max(y - r, 0);
            const y2 = Math.min(y + r, h - 1);

            const count = (x2 - x1 + 1) * (y2 - y1 + 1);

            const A = integral[y1 * (w + 1) + x1];
            const B = integral[y1 * (w + 1) + (x2 + 1)];
            const C = integral[(y2 + 1) * (w + 1) + x1];
            const D = integral[(y2 + 1) * (w + 1) + (x2 + 1)];

            result[y * w + x] = (D - B - C + A) / count;
          }
        }

        return result;
      }

      // Guided filter for grayscale image
      function guidedFilter(I, p, w, h, r, eps) {
        const N = boxFilter(new Float32Array(w * h).fill(1), w, h, r);

        const mean_I = boxFilter(I, w, h, r);
        const mean_p = boxFilter(p, w, h, r);

        const mean_Ip = boxFilter(
          Float32Array.from(I.map((v, i) => v * p[i])),
          w,
          h,
          r
        );

        const cov_Ip = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++) {
          cov_Ip[i] = mean_Ip[i] - mean_I[i] * mean_p[i];
        }

        const mean_II = boxFilter(Float32Array.from(I.map((v) => v * v)), w, h, r);

        const var_I = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++) {
          var_I[i] = mean_II[i] - mean_I[i] * mean_I[i];
        }

        const a = new Float32Array(w * h);
        const b = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++) {
          a[i] = cov_Ip[i] / (var_I[i] + eps);
          b[i] = mean_p[i] - a[i] * mean_I[i];
        }

        const mean_a = boxFilter(a, w, h, r);
        const mean_b = boxFilter(b, w, h, r);

        const q = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++) {
          q[i] = mean_a[i] * I[i] + mean_b[i];
        }

        return q;
      }

      // Apply illumination correction: multiply original color channels by 1 / illumination
      function applyIlluminationCorrection(data, illumination) {
        const corrected = new Uint8ClampedArray(data.length);
        for (let i = 0; i < illumination.length; i++) {
          const I = illumination[i];
          const eps = 1e-4;
          const ratio = I > eps ? Math.min(1.0 / I, 5) : 1.0;

          corrected[i * 4] = Math.min(data[i * 4] * ratio, 255);
          corrected[i * 4 + 1] = Math.min(data[i * 4 + 1] * ratio, 255);
          corrected[i * 4 + 2] = Math.min(data[i * 4 + 2] * ratio, 255);
          corrected[i * 4 + 3] = data[i * 4 + 3];
        }
        return corrected;
      }

      // Main process:
      // 1. Grayscale conversion for illumination estimation
      const gray = rgbToGray(data);

      // 2. Guided filter parameters: radius & epsilon — adjust as needed
      const radius = 15;
      const epsilon = 0.01;

      // 3. Estimate illumination with guided filter (self-guided)
      const illumination = guidedFilter(gray, gray, width, height, radius, epsilon);

      // 4. Apply illumination correction for shadow removal
      const corrected = applyIlluminationCorrection(data, illumination);

      // 5. Write back corrected pixels to canvas
      for (let i = 0; i < data.length; i++) {
        data[i] = corrected[i];
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function intelligentEdgeAwareThresholding(radius = 1.0, baseBlockSize = 15, C = 10) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const width = canvas.width;
      const height = canvas.height;

      const imageData = ctx.getImageData(0, 0, width, height);
      const original = new Uint8ClampedArray(imageData.data);
      const blurred = gaussianBlur(original, width, height, radius); // You must implement or import this

      const pixelCount = width * height;
      const gray = new Float32Array(pixelCount);
      const grayBlur = new Float32Array(pixelCount);
      const edgeMagnitude = new Float32Array(pixelCount);

      // Convert to grayscale & compute high-pass edges
      for (let i = 0; i < pixelCount; i++) {
        const r1 = original[i * 4], g1 = original[i * 4 + 1], b1 = original[i * 4 + 2];
        const r2 = blurred[i * 4], g2 = blurred[i * 4 + 1], b2 = blurred[i * 4 + 2];

        const gray1 = 0.299 * r1 + 0.587 * g1 + 0.114 * b1;
        const gray2 = 0.299 * r2 + 0.587 * g2 + 0.114 * b2;

        gray[i] = gray1;
        grayBlur[i] = gray2;
        edgeMagnitude[i] = Math.abs(gray1 - gray2); // simple high-pass
      }

      // Normalize edgeMagnitude to [0, 1]
      const maxEdge = edgeMagnitude.reduce((max, val) => Math.max(max, val), -Infinity) || 1e-5;
      for (let i = 0; i < pixelCount; i++) {
        edgeMagnitude[i] /= maxEdge;
      }

      // Build integral image of grayscale
      const integral = new Float32Array(pixelCount);
      for (let y = 0; y < height; y++) {
        let rowSum = 0;
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;
          rowSum += gray[idx];
          integral[idx] = rowSum + (y > 0 ? integral[(y - 1) * width + x] : 0);
        }
      }

      // Helper to get sum from integral image
      function getRegionSum(x0, y0, x1, y1) {
        x0 = Math.max(0, x0);
        y0 = Math.max(0, y0);
        x1 = Math.min(width - 1, x1);
        y1 = Math.min(height - 1, y1);

        const A = (y0 > 0 && x0 > 0) ? integral[(y0 - 1) * width + (x0 - 1)] : 0;
        const B = (y0 > 0) ? integral[(y0 - 1) * width + x1] : 0;
        const C = (x0 > 0) ? integral[y1 * width + (x0 - 1)] : 0;
        const D = integral[y1 * width + x1];

        return D - B - C + A;
      }

      // Apply adaptive thresholding with edge-aware scaling
      const minBlockSize = 5;
      const maxBlockSize = baseBlockSize;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;
          const edgeStrength = edgeMagnitude[idx];

          // Interpolate block size: strong edge → small block; weak edge → large block
          const effectiveBlockSize = Math.round(
            maxBlockSize - edgeStrength * (maxBlockSize - minBlockSize)
          );

          const halfBlock = Math.floor(effectiveBlockSize / 2);
          const x0 = x - halfBlock;
          const y0 = y - halfBlock;
          const x1 = x + halfBlock;
          const y1 = y + halfBlock;

          const regionWidth = x1 - x0 + 1;
          const regionHeight = y1 - y0 + 1;
          const count = regionWidth * regionHeight;

          const regionSum = getRegionSum(x0, y0, x1, y1);
          const localMean = regionSum / count;

          const threshold = localMean - C;
          const value = gray[idx] >= threshold ? 255 : 0;

          const offset = idx * 4;
          imageData.data[offset] = imageData.data[offset + 1] = imageData.data[offset + 2] = value;
          imageData.data[offset + 3] = 255;
        }
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function edgeAwareAdaptiveThresholdingSobel(baseBlockSize = 15, C = 10) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const width = canvas.width;
      const height = canvas.height;

      const imageData = ctx.getImageData(0, 0, width, height);
      const original = new Uint8ClampedArray(imageData.data);
      const pixelCount = width * height;

      const gray = new Float32Array(pixelCount);
      const edgeMagnitude = new Float32Array(pixelCount);

      // Convert to grayscale
      for (let i = 0; i < pixelCount; i++) {
        const r = original[i * 4];
        const g = original[i * 4 + 1];
        const b = original[i * 4 + 2];
        gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      }

      // Compute Sobel edge magnitude
      function getPixel(x, y) {
        x = Math.max(0, Math.min(width - 1, x));
        y = Math.max(0, Math.min(height - 1, y));
        return gray[y * width + x];
      }

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const gx =
            -1 * getPixel(x - 1, y - 1) + 1 * getPixel(x + 1, y - 1) +
            -2 * getPixel(x - 1, y) + 2 * getPixel(x + 1, y) +
            -1 * getPixel(x - 1, y + 1) + 1 * getPixel(x + 1, y + 1);

          const gy =
            -1 * getPixel(x - 1, y - 1) + -2 * getPixel(x, y - 1) + -1 * getPixel(x + 1, y - 1) +
            1 * getPixel(x - 1, y + 1) + 2 * getPixel(x, y + 1) + 1 * getPixel(x + 1, y + 1);

          const magnitude = Math.sqrt(gx * gx + gy * gy);
          edgeMagnitude[y * width + x] = magnitude;
        }
      }

      // Normalize edgeMagnitude to [0, 1]
      const maxEdge = edgeMagnitude.reduce((max, val) => Math.max(max, val), -Infinity) || 1e-5;
      for (let i = 0; i < pixelCount; i++) {
        edgeMagnitude[i] /= maxEdge;
      }

      // Build integral image of grayscale for fast mean calculation
      const integral = new Float32Array(pixelCount);
      for (let y = 0; y < height; y++) {
        let rowSum = 0;
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;
          rowSum += gray[idx];
          integral[idx] = rowSum + (y > 0 ? integral[(y - 1) * width + x] : 0);
        }
      }

      function getRegionSum(x0, y0, x1, y1) {
        x0 = Math.max(0, x0);
        y0 = Math.max(0, y0);
        x1 = Math.min(width - 1, x1);
        y1 = Math.min(height - 1, y1);

        const A = (y0 > 0 && x0 > 0) ? integral[(y0 - 1) * width + (x0 - 1)] : 0;
        const B = (y0 > 0) ? integral[(y0 - 1) * width + x1] : 0;
        const C = (x0 > 0) ? integral[y1 * width + (x0 - 1)] : 0;
        const D = integral[y1 * width + x1];

        return D - B - C + A;
      }

      // Apply edge-aware adaptive thresholding
      const minBlockSize = 5;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;
          const edgeStrength = edgeMagnitude[idx];

          // Stronger edge = smaller block size
          const effectiveBlockSize = Math.round(
            baseBlockSize - edgeStrength * (baseBlockSize - minBlockSize)
          );
          const halfBlock = Math.floor(effectiveBlockSize / 2);

          const x0 = x - halfBlock;
          const y0 = y - halfBlock;
          const x1 = x + halfBlock;
          const y1 = y + halfBlock;

          const regionWidth = x1 - x0 + 1;
          const regionHeight = y1 - y0 + 1;
          const count = regionWidth * regionHeight;

          const regionSum = getRegionSum(x0, y0, x1, y1);
          const localMean = regionSum / count;

          const threshold = localMean - C;
          const value = gray[idx] >= threshold ? 255 : 0;

          const offset = idx * 4;
          imageData.data[offset + 0] = value;
          imageData.data[offset + 1] = value;
          imageData.data[offset + 2] = value;
          imageData.data[offset + 3] = 255;
        }
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function edgeAwareAdaptiveThresholdingColorPreserved(baseBlockSize = 15, C = 10) {
      const canvas = document.querySelector("canvas");
      const ctx = canvas.getContext("2d");
      const width = canvas.width;
      const height = canvas.height;

      const imageData = ctx.getImageData(0, 0, width, height);
      const original = new Uint8ClampedArray(imageData.data);
      const pixelCount = width * height;

      const gray = new Float32Array(pixelCount);
      const edgeMagnitude = new Float32Array(pixelCount);

      // Convert to grayscale
      for (let i = 0; i < pixelCount; i++) {
        const r = original[i * 4];
        const g = original[i * 4 + 1];
        const b = original[i * 4 + 2];
        gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      }

      // Compute Sobel edge magnitude
      function getPixel(x, y) {
        x = Math.max(0, Math.min(width - 1, x));
        y = Math.max(0, Math.min(height - 1, y));
        return gray[y * width + x];
      }

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const gx =
            -1 * getPixel(x - 1, y - 1) + 1 * getPixel(x + 1, y - 1) +
            -2 * getPixel(x - 1, y) + 2 * getPixel(x + 1, y) +
            -1 * getPixel(x - 1, y + 1) + 1 * getPixel(x + 1, y + 1);

          const gy =
            -1 * getPixel(x - 1, y - 1) + -2 * getPixel(x, y - 1) + -1 * getPixel(x + 1, y - 1) +
            1 * getPixel(x - 1, y + 1) + 2 * getPixel(x, y + 1) + 1 * getPixel(x + 1, y + 1);

          const magnitude = Math.sqrt(gx * gx + gy * gy);
          edgeMagnitude[y * width + x] = magnitude;
        }
      }

      // Normalize edgeMagnitude to [0, 1]
      const maxEdge = edgeMagnitude.reduce((max, val) => Math.max(max, val), -Infinity) || 1e-5;
      for (let i = 0; i < pixelCount; i++) {
        edgeMagnitude[i] /= maxEdge;
      }

      // Build integral image of grayscale
      const integral = new Float32Array(pixelCount);
      for (let y = 0; y < height; y++) {
        let rowSum = 0;
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;
          rowSum += gray[idx];
          integral[idx] = rowSum + (y > 0 ? integral[(y - 1) * width + x] : 0);
        }
      }

      function getRegionSum(x0, y0, x1, y1) {
        x0 = Math.max(0, x0);
        y0 = Math.max(0, y0);
        x1 = Math.min(width - 1, x1);
        y1 = Math.min(height - 1, y1);

        const A = (y0 > 0 && x0 > 0) ? integral[(y0 - 1) * width + (x0 - 1)] : 0;
        const B = (y0 > 0) ? integral[(y0 - 1) * width + x1] : 0;
        const C = (x0 > 0) ? integral[y1 * width + (x0 - 1)] : 0;
        const D = integral[y1 * width + x1];

        return D - B - C + A;
      }

      // Apply adaptive thresholding, preserving color
      const minBlockSize = 5;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;
          const edgeStrength = edgeMagnitude[idx];

          // Smaller window for sharper edges
          const effectiveBlockSize = Math.round(
            baseBlockSize - edgeStrength * (baseBlockSize - minBlockSize)
          );
          const halfBlock = Math.floor(effectiveBlockSize / 2);

          const x0 = x - halfBlock;
          const y0 = y - halfBlock;
          const x1 = x + halfBlock;
          const y1 = y + halfBlock;

          const regionWidth = x1 - x0 + 1;
          const regionHeight = y1 - y0 + 1;
          const count = regionWidth * regionHeight;

          const regionSum = getRegionSum(x0, y0, x1, y1);
          const localMean = regionSum / count;

          const threshold = localMean - C;
          const pixelGray = gray[idx];

          const offset = idx * 4;

          if (pixelGray >= threshold) {
            // Keep original color
            imageData.data[offset + 0] = original[offset + 0];
            imageData.data[offset + 1] = original[offset + 1];
            imageData.data[offset + 2] = original[offset + 2];
          } else {
            // Dim / mask color (or set to white/black)
            const dimFactor = 0.3;
            imageData.data[offset + 0] = original[offset + 0] * dimFactor;
            imageData.data[offset + 1] = original[offset + 1] * dimFactor;
            imageData.data[offset + 2] = original[offset + 2] * dimFactor;
          }

          imageData.data[offset + 3] = 255;
        }
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function autoTrimWhiteSpace(canvas = document.querySelector("canvas"), tolerance = 245, alphaThreshold = 10, minClusterSize = 50) {
  if (!canvas) {
    console.error("Canvas element not found.");
    return;
  }

  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // Step 1: Create binary mask of "non-white" pixels
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      const brightness = 0.299 * r + 0.587 * g + 0.114 * b;
      mask[y * width + x] = (a > alphaThreshold && brightness < tolerance) ? 1 : 0;
    }
  }

  // Step 2: Connected-component analysis (flood-fill)
  const visited = new Uint8Array(width * height);
  const clusters = [];

  function floodFill(sx, sy) {
    const stack = [[sx, sy]];
    const cluster = [];
    while (stack.length) {
      const [x, y] = stack.pop();
      const idx = y * width + x;
      if (visited[idx] || mask[idx] === 0) continue;
      visited[idx] = 1;
      cluster.push([x, y]);
      // Check neighbors
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
            const nidx = ny * width + nx;
            if (!visited[nidx] && mask[nidx]) stack.push([nx, ny]);
          }
        }
      }
    }
    return cluster;
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (mask[idx] && !visited[idx]) {
        const cluster = floodFill(x, y);
        if (cluster.length >= minClusterSize) clusters.push(cluster);
      }
    }
  }

  if (!clusters.length) {
    console.warn("No significant non-white content found.");
    return;
  }

  // Step 3: Find bounding box of all clusters combined
  let top = height, bottom = 0, left = width, right = 0;
  clusters.forEach(cluster => {
    cluster.forEach(([x, y]) => {
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      left = Math.min(left, x);
      right = Math.max(right, x);
    });
  });

  const trimmedWidth = right - left + 1;
  const trimmedHeight = bottom - top + 1;

  // Step 4: Trim using a temporary canvas
  const tempCanvas = document.createElement("canvas");
  const tempCtx = tempCanvas.getContext("2d");

  const current = images[currentImageIndex];
  tempCanvas.width = current.img.width;
  tempCanvas.height = current.img.height;
  tempCtx.drawImage(current.img, 0, 0);

  const trimmedData = tempCtx.getImageData(left, top, trimmedWidth, trimmedHeight);
  tempCanvas.width = trimmedWidth;
  tempCanvas.height = trimmedHeight;
  tempCtx.putImageData(trimmedData, 0, 0);

  const newImg = new Image();
  newImg.src = tempCanvas.toDataURL();
  newImg.onload = () => {
    images[currentImageIndex] = new ImageObject(newImg);
    loadCurrentImage();
  };
}


    function autoTrimblackSpace(canvas = document.querySelector("canvas")) {
      if (!canvas) {
        console.error("Canvas element not found.");
        return;
      }

      const ctx = canvas.getContext("2d");
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      let top = null, bottom = null, left = null, right = null;

      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const index = (y * canvas.width + x) * 4;
          const r = data[index];
          const g = data[index + 1];
          const b = data[index + 2];
          const a = data[index + 3];

          // Consider pixel "non-white" if it's not almost pure white (tolerance: 250+)
          if (!(r < 5 && g < 5 && b < 5 && a > 0)) {
            if (top === null || y < top) top = y;
            if (bottom === null || y > bottom) bottom = y;
            if (left === null || x < left) left = x;
            if (right === null || x > right) right = x;
          }
        }
      }

      if (top === null) {
        console.warn("No non-white content found. Skipping trim.");
        return;
      }

      const trimmedWidth = right - left + 1;
      const trimmedHeight = bottom - top + 1;

      const trimmedData = ctx.getImageData(left, top, trimmedWidth, trimmedHeight);

      // Resize canvas and draw the trimmed image
      //canvas.width = trimmedWidth;
      //canvas.height = trimmedHeight;
      //ctx.putImageData(trimmedData, 0, 0);

      // Step 1: Create a temporary canvas element in memory (not shown in the DOM)
      const tempcanvas = document.createElement('canvas');
      const tempctx = tempcanvas.getContext('2d');

      // Step 2: Get the current image
      const current = images[currentImageIndex];

      // Step 3: Set the tempcanvas size to match the image
      tempcanvas.width = current.img.width;
      tempcanvas.height = current.img.height;

      // Step 4: Draw the image onto the temporary canvas
      tempctx.drawImage(current.img, 0, 0);

      const trimmedDatatemp = tempctx.getImageData(left, top, trimmedWidth, trimmedHeight);

      tempcanvas.width = trimmedWidth;
      tempcanvas.height = trimmedHeight;
      tempctx.putImageData(trimmedDatatemp, 0, 0);


      // Create new image object with rotated image and updated points
      const newImg = new Image();
      newImg.src = tempcanvas.toDataURL();
      newImg.onload = () => {
        images[currentImageIndex] = new ImageObject(newImg);

        // pointsDrawn = true;  // Don’t auto-show the points
        loadCurrentImage();
      };
    }


    function googletranslate() {
      const text = document.querySelector('#output').innerText.trim();
      if (text) {
        const encodedText = encodeURIComponent(text);
        const url = `https://translate.google.com/?hl=en&sl=ur&tl=en&text=${encodedText}&op=translate`;
        window.open(url, '_blank'); // Opens in a new tab
      } else {
        const url = `https://translate.google.com/?hl=en&sl=ur&tl=en`;
        window.open(url, '_blank'); // Opens in a new tab
      }
    }
    function svgeditBtn() {
      // 1. Find the existing contenteditable element
const outputElement = document.getElementById('output');

if (outputElement) {
    // 2. Dynamically create and insert the preview container right after #output
    const previewContainer = document.createElement('div');
    previewContainer.id = 'preview-container';
    
    // Styling it so it's clearly separated (Adjust as needed for your UI)
    //previewContainer.style.marginTop = '20px';
    //previewContainer.style.padding = '15px';
    //previewContainer.style.border = '2px dashed #ccc';
    //previewContainer.style.minHeight = '100px';
    
    outputElement.parentNode.insertBefore(previewContainer, outputElement.nextSibling);

    // 3. The cleaning and rendering function
    const updatePreview = () => {
        // Using .innerText automatically strips away the browser's structural <div> and <br> elements 
        // generated by contenteditable, leaving you with just the raw code string.
        let cleanedCode = outputElement.innerText.trim();

        // Inject the cleaned code directly into the preview container to render it
        previewContainer.innerHTML = cleanedCode;
    };

    // 4. Listen for typing, pasting, and deleting inside the editor
    outputElement.addEventListener('input', updatePreview);

    // Run once on load just in case there is pre-existing content
    updatePreview();
}
    }

    document.getElementById('removetag').addEventListener("click", function () {
      document.querySelector('#svg-container').style.display = "block";

      document.querySelectorAll("[x='524']").forEach(e => e.parentElement.remove());
      document.querySelectorAll("[width='225px']").forEach(e => e.remove());

      document.querySelectorAll('h4').forEach(el => {
        if (el.textContent.trim() === 'Page 2') {
          if (el.nextElementSibling) {
            el.nextElementSibling.remove(); // remove sibling first
          }
          el.remove(); // then remove the <h4>
        }
      });

      document.querySelectorAll("[font-size='45px']").forEach(function (e) {
        e.remove();
      });

      generatefidaPDF();

      document.querySelectorAll("svg")[document.querySelectorAll("svg").length - 1].parentElement.style.height = "";
      document.querySelectorAll("svg")[document.querySelectorAll("svg").length - 1].removeAttribute("height");
      document.querySelectorAll("svg")[document.querySelectorAll("svg").length - 1].setAttribute("viewBox", "0 0 1190 1650");
    });

    document.querySelector("#pdfpagetocanvas").addEventListener("click", async function () {

  const loadPromises = fileListPdf.map(async (item) => {
    const file = item.file;

    if (file.type === "application/pdf") {
      const pdfBytes = await file.arrayBuffer();
      const pdfDoc = await pdfjsLib.getDocument({ data: pdfBytes }).promise;
      const pageImages = [];

      for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
        const page = await pdfDoc.getPage(pageNum);

        // 1. Keep scale at 2 for crisp text rendering on the canvas
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");

        canvas.width = viewport.width;
        canvas.height = viewport.height;

        await page.render({ canvasContext: context, viewport }).promise;

        const img = new Image();
        
        // 2. CHANGE HERE: Use image/jpeg (or image/webp) and set quality to 0.85
        // This keeps text sharp but aggressively drops the file size.
        img.src = canvas.toDataURL("image/jpeg", 0.85); 
        
        await new Promise(res => (img.onload = res));

        pageImages.push(new ImageObject(img, file));
      }

      return pageImages;
    }

    return [];
  });

  const nestedImages = await Promise.all(loadPromises);
  images = nestedImages.flat();

  currentImageIndex = 0;
  pointsDrawn = false;

  updateImageSelector();
  loadCurrentImage();

  const svgContainer = document.querySelector("#svg-container");
  if (svgContainer) {
    svgContainer.style.display = "none";
  }
});
    
document.querySelector("#pdfpageassvg").addEventListener("click", async function () {

  const loadPromises = fileListPdf.map(async (item) => {
    const file = item.file;

    if (file.type === "application/pdf") {

      await processPdf(file, useTextOverlay = true);
    }

  });
  setTimeout(editablesvg, 2000);

});

    function showTab(tabId) {
  // 1. Handle tab content visibility
  document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
  const targetTab = document.getElementById(tabId);
  if (targetTab) targetTab.classList.add('active');

  // 2. Handle active state on tab buttons
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  const clickedTab = Array.from(document.querySelectorAll('.tab')).find(tab => {
    const onclickAttr = tab.getAttribute('onclick') || tab.onclick?.toString() || '';
    return onclickAttr.includes(tabId);
  });
  if (clickedTab) clickedTab.classList.add('active');

  // 3. Toggle Canvas visibility based on the active tab
  const canvas = document.getElementById('canvas');
  if (canvas) {
    if (tabId === 'textEditing' || tabId === 'imageProcessing') {
      canvas.style.display = 'block'; // Show canvas
    } else {
      canvas.style.display = 'none';  // Hide canvas on other tabs
    }
  }
}

    const scrollContainer = document.getElementById('tabsScroll');
    let isDown = false, startX, scrollLeft;

    scrollContainer.addEventListener('mousedown', (e) => {
      isDown = true;
      startX = e.pageX - scrollContainer.offsetLeft;
      scrollLeft = scrollContainer.scrollLeft;
    });

    scrollContainer.addEventListener('mouseleave', () => isDown = false);
    scrollContainer.addEventListener('mouseup', () => isDown = false);
    scrollContainer.addEventListener('mousemove', (e) => {
      if (!isDown) return;
      e.preventDefault();
      const x = e.pageX - scrollContainer.offsetLeft;
      const walk = (x - startX) * 1.5;
      scrollContainer.scrollLeft = scrollLeft - walk;
    });

    scrollContainer.addEventListener('touchstart', (e) => {
      isDown = true;
      startX = e.touches[0].pageX - scrollContainer.offsetLeft;
      scrollLeft = scrollContainer.scrollLeft;
    });

    scrollContainer.addEventListener('touchmove', (e) => {
      if (!isDown) return;
      const x = e.touches[0].pageX - scrollContainer.offsetLeft;
      const walk = (x - startX) * 1.5;
      scrollContainer.scrollLeft = scrollLeft - walk;
    });

    scrollContainer.addEventListener('touchend', () => isDown = false);


    document.querySelector("#fourpic").addEventListener("click", function () {
      document.querySelectorAll("td:nth-child(odd)").forEach(function (e) {
        const img = e.querySelector("img"); // Select the <img> inside the <td>
        if (img) {
          img.remove(); // Remove the <img> if it exists
        }
      });
    })

    document.querySelector("#centrefour").addEventListener("click", function () {
      const table = document.querySelector("table");
      table.style.margin = "0 auto";
      table.style.position = "relative"; // Reset position to its default (static)
      table.style.right = "";    // Remove right offset
    });

    document.querySelector("#blue").addEventListener("click", function () {
      document.querySelectorAll("td img:not(#coat)").forEach(function (e) {
        /*e.style.background = "#0084ff";*/
        e.style.background = "deepskyblue";
      });
      document.querySelectorAll("img").forEach(function (e) {
        /*e.style.background = "#0084ff";*/
        e.style.background = "deepskyblue";
      });
    });

    document.querySelector("#border").addEventListener("click", function () {
      document.querySelectorAll("td img:not(#coat)").forEach(function (e) {
        e.style.border = "1px solid black";
      })
      document.querySelectorAll("img").forEach(function (e) {
        /*e.style.background = "#0084ff";*/
        e.style.border = "1px solid black";
      });
    });

    
    if (document.querySelector("#coat")) {
      document.querySelector("#coat").src = global.coat
    }

    
    if (document.querySelector("#coat1")) {
      document.querySelector("#coat1").src = global.coat1
    }

    document.querySelector('#coatapply').addEventListener("click", function () {
      document.querySelectorAll("td").forEach(function (e) {
        e.style = "position: relative;overflow:hidden;";
        e.innerHTML += '<img id="coat" src=' + coat1 + ' style="position: absolute; ">';
      })
    });

    document.querySelector('#svg').addEventListener("click", function () {
      document.querySelectorAll("td").forEach(function (e) {
        e.innerHTML += `<svg width="500" height="500" id="svgCanvas" style="position: absolute;left: 0;">
    <path fill="deepskyblue" d="M0,90 0,180 135,180 135,100 100,100 90,101 C74,120 95,117 49,134 L46,101 L43,100 Z"
    id="path" stroke="transparent"></path></svg>`;
      })
    });

    document.querySelector('#svgpathedit').addEventListener("click", function () {
      const svg = document.getElementById('svgCanvas');
      const path = document.getElementById('path');
      /*
          // Define the path structure
          const pathStructure = [
              { type: 'M', points: [[100, 100]] },
              { type: 'C', points: [[150, 50], [250, 50], [300, 100]] },
              { type: 'L', points: [[100, 215]] },
              { type: 'L', points: [[300, 215]] },
              { type: 'Z', points: [] }
          ];
      */

      // Define the path structure
      const pathStructure = [
        { type: 'M', points: [[8, 114]] },
        { type: 'L', points: [[8, 170]] },
        { type: 'L', points: [[130, 170]] },
        { type: 'L', points: [[130, 122]] },
        { type: 'L', points: [[116, 104]] },
        { type: 'L', points: [[104, 102]] },
        { type: 'C', points: [[100, 140], [55, 134], [56, 102]] },
        { type: 'L', points: [[43, 109]] },
        { type: 'Z', points: [] }
      ];

      const points = [];

      // Dynamically create draggable circles from pathStructure
      pathStructure.forEach(segment => {
        segment.points.forEach(([x, y], index) => {
          const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          circle.setAttribute('cx', x);
          circle.setAttribute('cy', y);
          circle.setAttribute('r', 2);
          circle.setAttribute('fill', 'red');
          circle.setAttribute('fill-opacity', 0.5);
          circle.classList.add('draggable');
          svg.appendChild(circle);
          points.push(circle);
        });
      });

      function updatePath() {
        let d = '';
        let pointIndex = 0;

        pathStructure.forEach(segment => {
          d += segment.type;
          if (segment.points.length > 0) {
            const coords = segment.points.map(() => {
              const pt = points[pointIndex++];
              return `${pt.cx.baseVal.value},${pt.cy.baseVal.value}`;
            }).join(' ');
            d += coords + ' ';
          }
        });

        //path.setAttribute('d', d.trim());
        document.querySelectorAll('#path').forEach(function (path) {
          path.setAttribute('d', d.trim());
        });
      }

      function startDrag(evt, point) {
        evt.preventDefault();
        const drag = (evt) => {
          const pt = svg.createSVGPoint();
          pt.x = evt.clientX;
          pt.y = evt.clientY;
          const cursor = pt.matrixTransform(svg.getScreenCTM().inverse());

          point.setAttribute('cx', cursor.x);
          point.setAttribute('cy', cursor.y);
          updatePath();
        };

        const endDrag = () => {
          window.removeEventListener('mousemove', drag);
          window.removeEventListener('mouseup', endDrag);
        };

        window.addEventListener('mousemove', drag);
        window.addEventListener('mouseup', endDrag);
      }

      // Add event listeners
      points.forEach(point => {
        point.addEventListener('mousedown', evt => startDrag(evt, point));
      });

      updatePath();
    });

    document.querySelector("#circletoggle").addEventListener("click", function () {
      document.querySelectorAll('#svgCanvas circle').forEach(function (e) {
        const currentDisplay = e.getAttribute("display");
        e.setAttribute("display", currentDisplay === "none" ? "block" : "none");
      });
    });

    document.querySelector('#bringcoat').addEventListener("click", function () {
      document.querySelectorAll('#coat').forEach(function (e) {
        e.style.zIndex = "1";
      });
    });

    function contrastStretchingWithHistogramClipping(
      canvas = document.querySelector("canvas"),
      clipPercent = 1,
      clipMode = "both" // "both", "low", or "high"
    ) {
      if (!canvas) {
        console.error("Canvas element not found.");
        return;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        console.error("2D context not available.");
        return;
      }

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      // Helper to get sorted intensities for a given channel index (0: R, 1: G, 2: B)
      function getSortedChannelData(channelIndex) {
        const channelData = [];
        for (let i = channelIndex; i < data.length; i += 4) {
          channelData.push(data[i]);
        }
        channelData.sort((a, b) => a - b);
        return channelData;
      }

      // Calculate clipping bounds based on clipPercent and clipMode
      function getClipBounds(sortedData) {
        const length = sortedData.length;
        const clipCount = Math.floor((clipPercent / 100) * length);

        let lowBound = sortedData[0];
        let highBound = sortedData[length - 1];

        if (clipMode === "low" || clipMode === "both") {
          lowBound = sortedData[clipCount];
        }

        if (clipMode === "high" || clipMode === "both") {
          highBound = sortedData[length - 1 - clipCount];
        }

        // Prevent divide-by-zero
        if (highBound === lowBound) {
          highBound = lowBound + 1;
        }

        return { lowBound, highBound };
      }


      const rSorted = getSortedChannelData(0);
      const gSorted = getSortedChannelData(1);
      const bSorted = getSortedChannelData(2);

      const rBounds = getClipBounds(rSorted);
      const gBounds = getClipBounds(gSorted);
      const bBounds = getClipBounds(bSorted);

      // Stretch each channel using clipped min/max values
      function stretchValue(value, minVal, maxVal) {
        if (value <= minVal) return 0;
        if (value >= maxVal) return 255;
        return Math.round(((value - minVal) * 255) / (maxVal - minVal));
      }

      for (let i = 0; i < data.length; i += 4) {
        data[i] = stretchValue(data[i], rBounds.lowBound, rBounds.highBound);
        data[i + 1] = stretchValue(data[i + 1], gBounds.lowBound, gBounds.highBound);
        data[i + 2] = stretchValue(data[i + 2], bBounds.lowBound, bBounds.highBound);
        // Alpha channel remains unchanged
      }

      ctx.putImageData(imageData, 0, 0);
    }

    function callAHK() {
      fetch('http://localhost:8080/run?cmd=openNotepad')
        .then(res => console.log("Command sent to AHK"))
        .catch(err => console.error(err));
    }

    function sixpics() {
    document.querySelector("#array").style.display = "block";
      const img = document.querySelector("img");
      img.style.height = "45mm";
      img.style.width = "35mm";

      const tds = document.querySelectorAll("td");

      if (img) {
        for (let i = 1; i <= 6 && i < tds.length; i++) {
          tds[i-1].append(img.cloneNode(true));
        }
        // Delete all other <td> elements except those with index 1 to 5
        tds.forEach((td, index) => {
          if (index > 5) {
            td.parentElement.remove();
            td.remove();
          }
        });
      }

      //document.querySelector("table").style.paddingLeft = "2.8in";
      document.querySelectorAll("table")[1].style.borderSpacing = "12px 12px";
      document.querySelectorAll("table")[1].style.margin = "0 auto";
      document.querySelectorAll("table")[1].style.paddingRight = "0.85in";
      document.querySelectorAll("table")[1].style.marginTop = "0.05in";

      document.querySelector(".tab-content.active").style.display = "none";
      document.querySelector("main").style.padding = "0";
      window.print();
      document.querySelector(".tab-content.active").style = "";
      document.querySelector("main").style.padding = "24px";
    }
    document.querySelector("#fivepics").addEventListener("click", function () {
  const img = document.querySelector("img");
  if (!img) return;

  img.style.height = "45mm";
  img.style.width = "35mm";

  const table = document.querySelector("table");

  // Clear existing table content
  table.innerHTML = "";

  // Create a new row
  const tr = document.createElement("tr");

  // Create 5 columns
  for (let i = 0; i < 5; i++) {
    const td = document.createElement("td");
    td.appendChild(img.cloneNode(true));
    tr.appendChild(td);
  }

  table.appendChild(tr);

  // Styling
  table.style.borderSpacing = "15px 15px";
  table.style.margin = "0 auto";
  table.style.marginTop = "0.05in";

  document.querySelector(".tab-content.active").style.display = "none";
});

    document.querySelector("#eightpics").addEventListener("click", async function () {
      await rotateCurrentImage();
      const img = document.querySelector("img");
      img.style.height = "35mm";
      img.style.width = "45mm";      

      const tds = document.querySelectorAll("td");

      if (img) {
        for (let i = 1; i <= 8 && i < tds.length; i++) {
          tds[i-1].append(img.cloneNode(true));
        }
        // Delete all other <td> elements except those with index 1 to 5
        tds.forEach((td, index) => {
          if (index > 7) {
            td.parentElement.remove();
            td.remove();
          }
        });
      }

      //document.querySelector("table").style.paddingLeft = "2.8in";
      document.querySelector("table").style.borderSpacing = "7px";
      document.querySelector("table").style.margin = "0 auto";
      //document.querySelector("table").style.paddingRight = "0.65in";
      document.querySelector("table").style.marginTop = "0.05in";

      document.querySelector(".tab-content.active").style.display = "none";

    });
    document.querySelector("#fourpics").addEventListener("click", function () {
  const img = document.querySelector("img");
  if (!img) return;

  img.style.height = "35mm";
  img.style.width = "45mm";

  const table = document.querySelector("table");
  const tds = Array.from(table.querySelectorAll("td"));

  table.innerHTML = ""; // Clear existing table

  const columns = 4;
  let row;

  tds.slice(0, 8).forEach((_, index) => {
    if (index % columns === 0) {
      row = table.insertRow();
    }
    const cell = row.insertCell();
    cell.appendChild(img.cloneNode(true));
  });

  // Table styling
  table.style.borderSpacing = "7px";
  table.style.margin = "0 auto";
  table.style.marginTop = "0.05in";

  document.querySelector(".tab-content.active").style.display = "none";
});

    let finalTranscript = ''; // Store confirmed speech
    let recognition;

    function startVoiceTyping(langCode) {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognition) {
        alert("Speech Recognition not supported in this browser.");
        return;
      }

      if (recognition) {
        recognition.stop();
      }

      recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = langCode;

      const inputElem = document.querySelector('#textInput');
      const outputElem = document.getElementById('output');

      // Sync manual edits to finalTranscript
      outputElem.addEventListener('input', () => {
        finalTranscript = outputElem.innerText;
        inputElem.innerText = finalTranscript;
      });

      recognition.onresult = function (event) {
        let interimTranscript = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const result = event.results[i];
          if (result.isFinal) {
            finalTranscript += result[0].transcript + ' ';
          } else {
            interimTranscript += result[0].transcript;
          }
        }

        // Update both input and output
        const combinedText = finalTranscript + interimTranscript;
        inputElem.value = combinedText;
        outputElem.innerText = combinedText;
      };

      recognition.onerror = function (event) {
        console.error("Speech recognition error", event);
      };

      recognition.onend = function () {
        console.log("Speech recognition stopped.");
      };

      recognition.start();
      console.log("Listening in:", langCode);
    }

    function setupRotationSlider() {
  const canvas = document.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const slider = document.getElementById("rotationSlider");

  const current = images[currentImageIndex];
  const img = current.img;

  function drawRotatedImage(degrees) {
    const radians = degrees * Math.PI / 180;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const scale = Math.min(
      canvas.width / img.width,
      canvas.height / img.height
    );

    const drawWidth = img.width * scale;
    const drawHeight = img.height * scale;

    ctx.save();

    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(radians);

    ctx.drawImage(
      img,
      -drawWidth / 2,
      -drawHeight / 2,
      drawWidth,
      drawHeight
    );

    ctx.restore();
  }

  slider.addEventListener("input", (e) => {
    const angle = parseFloat(e.target.value);
    drawRotatedImage(angle);
  });
}

    document.querySelector('#urduStyle').addEventListener("click", function (e) {
      document.querySelector('#output').contentEditable = true;
      document.querySelector('#output').style.textAlign = "right";
      document.querySelector('#output').dir = "rtl";
      document.querySelector('#output').style.fontFamily = "jameel-noori-nastaleeq";
      document.querySelector('#output').style.size = "18pt";
    })

    async function ocrwarp() {
  const current = images[currentImageIndex];
  const [tl, tr, br, bl] = current.points;

  const width = Math.floor(Math.max(distance(tl, tr), distance(bl, br)));
  const height = Math.floor(Math.max(distance(tl, bl), distance(tr, br)));

  const destCanvas = document.createElement("canvas");
  destCanvas.width = width;
  destCanvas.height = height;
  const destCtx = destCanvas.getContext("2d");
  const destImageData = destCtx.createImageData(width, height);

  // Compute homography from dest → src
  const H = computeHomography(
    [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ],
    [tl, tr, br, bl]
  );

  const src = current.imageData.data;
  const srcW = canvas.width;
  const srcH = canvas.height;

  // Warp each pixel
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const denom = H[6] * x + H[7] * y + H[8];
      const sx = (H[0] * x + H[1] * y + H[2]) / denom;
      const sy = (H[3] * x + H[4] * y + H[5]) / denom;

      const sxi = Math.floor(sx);
      const syi = Math.floor(sy);

      if (sxi < 0 || syi < 0 || sxi >= srcW || syi >= srcH) continue;

      const srcIdx = (syi * srcW + sxi) * 4;
      const destIdx = (y * width + x) * 4;

      for (let i = 0; i < 4; i++) {
        destImageData.data[destIdx + i] = src[srcIdx + i];
      }
    }
  }

  destCtx.putImageData(destImageData, 0, 0);

  // Run Tesseract OCR in AUTO mode
  const result = await Tesseract.recognize(
    destCanvas.toDataURL(),
    'eng',
    {
      logger: m => console.log(m),
      tessedit_pageseg_mode: Tesseract.PSM.AUTO,
    }
  );

  const lines = result.data.lines || [];
  const textLines = lines.map(l => l.text.trim()).filter(l => l.length > 0);

  if (textLines.length > 0) {
    let label = "";
    let value = "";

    if (textLines.length >= 2) {
      label = textLines[0];
      value = textLines.slice(1).join(' ');
    } else {
      label = "field";
      value = textLines[0];
    }

    // Format ID (e.g., "Name" -> "name")
    const idName = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || "field";

    // --- 1. EDITABLE DIV INSIDE #output WITH LIVE EDIT SYNCING ---
    const newDiv = document.createElement('div');
    newDiv.id = idName;
    newDiv.dataset.label = label;
    newDiv.dataset.value = value;
    newDiv.dataset.toggled = "false";
    newDiv.textContent = value; // Default output: <div id="name">Abdul Sami</div>

    // Sync contenteditable edits directly back to dataset attributes
    newDiv.addEventListener('input', function() {
      const isToggled = this.dataset.toggled === "true";
      const currentText = this.textContent;

      if (isToggled) {
        const colonIndex = currentText.indexOf(':');
        if (colonIndex !== -1) {
          this.dataset.label = currentText.substring(0, colonIndex).trim();
          this.dataset.value = currentText.substring(colonIndex + 1).trim();
        } else {
          this.dataset.value = currentText.trim();
        }
      } else {
        this.dataset.value = currentText.trim();
      }
    });

    document.querySelector('#output').appendChild(newDiv);

    // --- 2. APPEND TO SHARED MAIN SVG INSIDE #svgTools ---
    const svgToolsContainer = document.querySelector('#svgTools');

    if (svgToolsContainer) {
      let mainSvg = svgToolsContainer.querySelector('svg#documentSvg');

      if (!mainSvg) {
        mainSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        mainSvg.setAttribute("id", "documentSvg");
        mainSvg.setAttribute("width", srcW);
        mainSvg.setAttribute("height", srcH);
        mainSvg.setAttribute("viewBox", `0 0 ${srcW} ${srcH}`);
        mainSvg.style.border = "1px solid #ccc";
        mainSvg.style.background = "#ffffff";
        // Prepend master SVG as the first child of #svgTools
        svgToolsContainer.insertAdjacentElement('afterbegin', mainSvg);
      }

      // Calculate base document absolute coordinates
      const refBox = lines[1]?.bbox || lines[0].bbox;
      const fontSize = Math.max(12, Math.floor(refBox.y1 - refBox.y0));
      const absX = tl.x + refBox.x0;
      const absY = tl.y + refBox.y1;

      // Label text element (Positioned ABOVE)
      const labelTextEl = document.createElementNS("http://www.w3.org/2000/svg", "text");
      labelTextEl.setAttribute("id", `label_${idName}`);
      labelTextEl.setAttribute("x", absX);
      labelTextEl.setAttribute("y", absY - fontSize - 2); // Placed directly above value line
      labelTextEl.setAttribute("font-size", `${Math.max(10, Math.floor(fontSize * 0.85))}px`);
      labelTextEl.setAttribute("font-family", "sans-serif");
      labelTextEl.setAttribute("font-weight", "bold");
      labelTextEl.setAttribute("fill", "#666666");
      labelTextEl.setAttribute("data-is-label", "true");
      labelTextEl.textContent = label;

      // Value text element (Positioned BELOW with value ID)
      const valueTextEl = document.createElementNS("http://www.w3.org/2000/svg", "text");
      valueTextEl.setAttribute("id", idName); // Value holds the field ID (e.g. id="name")
      valueTextEl.setAttribute("x", absX);
      valueTextEl.setAttribute("y", absY);
      valueTextEl.setAttribute("font-size", `${fontSize}px`);
      valueTextEl.setAttribute("font-family", "sans-serif");
      valueTextEl.setAttribute("fill", "#000000");
      valueTextEl.setAttribute("data-label", label);
      valueTextEl.setAttribute("data-value", value);
      valueTextEl.setAttribute("data-toggled", "false");
      valueTextEl.textContent = value;

      mainSvg.appendChild(labelTextEl);
      mainSvg.appendChild(valueTextEl);
    }
  }

  // Cleanup canvas state
  current.hiddenPoints = current.points;
  current.points = [];
  pointsDrawn = false;
  draw();

  await navigator.clipboard.writeText(result.data.text);
}

    document.querySelector("#ocrrequired").addEventListener("click", async function () {
      const outputDiv = document.querySelector('#output');
      const result = await Tesseract.recognize(document.querySelector("#canvas"), 'eng', {
        logger: m => console.log(m),
        tessedit_pageseg_mode: Tesseract.PSM.SPARSE_TEXT,
      });

      const words = result.data.words || [];
      const fullText = result.data.text.trim() || 'No text detected.';
      outputDiv.innerHTML = '';

      const lines = fullText.split('\n');
      lines.forEach(line => {
        if (line.includes('|')) {
          const table = document.createElement('table');
          const row = document.createElement('tr');
          line.split('|').map(cell => cell.trim()).filter(Boolean).forEach(cell => {
            const td = document.createElement('td');
            td.textContent = cell;
            row.appendChild(td);
          });
          table.appendChild(row);
          outputDiv.appendChild(table);
        } else if (line.trim()) {
          const p = document.createElement('p');
          p.textContent = line.trim();
          outputDiv.appendChild(p);
        }
      });

      parsePassportMRZ();
    })

    function textup(){

    document.addEventListener("mouseup", () => {
  const selectedText = window.getSelection().toString().trim();

  if (!selectedText) return;

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(selectedText)
      .then(() => console.log("Copied to clipboard:", selectedText))
      .catch(err => console.error("Clipboard write failed:", err));
  } else {
    // fallback for older browsers
    fallbackCopy(selectedText);
  }
});

// Fallback function
function fallbackCopy(text) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";  // avoid scroll jump
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  try {
    const successful = document.execCommand("copy");
    console.log("Fallback copy success:", successful);
  } catch (err) {
    console.error("Fallback copy failed:", err);
  }
  document.body.removeChild(textarea);
}

    }

function tabling() {
  const output = document.getElementById("output");
  if (!output) return;

  const divs = Array.from(output.children).filter(
    el => el.tagName === "DIV"
  );

  if (!divs.length) return;

  const table = document.createElement("table");
  table.style.width = "100%";
  table.border = "1";

  const fragment = document.createDocumentFragment();

  for (const div of divs) {
    const text = div.textContent?.trim();
    if (!text) continue;

    let columns = [];

    // 1️⃣ If line contains "|" → use it as column separator
    if (text.includes("|")) {
      columns = text
        .split("|")
        .map(col => col.trim())
        .filter(col => col.length > 0);
    }
    // 2️⃣ Otherwise prefer colon
    else if (text.includes(":")) {
      const colonIndex = text.lastIndexOf(":");
      columns = [
        text.slice(0, colonIndex).trim(),
        text.slice(colonIndex + 1).trim()
      ];
    }
    // 3️⃣ Otherwise split on last whitespace
    else {
      const match = text.match(/^(.+?)\s+(\S+)$/);
      if (match) {
        columns = [match[1].trim(), match[2]];
      } else {
        columns = [text];
      }
    }

    const row = document.createElement("tr");

    for (const col of columns) {
      const cell = document.createElement("td");
      cell.textContent = col;
      row.appendChild(cell);
    }

    fragment.appendChild(row);
  }

  table.appendChild(fragment);
  output.replaceChildren(table);
}
function tablingLine() {
  const output = document.getElementById("output");
  if (!output) return;

  // Get all direct child divs of #output
  const divs = Array.from(output.children).filter(el => el.tagName === "DIV");
  if (!divs.length) return;

  const table = document.createElement("table");
  table.style.width = "100%";
  table.border = "1";
  const fragment = document.createDocumentFragment();

  // Loop over divs in pairs
  for (let i = 0; i < divs.length; i += 2) {
    const tr = document.createElement("tr");

    const td1 = document.createElement("td");
    td1.textContent = divs[i].textContent?.trim() || "";
    tr.appendChild(td1);

    const td2 = document.createElement("td");
    // Check if there is a next div for the second column
    td2.textContent = divs[i + 1]?.textContent?.trim() || "";
    tr.appendChild(td2);

    fragment.appendChild(tr);
  }

  table.appendChild(fragment);

  // Replace old content with the table
  output.innerHTML = "";
  output.appendChild(table);
}

function removeText() {

  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;
  const width = canvas.width;
  const height = canvas.height;

  const threshold = 160;
  const brightnessMask = new Float32Array(width * height);
  const combinedMask = new Float32Array(width * height);

  // Brightness mask (soft)
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const brightness = 0.299 * r + 0.587 * g + 0.114 * b;
    const confidence = brightness < threshold ? (1 - brightness / threshold) : 0;
    brightnessMask[i / 4] = confidence;
  }

  // Edge detection mask (binary)
  const edgeMask = applyEdgeDetection(data, width, height);

  // Combine masks
  for (let i = 0; i < combinedMask.length; i++) {
    combinedMask[i] = Math.max(brightnessMask[i], edgeMask[i] * 0.9);
  }

  // Inpainting passes
  const passes = 15;
  for (let pass = 0; pass < passes; pass++) {
    const newData = new Uint8ClampedArray(data);

    for (let y = 2; y < height - 2; y++) {
      for (let x = 2; x < width - 2; x++) {
        const idx = y * width + x;
        if (combinedMask[idx] > 0.01) {
          const color = getWeightedSurroundingAverageColor(data, x, y, width, height, combinedMask);
          if (color) {
            const i = idx * 4;
            newData[i] = color.r;
            newData[i + 1] = color.g;
            newData[i + 2] = color.b;
            newData[i + 3] = 255;
            combinedMask[idx] *= 0.5; // gradually reduce mask weight
          }
        }
      }
    }

    data.set(newData);
  }

  ctx.putImageData(imgData, 0, 0);
}

function extractTextOnly() {
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;
  const width = canvas.width;
  const height = canvas.height;

  const threshold = 160;
  const brightnessMask = new Float32Array(width * height);
  const combinedMask = new Float32Array(width * height);

  // 1. Create brightness mask (detecting dark text pixels)
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const brightness = 0.299 * r + 0.587 * g + 0.114 * b;
    const confidence = brightness < threshold ? (1 - brightness / threshold) : 0;
    brightnessMask[i / 4] = confidence;
  }

  // 2. Edge detection mask (detecting sharp transitions like text outlines)
  const edgeMask = applyEdgeDetection(data, width, height);

  // 3. Combine masks to isolate text
  for (let i = 0; i < combinedMask.length; i++) {
    combinedMask[i] = Math.max(brightnessMask[i], edgeMask[i] * 0.9);
  }

  // 4. REVERSE: Keep only text pixels, make the rest white (or transparent)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const i = idx * 4;
      const strength = combinedMask[idx];

      // If it's NOT text (low mask value), turn it white (255, 255, 255)
      // Alternatively, you can set alpha (data[i + 3]) to 0 for transparency
      if (strength < 0.05) {
        data[i] = 255;     // Red
        data[i + 1] = 255; // Green
        data[i + 2] = 255; // Blue
        data[i + 3] = 0; // Alpha (set to 0 if you want transparent background)
      } else {
        // Optional: Enhance the text pixels to make them crisp black or keep original color
        // e.g., make text solid black:
        // data[i] = 0; data[i + 1] = 0; data[i + 2] = 0;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

function applyEdgeDetection(data, width, height) {
  const grayscale = new Float32Array(width * height);
  const edgeMask = new Uint8Array(width * height);

  // Convert to grayscale
  for (let i = 0; i < data.length; i += 4) {
    const idx = i / 4;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    grayscale[idx] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  // Sobel kernels
  const gx = [-1, 0, 1, -2, 0, 2, -1, 0, 1];
  const gy = [-1, -2, -1, 0, 0, 0, 1, 2, 1];

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let dx = 0, dy = 0;

      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const px = x + kx;
          const py = y + ky;
          const weightX = gx[(ky + 1) * 3 + (kx + 1)];
          const weightY = gy[(ky + 1) * 3 + (kx + 1)];
          const val = grayscale[py * width + px];

          dx += val * weightX;
          dy += val * weightY;
        }
      }

      const magnitude = Math.sqrt(dx * dx + dy * dy);
      const idx = y * width + x;
      edgeMask[idx] = magnitude > 80 ? 1 : 0; // You can tweak this threshold
    }
  }

  return edgeMask;
}


function getWeightedSurroundingAverageColor(data, x, y, width, height, mask) {
  let totalR = 0, totalG = 0, totalB = 0, totalWeight = 0;

  const radius = 2;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;

      const idx = ny * width + nx;
      if (mask[idx] < 0.01) {
        const i = idx * 4;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const weight = 1 / dist;

        totalR += data[i] * weight;
        totalG += data[i + 1] * weight;
        totalB += data[i + 2] * weight;
        totalWeight += weight;
      }
    }
  }

  if (totalWeight === 0) return null;

  return {
    r: totalR / totalWeight,
    g: totalG / totalWeight,
    b: totalB / totalWeight
  };
}



    function getSurroundingAverageColor(data, x, y, width, height, mask) {
  const neighbors = [];
  const offsets = [-1, 0, 1];

  for (let dx of offsets) {
    for (let dy of offsets) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
        const idx = ny * width + nx;
        if (mask[idx] === 0) {
          const i = idx * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          neighbors.push({ r, g, b });
        }
      }
    }
  }

  if (neighbors.length === 0) return null;

  const avg = neighbors.reduce((acc, c) => {
    acc.r += c.r;
    acc.g += c.g;
    acc.b += c.b;
    return acc;
  }, { r: 0, g: 0, b: 0 });

  return {
    r: avg.r / neighbors.length,
    g: avg.g / neighbors.length,
    b: avg.b / neighbors.length
  };
}

function getCaretCharacterOffsetWithin(element) {
    let caretOffset = 0;
    const sel = window.getSelection();
    if (sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const preCaretRange = range.cloneRange();
        preCaretRange.selectNodeContents(element);
        preCaretRange.setEnd(range.endContainer, range.endOffset);
        caretOffset = preCaretRange.toString().length;
    }
    return caretOffset;
}

function setCaretPosition(element, offset) {
    const range = document.createRange();
    const sel = window.getSelection();
    let currentOffset = 0;

    function walk(node) {
        if (node.nodeType === 3) { // text node
            const nextOffset = currentOffset + node.length;
            if (offset <= nextOffset) {
                range.setStart(node, offset - currentOffset);
                range.collapse(true);
                sel.removeAllRanges();
                sel.addRange(range);
                throw "done";
            }
            currentOffset = nextOffset;
        } else {
            for (let i = 0; i < node.childNodes.length; i++) {
                walk(node.childNodes[i]);
            }
        }
    }

    try { walk(element); } catch(e) {}
}

function moveLineUp() {
    const editor = document.getElementById("output");
    const sel = window.getSelection();

    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    let line = range.startContainer;

    // Find the parent div line
    while (line && line.parentNode !== editor) {
        line = line.parentNode;
    }
    if (!line) return;

    const prevLine = line.previousElementSibling;
    if (!prevLine) return; // Already first line

    // Swap lines
    editor.insertBefore(line, prevLine);

    // Restore caret to the same relative position
    const newRange = document.createRange();

    // Try to preserve offset within the line
    let offset = range.startOffset;
    if (range.startContainer.nodeType === 3) {
        offset = Math.min(offset, line.textContent.length);
        newRange.setStart(line.firstChild || line, offset);
    } else {
        newRange.setStart(line, 0);
    }

    newRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(newRange);
}

function moveLineDown() {
    const editor = document.getElementById("output");
    const text = editor.innerText;
    const caretPos = getCaretCharacterOffsetWithin(editor);

    let lines = text.split("\n");
    let charCount = 0;
    let lineIndex = 0;

    for (let i = 0; i < lines.length; i++) {
        if (caretPos <= charCount + lines[i].length) {
            lineIndex = i;
            break;
        }
        charCount += lines[i].length + 1;
    }

    if (lineIndex < lines.length - 1) {
        [lines[lineIndex + 1], lines[lineIndex]] =
        [lines[lineIndex], lines[lineIndex + 1]];

        editor.innerText = lines.join("\n");

        setCaretPosition(editor, charCount + lines[lineIndex + 1].length + 1);
    }
}

function svgdownloadBtn() {
    const outputElement = document.querySelector("#output");
    
    if (!outputElement) {
        console.error("No #output element found");
        return;
    }

    // 1. Get the text content which contains the raw SVG markup
    const rawText = outputElement.textContent || outputElement.innerText;

    // 2. Parse the text string into a real DOM/SVG document
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawText, "image/svg+xml");
    const svgElement = doc.querySelector("svg");

    if (!svgElement) {
        console.error("No valid SVG markup found inside #output text");
        return;
    }

    // 3. Serialize the parsed SVG node back to a clean string
    const serializer = new XMLSerializer();
    let svgString = serializer.serializeToString(svgElement);

    // 4. Ensure proper XML namespaces are present
    if (!svgString.match(/^<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)) {
        svgString = svgString.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
    }

    // 5. Create a Blob and trigger the download
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    
    const downloadLink = document.createElement("a");
    downloadLink.href = url;
    downloadLink.download = "downloaded-image.svg";
    
    document.body.appendChild(downloadLink);
    downloadLink.click();
    document.body.removeChild(downloadLink);
    URL.revokeObjectURL(url);
}


async function svgtoclipboardBtn() {
  const outputElement = document.querySelector("#output");

  if (!outputElement) {
    alert("Output element not found!");
    return;
  }

  let combinedSvg = outputElement.textContent.trim();

  if (!combinedSvg) {
    alert("No SVG content found!");
    return;
  }

  // Ensure it has standard SVG wrapper tags if they weren't explicitly typed
  if (!combinedSvg.includes("<svg")) {
    combinedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="595" height="842">\n${combinedSvg}\n</svg>`;
  }

  try {
    // Copy as both plain text (for code editors) and image/svg+xml (for design apps/PowerPoint)
    const blob = new Blob([combinedSvg], { type: "image/svg+xml" });
    const textBlob = new Blob([combinedSvg], { type: "text/plain" });

    const clipboardItem = new ClipboardItem({
      "image/svg+xml": blob,
      "text/plain": textBlob
    });

    await navigator.clipboard.write([clipboardItem]);
    alert("SVG copied to clipboard successfully!");
  } catch (err) {
    console.error("Failed to copy SVG: ", err);
    // Fallback to standard text copy if ClipboardItem fails
    try {
      await navigator.clipboard.writeText(combinedSvg);
      alert("SVG copied as text to clipboard!");
    } catch (fallbackErr) {
      alert("Failed to copy to clipboard. Please check browser permissions.");
    }
  }
}


function printSVGElement() {
  // 1. Select the SVG element
  const svgElement = document.querySelector("svg.editable-svg-canvas");
  
  if (!svgElement) {
    alert("No SVG element found on the page.");
    return;
  }

  // 2. Serialize the SVG HTML
  const svgString = new XMLSerializer().serializeToString(svgElement);

  // 3. Open a new window
  const printWindow = window.open('', '_blank', 'width=800,height=600');
  
  if (!printWindow) {
    alert("Pop-up blocked! Please allow pop-ups for this app to print.");
    return;
  }

  // 4. Write the isolated HTML document
  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>Print SVG</title>
        <style>
          body {
            margin: 0;
            padding: 20px;
            display: flex;
            justify-content: center;
            align-items: center;
            height: 100vh;
            background-color: #ffffff;
          }
          svg {
            max-width: 100%;
            height: auto;
          }
          @media print {
            body {
              padding: 0;
            }
            @page {
              size: auto;
              margin: 10mm;
            }
          }
        </style>
      </head>
      <body>
        ${svgString}
        <script>
          // Wait for resources to render, then trigger print
          window.onload = function() {
            setTimeout(() => {
              window.print();
              window.close();
            }, 250);
          };
        </script>
      </body>
    </html>
  `);

  printWindow.document.close();
}


async function exportEditableSvgToPdf() {
  // 1. Select the specific editable SVG canvas
  const svgElement = document.querySelector("#svgTools").querySelector("svg");

  if (!svgElement) {
    alert("Target SVG canvas not found!");
    return;
  }

  try {
    // 2. Extract dimensions from the SVG viewbox or bounding rect
    const width = svgElement.viewBox.baseVal.width || svgElement.clientWidth || 800;
    const height = svgElement.viewBox.baseVal.height || svgElement.clientHeight || 600;

    // 3. Initialize jsPDF (auto orientation matching the canvas aspect ratio)
    const orientation = width > height ? 'landscape' : 'portrait';
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({
      orientation: orientation,
      unit: 'pt',
      format: [width, height]
    });

    // 4. Render the SVG straight into the PDF engine using svg2pdf
    await pdf.svg(svgElement, {
      x: 0,
      y: 0,
      width: width,
      height: height
    });

    // 5. Trigger download for Android PWA storage/file system
    pdf.save("editable-canvas.pdf");

  } catch (error) {
    console.error("PDF generation failed:", error);
    alert("Could not generate PDF from this canvas.");
  }
}


function SVGElementPrint() {
  // 1. Select the SVG element
  const svgElement = document.querySelector("#preview-container svg");
  
  if (!svgElement) {
    alert("No SVG element found on the page.");
    return;
  }

  // 2. Serialize the SVG HTML
  const svgString = new XMLSerializer().serializeToString(svgElement);

  // 3. Open a new window
  const printWindow = window.open('', '_blank', 'width=800,height=600');
  
  if (!printWindow) {
    alert("Pop-up blocked! Please allow pop-ups for this app to print.");
    return;
  }

  // 4. Write the isolated HTML document
  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>Print SVG</title>
        <style>
          body {
            margin: 0;
            padding: 20px;
            display: flex;
            justify-content: center;
            align-items: center;
            height: 100vh;
            background-color: #ffffff;
          }
          svg {
            max-width: 100%;
            height: auto;
          }
          @media print {
            body {
              padding: 0;
            }
            @page {
              size: auto;
              margin: 10mm;
            }
          }
        </style>
      </head>
      <body>
        ${svgString}
        <script>
          // Wait for resources to render, then trigger print
          window.onload = function() {
            setTimeout(() => {
              window.print();
              window.close();
            }, 250);
          };
        </script>
      </body>
    </html>
  `);

  printWindow.document.close();
}

const outputElement = document.querySelector("#output");

// Function to save content to localStorage
function saveToLocalStorage() {
  localStorage.setItem("tau", outputElement.innerHTML);
}

// Listen for typing and direct input changes
outputElement.addEventListener("input", saveToLocalStorage);

// Listen for paste events (using 'input' usually covers paste, 
// but 'paste' can be used if you need to intercept or handle clipboard data specifically)
outputElement.addEventListener("paste", () => {
  // Use setTimeout to ensure innerHTML is updated *after* the paste completes
  setTimeout(saveToLocalStorage, 0);
});

function saveoutput(){
document.querySelector("#output").innerHTML = localStorage.getItem("tau");
}

const organize = document.getElementById('organize');
const organizeDataDiv = document.getElementById('organizeData');

organize.addEventListener('click', async function () {
  if (!Array.isArray(images) || images.length === 0) {
    organizeDataDiv.textContent = 'No images to organize.';
    return;
  }

  organizeDataDiv.innerHTML = '';

  for (let i = 0; i < images.length; i++) {
    const item = images[i];
    const currentIndex = i + 1;
    const card = await createImageCard(item, currentIndex);
    organizeDataDiv.appendChild(card);
  }
});

async function createImageCard(item, currentIndex) {
  const state = {
    blob: null,
    sizeInKB: 0,
    base64: '',
    objectUrl: null,
    element: null,
  };

  function setObjectUrl(blob) {
    if (state.objectUrl) {
      URL.revokeObjectURL(state.objectUrl);
    }
    state.objectUrl = URL.createObjectURL(blob);
    return state.objectUrl;
  }

  async function syncFromBlob(blob, updateElementSrc = false) {
    if (!blob) return;
    state.blob = blob;
    state.sizeInKB = blob.size / 1024;
    state.base64 = await blobToBase64(blob);

    if (updateElementSrc && state.element instanceof HTMLImageElement) {
      state.element.src = setObjectUrl(blob);
    }
  }

  // Card container
  const container = document.createElement('div');
  Object.assign(container.style, {
    display: 'inline-block',
    textAlign: 'center',
    margin: '10px',
    verticalAlign: 'top',
    border: '1px solid #ddd',
    padding: '8px',
    borderRadius: '6px',
    width: '170px',
    boxSizing: 'border-box',
  });

  // 0. Serial number label
  const serialLabel = document.createElement('div');
  serialLabel.textContent = `image-${currentIndex}`;
  Object.assign(serialLabel.style, {
    fontSize: '11px',
    fontWeight: 'bold',
    color: '#666',
    marginBottom: '4px',
  });
  container.appendChild(serialLabel);

  const initialName = item.name || item.file?.name || `image-${currentIndex}.jpg`;
  state.fileName = sanitizeFileName(initialName, currentIndex);
  if (item && typeof item === 'object') {
    item.name = state.fileName;
  }

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.value = state.fileName;
  Object.assign(nameInput.style, {
    width: '100%',
    boxSizing: 'border-box',
    marginBottom: '6px',
    fontSize: '12px',
    textAlign: 'center',
  });
  container.appendChild(nameInput);

  // 2. Preview element
  if (item.img instanceof HTMLElement) {
    const clone = item.img.cloneNode(true);
    stylePreviewElement(clone);
    container.appendChild(clone);
    state.element = clone;

    if (item.blob instanceof Blob || item.file instanceof Blob) {
      await syncFromBlob(item.blob || item.file, false);
    } else if (item.img.src) {
      try {
        const response = await fetch(item.img.src);
        if (!response.ok) throw new Error('Fetch failed');
        const blob = await response.blob();
        await syncFromBlob(blob, false);
      } catch {
        state.base64 = item.img.src;
        state.sizeInKB = estimateBase64SizeInKB(item.img.src);
      }
    }
  } else if (item.imageData instanceof ImageData) {
    const canvas = document.createElement('canvas');
    canvas.width = item.imageData.width;
    canvas.height = item.imageData.height;
    const ctx = canvas.getContext('2d');
    ctx.putImageData(item.imageData, 0, 0);

    stylePreviewElement(canvas);
    container.appendChild(canvas);
    state.element = canvas;

    const blob = await canvasToBlobAsync(canvas, 'image/jpeg', 0.92);
    if (blob) {
      await syncFromBlob(blob, false);
    } else {
      state.sizeInKB = item.imageData.data.length / 1024;
      state.base64 = canvas.toDataURL('image/jpeg', 0.92);
    }
  }

  // 3. Target size input (KB)
  const inputWrapper = document.createElement('div');
  inputWrapper.style.marginTop = '8px';

  const sizeInput = document.createElement('input');
  sizeInput.type = 'number';
  sizeInput.min = '1';
  sizeInput.step = '0.5';
  sizeInput.value = state.sizeInKB > 0 ? state.sizeInKB.toFixed(1) : '0.0';
  Object.assign(sizeInput.style, {
    width: '75px',
    textAlign: 'center',
    fontSize: '12px',
  });

  const kbLabel = document.createElement('span');
  kbLabel.textContent = ' KB';
  Object.assign(kbLabel.style, {
    fontSize: '12px',
    color: '#555',
  });

  const statusText = document.createElement('div');
  Object.assign(statusText.style, {
    fontSize: '11px',
    color: '#777',
    marginTop: '4px',
    minHeight: '14px',
  });

  inputWrapper.appendChild(sizeInput);
  inputWrapper.appendChild(kbLabel);
  container.appendChild(inputWrapper);
  container.appendChild(statusText);

  sizeInput.addEventListener('change', async function () {
    const targetKB = parseFloat(sizeInput.value);
    if (isNaN(targetKB) || targetKB <= 0) {
      sizeInput.value = state.sizeInKB.toFixed(1);
      return;
    }

    statusText.textContent = 'Compressing...';
    sizeInput.disabled = true;

    try {
      const sourceCanvas = await elementToCanvas(state.element);
      const { blob, scaled } = await compressToTargetKB(sourceCanvas, targetKB);

      await syncFromBlob(blob, true);
      sizeInput.value = state.sizeInKB.toFixed(1);
      statusText.textContent = scaled ? 'Scaled & compressed' : 'Compressed';
    } catch (err) {
      console.error(err);
      statusText.textContent = 'Cannot compress (CORS/source)';
      sizeInput.value = state.sizeInKB.toFixed(1);
    } finally {
      sizeInput.disabled = false;
    }
  });

  // 4. Download link
  const downloadLink = document.createElement('a');
  downloadLink.textContent = 'Download';
  Object.assign(downloadLink.style, {
    display: 'inline-block',
    marginTop: '6px',
    fontSize: '12px',
  });

  function refreshDownloadLink() {
    const fileName = sanitizeFileName(nameInput.value, currentIndex);
    downloadLink.download = fileName;
    if (state.blob) {
      downloadLink.href = setObjectUrl(state.blob);
    } else if (state.base64) {
      downloadLink.href = state.base64;
    }
  }

  function syncFileName(rawValue, normalizeInput = false) {
    state.fileName = sanitizeFileName(rawValue, currentIndex);
    downloadLink.download = state.fileName;

    if (item && typeof item === 'object') {
      item.name = state.fileName;
    }

    if (normalizeInput) {
      nameInput.value = state.fileName;
    }

    if (state.blob) {
      downloadLink.href = setObjectUrl(state.blob);
    } else if (state.base64) {
      downloadLink.href = state.base64;
    }
  }

  syncFileName(nameInput.value, true);

  // Update images[i].name immediately as the user types
  nameInput.addEventListener('input', function () {
    syncFileName(nameInput.value, false);
  });

  // Normalize the visible input text when done typing (blur or Enter)
  nameInput.addEventListener('change', function () {
    syncFileName(nameInput.value, true);
  });

  refreshDownloadLink();
  nameInput.addEventListener('input', refreshDownloadLink);
  container.appendChild(downloadLink);

  // 5. Drag-and-drop support
  if (state.element) {
    state.element.addEventListener('dragstart', function (e) {
      const finalFileName = sanitizeFileName(nameInput.value, currentIndex);
      if (state.base64.startsWith('data:')) {
        e.dataTransfer.setData('DownloadURL', `image/jpeg:${finalFileName}:${state.base64}`);
      }
      if (state.base64) {
        e.dataTransfer.setData('text/uri-list', state.base64);
        e.dataTransfer.setData('text/plain', state.base64);
      }
    });
  }

  return container;
}

function stylePreviewElement(el) {
  el.removeAttribute('width');
  el.removeAttribute('height');
  el.style.width = 'auto';
  el.style.height = 'auto';
  el.style.maxWidth = '150px';
  el.style.maxHeight = '120px';
  el.style.objectFit = 'contain';
  el.style.display = 'block';
  el.style.margin = '0 auto';
  el.draggable = true;
}

function sanitizeFileName(rawName, index) {
  const cleaned = (rawName || '').trim().replace(/[\\/:*?"<>|]+/g, '_');
  if (!cleaned) return `image-${index}.jpg`;
  return /\.[a-z0-9]+$/i.test(cleaned) ? cleaned : `${cleaned}.jpg`;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function estimateBase64SizeInKB(src) {
  if (!src || !src.startsWith('data:')) return 0;
  const marker = ';base64,';
  const idx = src.indexOf(marker);
  if (idx === -1) return 0;
  const base64Data = src.slice(idx + marker.length);
  const padding = base64Data.endsWith('==') ? 2 : base64Data.endsWith('=') ? 1 : 0;
  const bytes = Math.max(0, (base64Data.length * 3) / 4 - padding);
  return bytes / 1024;
}

function canvasToBlobAsync(canvas, type = 'image/jpeg', quality = 0.85) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('canvas.toBlob returned null'));
      }, type, quality);
    } catch (err) {
      reject(err);
    }
  });
}

async function elementToCanvas(el) {
  if (el instanceof HTMLCanvasElement) {
    const copy = document.createElement('canvas');
    copy.width = el.width;
    copy.height = el.height;
    copy.getContext('2d').drawImage(el, 0, 0);
    return copy;
  }

  if (el instanceof HTMLImageElement) {
    if (!el.complete) {
      await new Promise((res, rej) => {
        el.onload = res;
        el.onerror = rej;
      });
    }

    const canvas = document.createElement('canvas');
    canvas.width = el.naturalWidth || el.width;
    canvas.height = el.naturalHeight || el.height;
    canvas.getContext('2d').drawImage(el, 0, 0);
    return canvas;
  }

  throw new Error('Unsupported element type');
}

async function findBestJPEGQuality(canvas, targetKB) {
  let low = 0.05;
  let high = 1.0;
  let bestBlob = await canvasToBlobAsync(canvas, 'image/jpeg', 0.8);

  for (let i = 0; i < 10; i++) {
    const mid = (low + high) / 2;
    const blob = await canvasToBlobAsync(canvas, 'image/jpeg', mid);
    const sizeKB = blob.size / 1024;

    if (sizeKB <= targetKB) {
      bestBlob = blob;
      low = mid;
    } else {
      high = mid;
    }
  }

  return bestBlob;
}

async function compressToTargetKB(sourceCanvas, targetKB) {
  let blob = await findBestJPEGQuality(sourceCanvas, targetKB);
  if (blob.size / 1024 <= targetKB) {
    return { blob, scaled: false };
  }

  // If quality alone is still above targetKB, progressively scale down dimensions
  let scale = 0.85;
  let scaled = false;

  while (blob.size / 1024 > targetKB && scale >= 0.15) {
    const resized = document.createElement('canvas');
    resized.width = Math.max(1, Math.round(sourceCanvas.width * scale));
    resized.height = Math.max(1, Math.round(sourceCanvas.height * scale));
    resized.getContext('2d').drawImage(sourceCanvas, 0, 0, resized.width, resized.height);

    blob = await findBestJPEGQuality(resized, targetKB);
    scaled = true;
    scale *= 0.8;
  }

  return { blob, scaled };
}

function googlesearch(){
const query = document.querySelector("#output").innerText;
const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
window.open(searchUrl, '_blank');
}

/**
 * Reads from 'canvas#canvas', processes text and bounding boxes, 
 * creates/appends a container via JS if missing, and appends the SVG inside it.
 */

// OCRPool wrapper for CDN-loaded Tesseract.js
const OCRPool = {
    _workerPromise: null,
    async getWorker() {
        if (!this._workerPromise) {
            this._workerPromise = (async () => {
                // Initialize worker for English (v5 syntax)
                const worker = await Tesseract.createWorker('eng');
                return worker;
            })();
        }
        return this._workerPromise;
    }
};

async function convertCanvasToSVGline(mode = 'line', sampleColors = false, targetContainer = null) {
    const sourceCanvas = document.getElementById('canvas');
    if (!sourceCanvas) throw new Error("Canvas element with ID 'canvas' not found.");

    const w = sourceCanvas.width;
    const h = sourceCanvas.height;
    if (w === 0 || h === 0) throw new Error("Canvas has invalid dimensions (width or height is 0).");

    const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error("Failed to get 2D context from canvas.");

    const SVG_NS = "http://www.w3.org/2000/svg";
    const A4_WIDTH_PX = 794;
    const A4_HEIGHT_PX = 1123;

    // Uniform scale calculation to maintain aspect ratio on A4
    const scale = Math.min(A4_WIDTH_PX / w, A4_HEIGHT_PX / h);
    const offsetX = (A4_WIDTH_PX - (w * scale)) / 2;
    const offsetY = (A4_HEIGHT_PX - (h * scale)) / 2;

    // Cache pixel data once
    let mainImgData;
    try {
        mainImgData = ctx.getImageData(0, 0, w, h);
    } catch (e) {
        throw new Error(`Failed to retrieve canvas image data: ${e.message}`);
    }
    const data = mainImgData.data;

    // Text Normalization
    const fixText = (str) => (str || '')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .replace(/([a-zA-Z])(\d)/g, '$1 $2')
        .replace(/(\d)([a-zA-Z])/g, '$1 $2')
        .trim();

    // Non-lossy CCL Bounding Box Extraction
    function computeCCL(dilationX = 4) {
        const binaryMap = new Uint8Array(w * h);

        for (let i = 0, len = data.length; i < len; i += 4) {
            const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
            binaryMap[i >> 2] = lum < 180 ? 1 : 0; // Increased tolerance for lighter text
        }

        const dilatedMap = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                if (binaryMap[rowOffset + x] === 1) {
                    const startX = Math.max(0, x - dilationX);
                    const endX = Math.min(w - 1, x + dilationX);
                    for (let nx = startX; nx <= endX; nx++) {
                        dilatedMap[rowOffset + nx] = 1;
                    }
                }
            }
        }

        const labels = new Int32Array(w * h);
        const parent = [0];
        let nextLabel = 1;

        const find = (i) => {
            let root = i;
            while (root !== parent[root]) root = parent[root];
            let curr = i;
            while (curr !== root) {
                let nxt = parent[curr];
                parent[curr] = root;
                curr = nxt;
            }
            return root;
        };

        const union = (i, j) => {
            const rootI = find(i);
            const rootJ = find(j);
            if (rootI !== rootJ) parent[rootI] = rootJ;
        };

        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                const idx = rowOffset + x;
                if (!dilatedMap[idx]) continue;

                const west = x > 0 ? labels[idx - 1] : 0;
                const north = y > 0 ? labels[idx - w] : 0;

                if (!west && !north) {
                    labels[idx] = nextLabel;
                    parent[nextLabel] = nextLabel;
                    nextLabel++;
                } else if (west && !north) {
                    labels[idx] = west;
                } else if (!west && north) {
                    labels[idx] = north;
                } else {
                    labels[idx] = west;
                    union(west, north);
                }
            }
        }

        const boxMap = {};
        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                const idx = rowOffset + x;
                const label = labels[idx];
                if (!label) continue;
                const root = find(label);
                
                let b = boxMap[root];
                if (!b) {
                    b = boxMap[root] = { x0: x, y0: y, x1: x, y1: y, count: 0 };
                }
                if (x < b.x0) b.x0 = x;
                if (x > b.x1) b.x1 = x;
                if (y < b.y0) b.y0 = y;
                if (y > b.y1) b.y1 = y;
                b.count++;
            }
        }

        // Relaxed thresholds to preserve small punctuation, thin fonts, and wide multi-word lines
        return Object.values(boxMap).filter(b => {
            const boxH = b.y1 - b.y0;
            return b.count > 1 && boxH >= 2;
        });
    }

    // Efficient Color Sampler
    function sampleColor(bbox) {
        const bx = Math.max(0, Math.floor(bbox.x0));
        const by = Math.max(0, Math.floor(bbox.y0));
        const bx1 = Math.min(w, Math.ceil(bbox.x1));
        const by1 = Math.min(h, Math.ceil(bbox.y1));

        let rSum = 0, gSum = 0, bSum = 0, count = 0;

        for (let y = by; y < by1; y++) {
            const rowOffset = y * w;
            for (let x = bx; x < bx1; x++) {
                const i = (rowOffset + x) * 4;
                const r = data[i], g = data[i + 1], b = data[i + 2];
                if ((0.2126 * r + 0.7152 * g + 0.0722 * b) < 180) {
                    rSum += r; gSum += g; bSum += b;
                    count++;
                }
            }
        }
        return count === 0 ? "#000000" : `rgb(${Math.round(rSum / count)},${Math.round(gSum / count)},${Math.round(bSum / count)})`;
    }

    // Robust Bounding Box Matcher
    function getMatchedBox(wordBbox, cclBoxes) {
        let bestMatch = null, maxOverlap = 0;
        const wArea = Math.max(1, (wordBbox.x1 - wordBbox.x0) * (wordBbox.y1 - wordBbox.y0));

        for (const box of cclBoxes) {
            const interX0 = Math.max(wordBbox.x0, box.x0);
            const interY0 = Math.max(wordBbox.y0, box.y0);
            const interX1 = Math.min(wordBbox.x1, box.x1);
            const interY1 = Math.min(wordBbox.y1, box.y1);

            if (interX1 > interX0 && interY1 > interY0) {
                const overlap = (interX1 - interX0) * (interY1 - interY0);
                if (overlap > maxOverlap) {
                    maxOverlap = overlap;
                    bestMatch = box;
                }
            }
        }

        if (bestMatch && (maxOverlap / wArea > 0.15)) {
            const matchH = bestMatch.y1 - bestMatch.y0;
            const origH = wordBbox.y1 - wordBbox.y0;
            if (matchH > origH * 3) return wordBbox;
            return { x0: bestMatch.x0, y0: bestMatch.y0, x1: bestMatch.x1, y1: bestMatch.y1 };
        }
        
        return wordBbox;
    }

    // Binarize Canvas for OCR cleanly
    const binarizedCanvas = document.createElement('canvas');
    binarizedCanvas.width = w;
    binarizedCanvas.height = h;
    const bCtx = binarizedCanvas.getContext('2d');
    const bImgData = bCtx.createImageData(w, h);
    
    for (let i = 0, len = data.length; i < len; i += 4) {
        const v = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) < 180 ? 0 : 255;
        bImgData.data[i] = bImgData.data[i + 1] = bImgData.data[i + 2] = v;
        bImgData.data[i + 3] = 255;
    }
    bCtx.putImageData(bImgData, 0, 0);

    const cclBoxes = mode === 'word' ? computeCCL() : [];
    
    // Validate OCRPool availability
    if (typeof OCRPool === 'undefined' || typeof OCRPool.getWorker !== 'function') {
        throw new Error("OCRPool is not defined or initialized in the global scope.");
    }

    const worker = await OCRPool.getWorker();
    let ocrResult;
    try {
        ocrResult = await worker.recognize(binarizedCanvas);
    } finally {
        if (typeof OCRPool.releaseWorker === 'function') {
            OCRPool.releaseWorker(worker);
        }
    }

    if (!ocrResult || !ocrResult.data) {
        throw new Error("OCR recognition failed to return valid data.");
    }

    // Build A4 Root SVG Node
    const svgEl = document.createElementNS(SVG_NS, "svg");
    svgEl.setAttribute("xmlns", SVG_NS);
    svgEl.setAttribute("viewBox", `0 0 ${A4_WIDTH_PX} ${A4_HEIGHT_PX}`);
    svgEl.setAttribute("width", "210mm");
    svgEl.setAttribute("height", "297mm");

    // White Sheet Background
    const bgRect = document.createElementNS(SVG_NS, "rect");
    bgRect.setAttribute("width", A4_WIDTH_PX);
    bgRect.setAttribute("height", A4_HEIGHT_PX);
    bgRect.setAttribute("fill", "#ffffff");
    svgEl.appendChild(bgRect);

    // Scaled Group Wrapper
    const pageGroup = document.createElementNS(SVG_NS, "g");
    pageGroup.setAttribute("transform", `translate(${offsetX}, ${offsetY}) scale(${scale})`);
    svgEl.appendChild(pageGroup);

    const items = mode === 'line' ? ocrResult.data.lines : ocrResult.data.words;
    
    // Lowered minConfidence to zero to prevent skipping valid low-confidence OCR lines
    const minConfidence = 0; 

    // DocumentFragment for performance optimization
    const fragment = document.createDocumentFragment();

    items.forEach(item => {
        const cleanText = fixText(item.text);
        if (item.confidence < minConfidence || !cleanText) return;

        const bbox = (mode === 'word' && cclBoxes.length > 0) ? getMatchedBox(item.bbox, cclBoxes) : item.bbox;
        
        // Ensure non-zero height to prevent math errors
        const boxH = Math.max(2, bbox.y1 - bbox.y0);

        // Clamp font size safely
        const fontSize = Math.min(Math.max(boxH * 0.75, 6), 150);
        const textColor = sampleColors ? sampleColor(bbox) : "#000000";

        const svgText = document.createElementNS(SVG_NS, "text");
        svgText.setAttribute("x", bbox.x0);
        svgText.setAttribute("y", bbox.y1 - (boxH * 0.15));
        svgText.setAttribute("font-size", `${fontSize}px`);
        svgText.setAttribute("font-family", "Arial, sans-serif");
        svgText.setAttribute("fill", textColor);
        svgText.textContent = cleanText;

        fragment.appendChild(svgText);
    });

    pageGroup.appendChild(fragment);

    // Container Resolution
    let container = null;
    if (targetContainer) {
        container = typeof targetContainer === 'string' ? document.querySelector(targetContainer) : targetContainer;
    }

    if (!container) {
        container = document.createElement('div');
        container.className = 'generated-svg-container';
        document.body.appendChild(container);
    }

    container.appendChild(svgEl);
    return svgEl;
}

async function convertCanvasToSVG(mode = 'word', sampleColors = false, targetContainer = null) {
    const sourceCanvas = document.getElementById('canvas');
    if (!sourceCanvas) throw new Error("Canvas element with ID 'canvas' not found.");

    const w = sourceCanvas.width;
    const h = sourceCanvas.height;
    if (w === 0 || h === 0) throw new Error("Canvas has invalid dimensions (width or height is 0).");

    const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error("Failed to get 2D context from canvas.");

    const SVG_NS = "http://www.w3.org/2000/svg";
    const A4_WIDTH_PX = 794;
    const A4_HEIGHT_PX = 1123;

    // Uniform scale calculation to maintain aspect ratio on A4
    const scale = Math.min(A4_WIDTH_PX / w, A4_HEIGHT_PX / h);
    const offsetX = (A4_WIDTH_PX - (w * scale)) / 2;
    const offsetY = (A4_HEIGHT_PX - (h * scale)) / 2;

    // Cache pixel data
    let mainImgData;
    try {
        mainImgData = ctx.getImageData(0, 0, w, h);
    } catch (e) {
        throw new Error(`Failed to retrieve canvas image data: ${e.message}`);
    }
    const data = mainImgData.data;

    // Text Normalization
    const fixText = (str) => (str || '')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .replace(/([a-zA-Z])(\d)/g, '$1 $2')
        .replace(/(\d)([a-zA-Z])/g, '$1 $2')
        .trim();

    // 1. CCL Bounding Box Extraction tuned for Phrases & Words
    function computeCCL(dilationX = 8, dilationY = 1) {
        const binaryMap = new Uint8Array(w * h);

        // Binarization: Identify dark text pixels
        for (let i = 0, len = data.length; i < len; i += 4) {
            const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
            binaryMap[i >> 2] = lum < 140 ? 1 : 0;
        }

        // Morphological Dilation: Connect neighboring character components into words/phrases
        const dilatedMap = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                if (binaryMap[rowOffset + x] === 1) {
                    const startX = Math.max(0, x - dilationX);
                    const endX = Math.min(w - 1, x + dilationX);
                    const startY = Math.max(0, y - dilationY);
                    const endY = Math.min(h - 1, y + dilationY);

                    for (let ny = startY; ny <= endY; ny++) {
                        const nRow = ny * w;
                        for (let nx = startX; nx <= endX; nx++) {
                            dilatedMap[nRow + nx] = 1;
                        }
                    }
                }
            }
        }

        // Two-Pass CCL (Union-Find)
        const labels = new Int32Array(w * h);
        const parent = [0];
        let nextLabel = 1;

        const find = (i) => {
            let root = i;
            while (root !== parent[root]) root = parent[root];
            let curr = i;
            while (curr !== root) {
                let nxt = parent[curr];
                parent[curr] = root;
                curr = nxt;
            }
            return root;
        };

        const union = (i, j) => {
            const rootI = find(i);
            const rootJ = find(j);
            if (rootI !== rootJ) parent[rootI] = rootJ;
        };

        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                const idx = rowOffset + x;
                if (!dilatedMap[idx]) continue;

                const west = x > 0 ? labels[idx - 1] : 0;
                const north = y > 0 ? labels[idx - w] : 0;

                if (!west && !north) {
                    labels[idx] = nextLabel;
                    parent[nextLabel] = nextLabel;
                    nextLabel++;
                } else if (west && !north) {
                    labels[idx] = west;
                } else if (!west && north) {
                    labels[idx] = north;
                } else {
                    labels[idx] = west;
                    union(west, north);
                }
            }
        }

        const boxMap = {};
        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                const idx = rowOffset + x;
                const label = labels[idx];
                if (!label) continue;
                const root = find(label);
                
                let b = boxMap[root];
                if (!b) {
                    b = boxMap[root] = { x0: x, y0: y, x1: x, y1: y, count: 0 };
                }
                if (x < b.x0) b.x0 = x;
                if (x > b.x1) b.x1 = x;
                if (y < b.y0) b.y0 = y;
                if (y > b.y1) b.y1 = y;
                b.count++;
            }
        }

        return Object.values(boxMap).filter(b => {
            const boxW = b.x1 - b.x0;
            const boxH = b.y1 - b.y0;
            const aspect = boxW / (boxH || 1);
            return b.count > 5 && boxH >= 3 && boxH <= 300 && aspect > 0.05 && aspect < 100;
        });
    }

    // Color Sampler
    function sampleColor(bbox) {
        const bx = Math.max(0, Math.floor(bbox.x0));
        const by = Math.max(0, Math.floor(bbox.y0));
        const bx1 = Math.min(w, Math.ceil(bbox.x1));
        const by1 = Math.min(h, Math.ceil(bbox.y1));

        let rSum = 0, gSum = 0, bSum = 0, count = 0;

        for (let y = by; y < by1; y++) {
            const rowOffset = y * w;
            for (let x = bx; x < bx1; x++) {
                const i = (rowOffset + x) * 4;
                const r = data[i], g = data[i + 1], b = data[i + 2];
                if ((0.2126 * r + 0.7152 * g + 0.0722 * b) < 180) {
                    rSum += r; gSum += g; bSum += b;
                    count++;
                }
            }
        }
        return count === 0 ? "#000000" : `rgb(${Math.round(rSum / count)},${Math.round(gSum / count)},${Math.round(bSum / count)})`;
    }

    // 2. Bounding Box Matcher to refine line/word position using CCL boundaries
    function getMatchedBox(itemBbox, cclBoxes) {
        let bestMatch = null, maxOverlap = 0;
        const itemArea = Math.max(1, (itemBbox.x1 - itemBbox.x0) * (itemBbox.y1 - itemBbox.y0));

        for (const box of cclBoxes) {
            const interX0 = Math.max(itemBbox.x0, box.x0);
            const interY0 = Math.max(itemBbox.y0, box.y0);
            const interX1 = Math.min(itemBbox.x1, box.x1);
            const interY1 = Math.min(itemBbox.y1, box.y1);

            if (interX1 > interX0 && interY1 > interY0) {
                const overlap = (interX1 - interX0) * (interY1 - interY0);
                if (overlap > maxOverlap) {
                    maxOverlap = overlap;
                    bestMatch = box;
                }
            }
        }

        if (bestMatch && (maxOverlap / itemArea > 0.2)) {
            return {
                x0: Math.min(itemBbox.x0, bestMatch.x0),
                y0: Math.min(itemBbox.y0, bestMatch.y0),
                x1: Math.max(itemBbox.x1, bestMatch.x1),
                y1: Math.max(itemBbox.y1, bestMatch.y1)
            };
        }
        
        return itemBbox;
    }

    // Binarize Canvas for OCR
    const binarizedCanvas = document.createElement('canvas');
    binarizedCanvas.width = w;
    binarizedCanvas.height = h;
    const bCtx = binarizedCanvas.getContext('2d');
    const bImgData = bCtx.createImageData(w, h);
    
    for (let i = 0, len = data.length; i < len; i += 4) {
        const v = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) < 140 ? 0 : 255;
        bImgData.data[i] = bImgData.data[i + 1] = bImgData.data[i + 2] = v;
        bImgData.data[i + 3] = 255;
    }
    bCtx.putImageData(bImgData, 0, 0);

    // Compute CCL boxes for phrase/word detection
    const cclBoxes = computeCCL(8, 1);
    
    // Validate OCRPool
    if (typeof OCRPool === 'undefined' || typeof OCRPool.getWorker !== 'function') {
        throw new Error("OCRPool is not defined or initialized in the global scope.");
    }

    const worker = await OCRPool.getWorker();
    let ocrResult;
    try {
        ocrResult = await worker.recognize(binarizedCanvas);
    } finally {
        if (typeof OCRPool.releaseWorker === 'function') {
            OCRPool.releaseWorker(worker);
        }
    }

    if (!ocrResult || !ocrResult.data) {
        throw new Error("OCR recognition failed to return valid data.");
    }

    // 3. Build A4 SVG Node
    const svgEl = document.createElementNS(SVG_NS, "svg");
    svgEl.setAttribute("xmlns", SVG_NS);
    svgEl.setAttribute("viewBox", `0 0 ${A4_WIDTH_PX} ${A4_HEIGHT_PX}`);
    svgEl.setAttribute("width", "210mm");
    svgEl.setAttribute("height", "297mm");

    const bgRect = document.createElementNS(SVG_NS, "rect");
    bgRect.setAttribute("width", A4_WIDTH_PX);
    bgRect.setAttribute("height", A4_HEIGHT_PX);
    bgRect.setAttribute("fill", "#ffffff");
    svgEl.appendChild(bgRect);

    const pageGroup = document.createElementNS(SVG_NS, "g");
    pageGroup.setAttribute("transform", `translate(${offsetX}, ${offsetY}) scale(${scale})`);
    svgEl.appendChild(pageGroup);

    // Filter word-level OCR items from lines
    const lines = ocrResult.data.lines || [];
    const minConfidence = 30;
    const fragment = document.createDocumentFragment();

    lines.forEach(lineItem => {
        if (!lineItem.words || lineItem.words.length === 0) return;

        lineItem.words.forEach(wordItem => {
            const cleanText = fixText(wordItem.text);
            if (wordItem.confidence < minConfidence || !cleanText) return;

            // Match word bounding box with CCL for precise coordinates
            const bbox = cclBoxes.length > 0 ? getMatchedBox(wordItem.bbox, cclBoxes) : wordItem.bbox;
            const boxH = Math.max(2, bbox.y1 - bbox.y0);

            const fontSize = Math.min(Math.max(boxH * 0.75, 6), 150);
            const textColor = sampleColors ? sampleColor(bbox) : "#000000";

            const svgText = document.createElementNS(SVG_NS, "text");
            svgText.setAttribute("x", bbox.x0);
            svgText.setAttribute("y", bbox.y1 - (boxH * 0.15));
            svgText.setAttribute("font-size", `${fontSize}px`);
            svgText.setAttribute("font-family", "Arial, sans-serif");
            svgText.setAttribute("fill", textColor);
            svgText.textContent = cleanText;

            fragment.appendChild(svgText);
        });
    });

    pageGroup.appendChild(fragment);

    // Container Resolution
    let container = null;
    if (targetContainer) {
        container = typeof targetContainer === 'string' ? document.querySelector(targetContainer) : targetContainer;
    }

    if (!container) {
        container = document.createElement('div');
        container.className = 'generated-svg-container';
        document.body.appendChild(container);
    }

    container.appendChild(svgEl);
    return svgEl;
}


async function convertCanvasToSVGBlock(mode = 'block', sampleColors = false, targetContainer = null) {
    const sourceCanvas = document.getElementById('canvas');
    if (!sourceCanvas) throw new Error("Canvas element with ID 'canvas' not found.");

    const w = sourceCanvas.width;
    const h = sourceCanvas.height;
    if (w === 0 || h === 0) throw new Error("Canvas has invalid dimensions (width or height is 0).");

    const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error("Failed to get 2D context from canvas.");

    const SVG_NS = "http://www.w3.org/2000/svg";
    const A4_WIDTH_PX = 794;
    const A4_HEIGHT_PX = 1123;

    // Uniform scale calculation to maintain aspect ratio on A4
    const scale = Math.min(A4_WIDTH_PX / w, A4_HEIGHT_PX / h);
    const offsetX = (A4_WIDTH_PX - (w * scale)) / 2;
    const offsetY = (A4_HEIGHT_PX - (h * scale)) / 2;

    // Cache pixel data
    let mainImgData;
    try {
        mainImgData = ctx.getImageData(0, 0, w, h);
    } catch (e) {
        throw new Error(`Failed to retrieve canvas image data: ${e.message}`);
    }
    const data = mainImgData.data;

    // Text Normalization
    const fixText = (str) => (str || '')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .replace(/([a-zA-Z])(\d)/g, '$1 $2')
        .replace(/(\d)([a-zA-Z])/g, '$1 $2')
        .trim();

    // 1. CCL Bounding Box Extraction tuned for Phrases & Words
    function computeCCL(dilationX = 8, dilationY = 1) {
        const binaryMap = new Uint8Array(w * h);

        // Binarization: Identify dark text pixels
        for (let i = 0, len = data.length; i < len; i += 4) {
            const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
            binaryMap[i >> 2] = lum < 140 ? 1 : 0;
        }

        // Morphological Dilation
        const dilatedMap = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                if (binaryMap[rowOffset + x] === 1) {
                    const startX = Math.max(0, x - dilationX);
                    const endX = Math.min(w - 1, x + dilationX);
                    const startY = Math.max(0, y - dilationY);
                    const endY = Math.min(h - 1, y + dilationY);

                    for (let ny = startY; ny <= endY; ny++) {
                        const nRow = ny * w;
                        for (let nx = startX; nx <= endX; nx++) {
                            dilatedMap[nRow + nx] = 1;
                        }
                    }
                }
            }
        }

        // Two-Pass CCL
        const labels = new Int32Array(w * h);
        const parent = [0];
        let nextLabel = 1;

        const find = (i) => {
            let root = i;
            while (root !== parent[root]) root = parent[root];
            let curr = i;
            while (curr !== root) {
                let nxt = parent[curr];
                parent[curr] = root;
                curr = nxt;
            }
            return root;
        };

        const union = (i, j) => {
            const rootI = find(i);
            const rootJ = find(j);
            if (rootI !== rootJ) parent[rootI] = rootJ;
        };

        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                const idx = rowOffset + x;
                if (!dilatedMap[idx]) continue;

                const west = x > 0 ? labels[idx - 1] : 0;
                const north = y > 0 ? labels[idx - w] : 0;

                if (!west && !north) {
                    labels[idx] = nextLabel;
                    parent[nextLabel] = nextLabel;
                    nextLabel++;
                } else if (west && !north) {
                    labels[idx] = west;
                } else if (!west && north) {
                    labels[idx] = north;
                } else {
                    labels[idx] = west;
                    union(west, north);
                }
            }
        }

        const boxMap = {};
        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                const idx = rowOffset + x;
                const label = labels[idx];
                if (!label) continue;
                const root = find(label);
                
                let b = boxMap[root];
                if (!b) {
                    b = boxMap[root] = { x0: x, y0: y, x1: x, y1: y, count: 0 };
                }
                if (x < b.x0) b.x0 = x;
                if (x > b.x1) b.x1 = x;
                if (y < b.y0) b.y0 = y;
                if (y > b.y1) b.y1 = y;
                b.count++;
            }
        }

        return Object.values(boxMap).filter(b => {
            const boxW = b.x1 - b.x0;
            const boxH = b.y1 - b.y0;
            const aspect = boxW / (boxH || 1);
            return b.count > 5 && boxH >= 3 && boxH <= 300 && aspect > 0.05 && aspect < 100;
        });
    }

    // Color Sampler
    function sampleColor(bbox) {
        const bx = Math.max(0, Math.floor(bbox.x0));
        const by = Math.max(0, Math.floor(bbox.y0));
        const bx1 = Math.min(w, Math.ceil(bbox.x1));
        const by1 = Math.min(h, Math.ceil(bbox.y1));

        let rSum = 0, gSum = 0, bSum = 0, count = 0;

        for (let y = by; y < by1; y++) {
            const rowOffset = y * w;
            for (let x = bx; x < bx1; x++) {
                const i = (rowOffset + x) * 4;
                const r = data[i], g = data[i + 1], b = data[i + 2];
                if ((0.2126 * r + 0.7152 * g + 0.0722 * b) < 180) {
                    rSum += r; gSum += g; bSum += b;
                    count++;
                }
            }
        }
        return count === 0 ? "#000000" : `rgb(${Math.round(rSum / count)},${Math.round(gSum / count)},${Math.round(bSum / count)})`;
    }

    // 2. Bounding Box Matcher to refine position using CCL boundaries
    function getMatchedBox(itemBbox, cclBoxes) {
        let bestMatch = null, maxOverlap = 0;
        const itemArea = Math.max(1, (itemBbox.x1 - itemBbox.x0) * (itemBbox.y1 - itemBbox.y0));

        for (const box of cclBoxes) {
            const interX0 = Math.max(itemBbox.x0, box.x0);
            const interY0 = Math.max(itemBbox.y0, box.y0);
            const interX1 = Math.min(itemBbox.x1, box.x1);
            const interY1 = Math.min(itemBbox.y1, box.y1);

            if (interX1 > interX0 && interY1 > interY0) {
                const overlap = (interX1 - interX0) * (interY1 - interY0);
                if (overlap > maxOverlap) {
                    maxOverlap = overlap;
                    bestMatch = box;
                }
            }
        }

        if (bestMatch && (maxOverlap / itemArea > 0.2)) {
            return {
                x0: Math.min(itemBbox.x0, bestMatch.x0),
                y0: Math.min(itemBbox.y0, bestMatch.y0),
                x1: Math.max(itemBbox.x1, bestMatch.x1),
                y1: Math.max(itemBbox.y1, bestMatch.y1)
            };
        }
        
        return itemBbox;
    }

    // Binarize Canvas for OCR
    const binarizedCanvas = document.createElement('canvas');
    binarizedCanvas.width = w;
    binarizedCanvas.height = h;
    const bCtx = binarizedCanvas.getContext('2d');
    const bImgData = bCtx.createImageData(w, h);
    
    for (let i = 0, len = data.length; i < len; i += 4) {
        const v = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) < 140 ? 0 : 255;
        bImgData.data[i] = bImgData.data[i + 1] = bImgData.data[i + 2] = v;
        bImgData.data[i + 3] = 255;
    }
    bCtx.putImageData(bImgData, 0, 0);

    const cclBoxes = computeCCL(8, 1);
    
    if (typeof OCRPool === 'undefined' || typeof OCRPool.getWorker !== 'function') {
        throw new Error("OCRPool is not defined or initialized in the global scope.");
    }

    const worker = await OCRPool.getWorker();
    let ocrResult;
    try {
        ocrResult = await worker.recognize(binarizedCanvas);
    } finally {
        if (typeof OCRPool.releaseWorker === 'function') {
            OCRPool.releaseWorker(worker);
        }
    }

    if (!ocrResult || !ocrResult.data) {
        throw new Error("OCR recognition failed to return valid data.");
    }

    // 3. Build A4 SVG Node
    const svgEl = document.createElementNS(SVG_NS, "svg");
    svgEl.setAttribute("xmlns", SVG_NS);
    svgEl.setAttribute("viewBox", `0 0 ${A4_WIDTH_PX} ${A4_HEIGHT_PX}`);
    svgEl.setAttribute("width", "210mm");
    svgEl.setAttribute("height", "297mm");

    const bgRect = document.createElementNS(SVG_NS, "rect");
    bgRect.setAttribute("width", A4_WIDTH_PX);
    bgRect.setAttribute("height", A4_HEIGHT_PX);
    bgRect.setAttribute("fill", "#ffffff");
    svgEl.appendChild(bgRect);

    const pageGroup = document.createElementNS(SVG_NS, "g");
    pageGroup.setAttribute("transform", `translate(${offsetX}, ${offsetY}) scale(${scale})`);
    svgEl.appendChild(pageGroup);

    // Process Block-Level OCR items correctly
    const blocks = ocrResult.data.blocks || [];
    const minConfidence = 30;
    const fragment = document.createDocumentFragment();

    blocks.forEach(blockItem => {
        const cleanText = fixText(blockItem.text);
        if (blockItem.confidence < minConfidence || !cleanText) return;

        const linesInBlock = cleanText.split(/\r?\n/).filter(line => line.trim().length > 0);
        if (linesInBlock.length === 0) return;

        // Match block bounding box
        const bbox = cclBoxes.length > 0 ? getMatchedBox(blockItem.bbox, cclBoxes) : blockItem.bbox;
        const totalBoxH = Math.max(2, bbox.y1 - bbox.y0);

        // Key Fix: Calculate height per line instead of using full block height
        let lineH = totalBoxH / linesInBlock.length;
        if (blockItem.paragraphs && blockItem.paragraphs.length > 0) {
            // If Tesseract line data is available, compute average height of child lines
            let totalLineHeights = 0, countLines = 0;
            blockItem.paragraphs.forEach(p => {
                if (p.lines) {
                    p.lines.forEach(l => {
                        totalLineHeights += (l.bbox.y1 - l.bbox.y0);
                        countLines++;
                    });
                }
            });
            if (countLines > 0) lineH = totalLineHeights / countLines;
        }

        // Clamp single-line font size to sensible limits
        const fontSize = Math.min(Math.max(lineH * 0.75, 6), 40);
        const lineSpacing = fontSize * 1.2;
        const textColor = sampleColors ? sampleColor(bbox) : "#000000";

        const svgText = document.createElementNS(SVG_NS, "text");
        svgText.setAttribute("x", bbox.x0);
        svgText.setAttribute("y", bbox.y0 + fontSize); // First line baseline position
        svgText.setAttribute("font-size", `${fontSize}px`);
        svgText.setAttribute("font-family", "Arial, sans-serif");
        svgText.setAttribute("fill", textColor);

        linesInBlock.forEach((lineText, index) => {
            const tspan = document.createElementNS(SVG_NS, "tspan");
            tspan.setAttribute("x", bbox.x0);
            if (index > 0) {
                tspan.setAttribute("dy", `${lineSpacing}px`);
            }
            tspan.textContent = lineText;
            svgText.appendChild(tspan);
        });

        fragment.appendChild(svgText);
    });

    pageGroup.appendChild(fragment);

    // Container Resolution
    let container = null;
    if (targetContainer) {
        container = typeof targetContainer === 'string' ? document.querySelector(targetContainer) : targetContainer;
    }

    if (!container) {
        container = document.createElement('div');
        container.className = 'generated-svg-container';
        document.body.appendChild(container);
    }

    container.appendChild(svgEl);
    return svgEl;
}

async function convertCanvasToSVGMulti(mode = 'word', sampleColors = false, targetContainer = null) {
    // 1. Validation & Setup
    if (typeof mode !== 'string' || !['word', 'line'].includes(mode)) {
        mode = 'word';
    }

    const sourceCanvas = document.getElementById('canvas');
    if (!sourceCanvas) throw new Error("Canvas element with ID 'canvas' not found.");

    const w = sourceCanvas.width;
    const h = sourceCanvas.height;
    if (w === 0 || h === 0) throw new Error("Canvas has invalid dimensions (width or height is 0).");

    const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error("Failed to get 2D context from canvas.");

    const SVG_NS = "http://www.w3.org/2000/svg";
    const A4_WIDTH_PX = 794;
    const A4_HEIGHT_PX = 1123;

    const scale = Math.min(A4_WIDTH_PX / w, A4_HEIGHT_PX / h);
    const offsetX = (A4_WIDTH_PX - (w * scale)) / 2;
    const offsetY = (A4_HEIGHT_PX - (h * scale)) / 2;

    let mainImgData;
    try {
        mainImgData = ctx.getImageData(0, 0, w, h);
    } catch (e) {
        throw new Error(`Failed to retrieve canvas image data: ${e.message}`);
    }
    const data = mainImgData.data;

    // Safe text cleaner that preserves intentional spaces
    const fixText = (str) => (str || '')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .trim();

    // 2. High-Speed Downscaled CCL (Fast Anchor Generation)
    function computeCCL(dilationX = 2) {
        const scaleFactor = 0.5;
        const dw = Math.max(1, Math.round(w * scaleFactor));
        const dh = Math.max(1, Math.round(h * scaleFactor));

        const binaryMap = new Uint8Array(dw * dh);
        for (let dy = 0; dy < dh; dy++) {
            const sy = Math.min(h - 1, Math.floor(dy / scaleFactor));
            const srcRowOffset = sy * w;
            const destRowOffset = dy * dw;
            for (let dx = 0; dx < dw; dx++) {
                const sx = Math.min(w - 1, Math.floor(dx / scaleFactor));
                const i = (srcRowOffset + sx) * 4;
                const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
                binaryMap[destRowOffset + dx] = lum < 140 ? 1 : 0;
            }
        }

        const dilatedMap = new Uint8Array(dw * dh);
        for (let y = 0; y < dh; y++) {
            const rowOffset = y * dw;
            for (let x = 0; x < dw; x++) {
                if (binaryMap[rowOffset + x] === 1) {
                    const startX = Math.max(0, x - dilationX);
                    const endX = Math.min(dw - 1, x + dilationX);
                    for (let nx = startX; nx <= endX; nx++) {
                        dilatedMap[rowOffset + nx] = 1;
                    }
                }
            }
        }

        const labels = new Int32Array(dw * dh);
        const parent = [0];
        let nextLabel = 1;

        const find = (i) => {
            let root = i;
            while (root !== parent[root]) root = parent[root];
            let curr = i;
            while (curr !== root) {
                let nxt = parent[curr];
                parent[curr] = root;
                curr = nxt;
            }
            return root;
        };

        const union = (i, j) => {
            const rootI = find(i);
            const rootJ = find(j);
            if (rootI !== rootJ) parent[rootI] = rootJ;
        };

        for (let y = 0; y < dh; y++) {
            const rowOffset = y * dw;
            for (let x = 0; x < dw; x++) {
                const idx = rowOffset + x;
                if (!dilatedMap[idx]) continue;
                const west = x > 0 ? labels[idx - 1] : 0;
                const north = y > 0 ? labels[idx - dw] : 0;

                if (!west && !north) {
                    labels[idx] = nextLabel;
                    parent[nextLabel] = nextLabel;
                    nextLabel++;
                } else if (west && !north) {
                    labels[idx] = west;
                } else if (!west && north) {
                    labels[idx] = north;
                } else {
                    labels[idx] = west;
                    union(west, north);
                }
            }
        }

        const boxMap = {};
        for (let y = 0; y < dh; y++) {
            const rowOffset = y * dw;
            for (let x = 0; x < dw; x++) {
                const idx = rowOffset + x;
                const label = labels[idx];
                if (!label) continue;
                const root = find(label);
                
                let b = boxMap[root];
                if (!b) {
                    b = boxMap[root] = { x0: x, y0: y, x1: x, y1: y, count: 0 };
                }
                if (x < b.x0) b.x0 = x;
                if (x > b.x1) b.x1 = x;
                if (y < b.y0) b.y0 = y;
                if (y > b.y1) b.y1 = y;
                b.count++;
            }
        }

        const invScale = 1 / scaleFactor;
        return Object.values(boxMap).map(b => ({
            x0: b.x0 * invScale,
            y0: b.y0 * invScale,
            x1: b.x1 * invScale,
            y1: b.y1 * invScale,
            count: b.count
        })).filter(b => {
            const boxW = b.x1 - b.x0;
            const boxH = b.y1 - b.y0;
            const aspect = boxW / (boxH || 1);
            return b.count > 1 && boxH >= 3 && boxH <= 300 && aspect > 0.05 && aspect < 50;
        });
    }

    const cclBoxes = computeCCL();

    // Replace your existing createFilteredCanvas function with this advanced version
function createFilteredCanvas(source, options = {}) {
    const { mode = 'binary', blurRadius = 0, thresholdRatio = 0.85, windowSize = 15 } = options;
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = w;
    tempCanvas.height = h;
    const tempCtx = tempCanvas.getContext('2d', { willReadFrequently: true });

    tempCtx.drawImage(source, 0, 0);
    const frame = tempCtx.getImageData(0, 0, w, h);
    const pData = frame.data;
    
    // Extract grayscale luminance map
    const lumMap = new Float32Array(w * h);
    for (let i = 0, len = pData.length; i < len; i += 4) {
        lumMap[i / 4] = 0.2126 * pData[i] + 0.7152 * pData[i + 1] + 0.0722 * pData[i + 2];
    }

    if (mode === 'adaptive') {
        // --- 1. ADAPTIVE LOCAL THRESHOLDING (Best for uneven lighting & shadows) ---
        // Build an integral image for O(1) box-average calculations
        const integral = new Float64Array(w * h);
        for (let y = 0; y < h; y++) {
            let sum = 0;
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                sum += lumMap[rowOffset + x];
                integral[rowOffset + x] = sum + (y > 0 ? integral[(y - 1) * w + x] : 0);
            }
        }

        const s2 = Math.floor(windowSize / 2);
        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                const x1 = Math.max(0, x - s2);
                const x2 = Math.min(w - 1, x + s2);
                const y1 = Math.max(0, y - s2);
                const y2 = Math.min(h - 1, y + s2);
                
                const count = (x2 - x1 + 1) * (y2 - y1 + 1);
                
                // Sum area lookup from integral image
                const sum = integral[y2 * w + x2] 
                          - (y1 > 0 ? integral[(y1 - 1) * w + x2] : 0) 
                          - (x1 > 0 ? integral[y2 * w + (x1 - 1)] : 0) 
                          + ((y1 > 0 && x1 > 0) ? integral[(y1 - 1) * w + (x1 - 1)] : 0);

                const idx = (rowOffset + x) * 4;
                const localAvg = sum / count;
                const v = lumMap[rowOffset + x] < (localAvg * thresholdRatio) ? 0 : 255;
                
                pData[idx] = pData[idx + 1] = pData[idx + 2] = v;
                pData[idx + 3] = 255;
            }
        }
    } else {
        // --- 2. STANDARD / GLOBAL PROFILES ---
        let cssFilters = [];
        if (options.invert) cssFilters.push('invert(100%)');
        if (blurRadius > 0) cssFilters.push(`blur(${blurRadius}px)`);
        
        if (cssFilters.length > 0) {
            tempCtx.filter = cssFilters.join(' ');
            tempCtx.drawImage(source, 0, 0);
            const reframed = tempCtx.getImageData(0, 0, w, h);
            for (let i = 0, len = reframed.data.length; i < len; i += 4) {
                pData[i] = reframed.data[i];
                pData[i+1] = reframed.data[i+1];
                pData[i+2] = reframed.data[i+2];
            }
        }

        const threshold = options.threshold || 140;
        for (let i = 0, len = pData.length; i < len; i += 4) {
            const lum = 0.2126 * pData[i] + 0.7152 * pData[i + 1] + 0.0722 * pData[i + 2];
            const v = lum < threshold ? 0 : 255;
            pData[i] = pData[i + 1] = pData[i + 2] = v;
            pData[i + 3] = 255;
        }
    }

    tempCtx.putImageData(frame, 0, 0);
    return tempCanvas;
}

    function sampleColor(bbox) {
        const bx = Math.max(0, Math.floor(bbox.x0));
        const by = Math.max(0, Math.floor(bbox.y0));
        const bx1 = Math.min(w, Math.ceil(bbox.x1));
        const by1 = Math.min(h, Math.ceil(bbox.y1));

        let rSum = 0, gSum = 0, bSum = 0, count = 0;
        for (let y = by; y < by1; y++) {
            const rowOffset = y * w;
            for (let x = bx; x < bx1; x++) {
                const i = (rowOffset + x) * 4;
                const r = data[i], g = data[i + 1], b = data[i + 2];
                if ((0.2126 * r + 0.7152 * g + 0.0722 * b) < 180) {
                    rSum += r; gSum += g; bSum += b;
                    count++;
                }
            }
        }
        return count === 0 ? "#000000" : `rgb(${Math.round(rSum / count)},${Math.round(gSum / count)},${Math.round(bSum / count)})`;
    }

    const matchCache = new Map();
    function getMatchedBox(wordBbox) {
        if (!wordBbox) return { x0: 0, y0: 0, x1: 0, y1: 0 };
        if (cclBoxes.length === 0) return wordBbox;

        const cacheKey = `${wordBbox.x0},${wordBbox.y0},${wordBbox.x1},${wordBbox.y1}`;
        if (matchCache.has(cacheKey)) return matchCache.get(cacheKey);

        let bestMatch = null, maxOverlap = 0;
        const wArea = Math.max(1, (wordBbox.x1 - wordBbox.x0) * (wordBbox.y1 - wordBbox.y0));

        for (const box of cclBoxes) {
            const interX0 = Math.max(wordBbox.x0, box.x0);
            const interY0 = Math.max(wordBbox.y0, box.y0);
            const interX1 = Math.min(wordBbox.x1, box.x1);
            const interY1 = Math.min(wordBbox.y1, box.y1);

            if (interX1 > interX0 && interY1 > interY0) {
                const overlap = (interX1 - interX0) * (interY1 - interY0);
                if (overlap > maxOverlap) {
                    maxOverlap = overlap;
                    bestMatch = box;
                }
            }
        }

        const result = (bestMatch && (maxOverlap / wArea > 0.1)) ? bestMatch : wordBbox;
        matchCache.set(cacheKey, result);
        return result;
    }

    if (typeof OCRPool === 'undefined' || typeof OCRPool.getWorker !== 'function') {
        throw new Error("OCRPool is not defined or initialized in the global scope.");
    }

    const filterProfiles = [
    { 
        name: 'Adaptive Local (Uneven Lighting)', 
        opts: { mode: 'adaptive', windowSize: 21, thresholdRatio: 0.88 } 
    },
    { 
        name: 'Standard Binary', 
        opts: { mode: 'binary', invert: false, threshold: 140 } 
    },
    { 
        name: 'High Contrast', 
        opts: { mode: 'binary', invert: false, threshold: 175 } 
    },
    { 
        name: 'Inverted Dark Mode', 
        opts: { mode: 'binary', invert: true, threshold: 140 } 
    }
];

    const anchorMap = new Map();
    const minConfidence = 20;

    // 3. Sequential Execution across Filter Profiles
    for (const profile of filterProfiles) {
        let worker = null;
        try {
            worker = await OCRPool.getWorker();
            const processedCanvas = createFilteredCanvas(sourceCanvas, profile.opts);
            const res = await worker.recognize(processedCanvas);

            if (res && res.data) {
                const items = mode === 'line' ? res.data.lines : (res.data.words || res.data.lines);
                if (items) {
                    items.forEach(item => {
                        const cleanText = fixText(item.text);
                        if (item.confidence >= minConfidence && cleanText && item.bbox) {
                            const anchorBox = getMatchedBox(item.bbox);

                            // QUANTIZE coordinates (round to nearest 4px grid) to merge cross-profile jitter duplicates
                            const qx0 = Math.round(anchorBox.x0 / 4) * 4;
                            const qy0 = Math.round(anchorBox.y0 / 4) * 4;
                            const qx1 = Math.round(anchorBox.x1 / 4) * 4;
                            const qy1 = Math.round(anchorBox.y1 / 4) * 4;
                            const anchorKey = `${qx0},${qy0},${qx1},${qy1}`;

                            const existing = anchorMap.get(anchorKey);
                            if (!existing || item.confidence > existing.confidence) {
                                anchorMap.set(anchorKey, {
                                    text: cleanText,
                                    confidence: item.confidence,
                                    bbox: anchorBox
                                });
                            }
                        }
                    });
                }
            }
        } catch (err) {
            console.warn(`OCR Profile "${profile.name}" failed:`, err);
        } finally {
            if (worker && typeof OCRPool.releaseWorker === 'function') {
                try {
                    OCRPool.releaseWorker(worker);
                } catch (e) {
                    console.error("Failed to release OCR worker:", e);
                }
            }
        }
    }

    if (anchorMap.size === 0) {
        throw new Error("Multi-pass OCR found no valid text items across filter configurations.");
    }

    // 4. Build A4 Root SVG Node & Render
    const svgEl = document.createElementNS(SVG_NS, "svg");
    svgEl.setAttribute("xmlns", SVG_NS);
    svgEl.setAttribute("viewBox", `0 0 ${A4_WIDTH_PX} ${A4_HEIGHT_PX}`);
    svgEl.setAttribute("width", "210mm");
    svgEl.setAttribute("height", "297mm");

    const bgRect = document.createElementNS(SVG_NS, "rect");
    bgRect.setAttribute("width", A4_WIDTH_PX);
    bgRect.setAttribute("height", A4_HEIGHT_PX); // Fixed assignment bug here
    bgRect.setAttribute("fill", "#ffffff");
    svgEl.appendChild(bgRect);

    const pageGroup = document.createElementNS(SVG_NS, "g");
    pageGroup.setAttribute("transform", `translate(${offsetX}, ${offsetY}) scale(${scale})`);
    svgEl.appendChild(pageGroup);

    const fragment = document.createDocumentFragment();

    anchorMap.forEach(item => {
        const bbox = item.bbox;
        const boxH = Math.max(2, bbox.y1 - bbox.y0);
        const fontSize = Math.min(Math.max(boxH * 0.75, 6), 150);
        const textColor = sampleColors ? sampleColor(bbox) : "#000000";

        const svgText = document.createElementNS(SVG_NS, "text");
        svgText.setAttribute("x", bbox.x0);
        svgText.setAttribute("y", bbox.y1 - (boxH * 0.15));
        svgText.setAttribute("font-size", `${fontSize}px`);
        svgText.setAttribute("font-family", "Arial, sans-serif");
        svgText.setAttribute("fill", textColor);
        svgText.textContent = item.text;

        fragment.appendChild(svgText);
    });

    pageGroup.appendChild(fragment);

    let container = targetContainer ? (typeof targetContainer === 'string' ? document.querySelector(targetContainer) : targetContainer) : null;
    if (!container) {
        container = document.createElement('div');
        container.className = 'generated-svg-container';
        document.body.appendChild(container);
    }

    container.appendChild(svgEl);
    return svgEl;
}
async function convertCanvasToSVGhybrid(mode = 'full-layout', sampleColors = false, targetContainer = null) {
    const sourceCanvas = document.getElementById('canvas');
    if (!sourceCanvas) throw new Error("Canvas element with ID 'canvas' not found.");

    const w = sourceCanvas.width;
    const h = sourceCanvas.height;
    if (w === 0 || h === 0) throw new Error("Canvas has invalid dimensions (width or height is 0).");

    const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error("Failed to get 2D context from canvas.");

    const SVG_NS = "http://www.w3.org/2000/svg";
    const A4_WIDTH_PX = 794;
    const A4_HEIGHT_PX = 1123;

    // Uniform scale calculation to maintain aspect ratio on A4
    const scale = Math.min(A4_WIDTH_PX / w, A4_HEIGHT_PX / h);
    const offsetX = (A4_WIDTH_PX - (w * scale)) / 2;
    const offsetY = (A4_HEIGHT_PX - (h * scale)) / 2;

    // Cache pixel data
    let mainImgData;
    try {
        mainImgData = ctx.getImageData(0, 0, w, h);
    } catch (e) {
        throw new Error(`Failed to retrieve canvas image data: ${e.message}`);
    }
    const data = mainImgData.data;

    // Text Normalization & Noise Cleaning
    const fixText = (str) => {
        if (!str) return '';
        let cleaned = str
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
            .replace(/([a-zA-Z])(\d)/g, '$1 $2')
            .replace(/(\d)([a-zA-Z])/g, '$1 $2')
            .trim();
        
        if (cleaned.length === 1 && /[^a-zA-Z0-9]/.test(cleaned)) return '';
        return cleaned;
    };

    // 1. CCL Bounding Box Extraction for Text & Non-Text Layout Shapes
    function computeLayoutComponents() {
        const binaryMap = new Uint8Array(w * h);

        // Binarization: Identify dark/non-white pixels (covers text and structural lines/borders)
        for (let i = 0, len = data.length; i < len; i += 4) {
            const r = data[i], g = data[i + 1], b = data[i + 2];
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            // Capture dark pixels or distinct colored layout lines (not pure white/near-white)
            binaryMap[i >> 2] = (lum < 240 && !(r > 240 && g > 240 && b > 240)) ? 1 : 0;
        }

        const labels = new Int32Array(w * h);
        const parent = [0];
        let nextLabel = 1;

        const find = (i) => {
            let root = i;
            while (root !== parent[root]) root = parent[root];
            let curr = i;
            while (curr !== root) {
                let nxt = parent[curr];
                parent[curr] = root;
                curr = nxt;
            }
            return root;
        };

        const union = (i, j) => {
            const rootI = find(i);
            const rootJ = find(j);
            if (rootI !== rootJ) parent[rootI] = rootJ;
        };

        // Two-Pass CCL
        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                const idx = rowOffset + x;
                if (!binaryMap[idx]) continue;

                const west = x > 0 ? labels[idx - 1] : 0;
                const north = y > 0 ? labels[idx - w] : 0;

                if (!west && !north) {
                    labels[idx] = nextLabel;
                    parent[nextLabel] = nextLabel;
                    nextLabel++;
                } else if (west && !north) {
                    labels[idx] = west;
                } else if (!west && north) {
                    labels[idx] = north;
                } else {
                    labels[idx] = west;
                    union(west, north);
                }
            }
        }

        const boxMap = {};
        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                const idx = rowOffset + x;
                const label = labels[idx];
                if (!label) continue;
                const root = find(label);
                
                let b = boxMap[root];
                if (!b) {
                    b = boxMap[root] = { x0: x, y0: y, x1: x, y1: y, count: 0 };
                }
                if (x < b.x0) b.x0 = x;
                if (x > b.x1) b.x1 = x;
                if (y < b.y0) b.y0 = y;
                if (y > b.y1) b.y1 = y;
                b.count++;
            }
        }

        const boxes = Object.values(boxMap);
        const textMatchedBoxes = [];
        const layoutShapes = [];

        boxes.forEach(b => {
            const boxW = b.x1 - b.x0;
            const boxH = b.y1 - b.y0;
            const aspect = boxW / (boxH || 1);

            // Categorize Non-Text Layout Elements (Dividing lines or structural panels)
            if ((boxH <= 3 && boxW > 30) || (boxW <= 3 && boxH > 30)) {
                // Horizontal or Vertical Dividing Lines / Rules
                layoutShapes.push({ type: 'line', ...b });
            } else if (b.count > 10 && boxW > 40 && boxH > 40 && (aspect > 3 || aspect < 0.3 || (boxW < w * 0.9 && boxH < h * 0.9))) {
                // Potential Container Panels / Cards
                layoutShapes.push({ type: 'container', ...b });
            } else if (b.count > 5 && boxH >= 3 && boxH <= 300 && aspect > 0.05 && aspect < 100) {
                // Standard text glyph/word bounding boxes for snapping
                textMatchedBoxes.push(b);
            }
        });

        return { textMatchedBoxes, layoutShapes };
    }

    // Color Sampler
    function sampleColor(bbox) {
        const bx = Math.max(0, Math.floor(bbox.x0));
        const by = Math.max(0, Math.floor(bbox.y0));
        const bx1 = Math.min(w, Math.ceil(bbox.x1));
        const by1 = Math.min(h, Math.ceil(bbox.y1));

        let rSum = 0, gSum = 0, bSum = 0, count = 0;

        for (let y = by; y < by1; y++) {
            const rowOffset = y * w;
            for (let x = bx; x < bx1; x++) {
                const i = (rowOffset + x) * 4;
                const r = data[i], g = data[i + 1], b = data[i + 2];
                if ((0.2126 * r + 0.7152 * g + 0.0722 * b) < 220) {
                    rSum += r; gSum += g; bSum += b;
                    count++;
                }
            }
        }
        return count === 0 ? "#000000" : `rgb(${Math.round(rSum / count)},${Math.round(gSum / count)},${Math.round(bSum / count)})`;
    }

    // Bounding Box Matcher for Text
    function getMatchedBox(itemBbox, cclBoxes) {
        let bestMatch = null, maxOverlap = 0;
        const itemArea = Math.max(1, (itemBbox.x1 - itemBbox.x0) * (itemBbox.y1 - itemBbox.y0));

        for (const box of cclBoxes) {
            const interX0 = Math.max(itemBbox.x0, box.x0);
            const interY0 = Math.max(itemBbox.y0, box.y0);
            const interX1 = Math.min(itemBbox.x1, box.x1);
            const interY1 = Math.min(itemBbox.y1, box.y1);

            if (interX1 > interX0 && interY1 > interY0) {
                const overlap = (interX1 - interX0) * (interY1 - interY0);
                if (overlap > maxOverlap) {
                    maxOverlap = overlap;
                    bestMatch = box;
                }
            }
        }

        if (bestMatch && (maxOverlap / itemArea > 0.2)) {
            return {
                x0: Math.min(itemBbox.x0, bestMatch.x0),
                y0: Math.min(itemBbox.y0, bestMatch.y0),
                x1: Math.max(itemBbox.x1, bestMatch.x1),
                y1: Math.max(itemBbox.y1, bestMatch.y1)
            };
        }
        return itemBbox;
    }

    // Binarize Canvas for OCR
    const binarizedCanvas = document.createElement('canvas');
    binarizedCanvas.width = w;
    binarizedCanvas.height = h;
    const bCtx = binarizedCanvas.getContext('2d');
    const bImgData = bCtx.createImageData(w, h);
    
    for (let i = 0, len = data.length; i < len; i += 4) {
        const v = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) < 140 ? 0 : 255;
        bImgData.data[i] = bImgData.data[i + 1] = bImgData.data[i + 2] = v;
        bImgData.data[i + 3] = 255;
    }
    bCtx.putImageData(bImgData, 0, 0);

    const { textMatchedBoxes, layoutShapes } = computeLayoutComponents();
    
    if (typeof OCRPool === 'undefined' || typeof OCRPool.getWorker !== 'function') {
        throw new Error("OCRPool is not defined or initialized in the global scope.");
    }

    const worker = await OCRPool.getWorker();
    let ocrResult;
    try {
        ocrResult = await worker.recognize(binarizedCanvas);
    } finally {
        if (typeof OCRPool.releaseWorker === 'function') {
            OCRPool.releaseWorker(worker);
        }
    }

    if (!ocrResult || !ocrResult.data) {
        throw new Error("OCR recognition failed to return valid data.");
    }

    // 2. Build A4 SVG Node
    const svgEl = document.createElementNS(SVG_NS, "svg");
    svgEl.setAttribute("xmlns", SVG_NS);
    svgEl.setAttribute("viewBox", `0 0 ${A4_WIDTH_PX} ${A4_HEIGHT_PX}`);
    svgEl.setAttribute("width", "210mm");
    svgEl.setAttribute("height", "297mm");

    const bgRect = document.createElementNS(SVG_NS, "rect");
    bgRect.setAttribute("width", A4_WIDTH_PX);
    bgRect.setAttribute("height", A4_HEIGHT_PX);
    bgRect.setAttribute("fill", "#ffffff");
    svgEl.appendChild(bgRect);

    const pageGroup = document.createElementNS(SVG_NS, "g");
    pageGroup.setAttribute("transform", `translate(${offsetX}, ${offsetY}) scale(${scale})`);
    svgEl.appendChild(pageGroup);

    const fragment = document.createDocumentFragment();

    // 3. Render Non-Text Layout Shapes First (Backgrounds, Cards, Dividing Lines)
    layoutShapes.forEach(shape => {
        const strokeColor = sampleColor(shape);
        if (shape.type === 'line') {
            const lineEl = document.createElementNS(SVG_NS, "line");
            lineEl.setAttribute("x1", shape.x0);
            lineEl.setAttribute("y1", shape.y0);
            lineEl.setAttribute("x2", shape.x1);
            lineEl.setAttribute("y2", shape.y1);
            lineEl.setAttribute("stroke", strokeColor);
            lineEl.setAttribute("stroke-width", Math.max(1, shape.y1 - shape.y0 || shape.x1 - shape.x0));
            fragment.appendChild(lineEl);
        } else if (shape.type === 'container') {
            const rectEl = document.createElementNS(SVG_NS, "rect");
            rectEl.setAttribute("x", shape.x0);
            rectEl.setAttribute("y", shape.y0);
            rectEl.setAttribute("width", shape.x1 - shape.x0);
            rectEl.setAttribute("height", shape.y1 - shape.y0);
            rectEl.setAttribute("fill", "none");
            rectEl.setAttribute("stroke", strokeColor);
            rectEl.setAttribute("stroke-width", "1");
            rectEl.setAttribute("rx", "4");
            fragment.appendChild(rectEl);
        }
    });

    // 4. Render Hierarchical Text Layout (Blocks -> Paragraphs -> Lines)
    const blocks = ocrResult.data.blocks || [];
    const minConfidence = 40;

    blocks.forEach(blockItem => {
        if (!blockItem.paragraphs) return;

        blockItem.paragraphs.forEach(paraItem => {
            if (!paraItem.lines) return;

            paraItem.lines.forEach(lineItem => {
                const cleanText = fixText(lineItem.text);
                if (lineItem.confidence < minConfidence || !cleanText) return;

                const bbox = textMatchedBoxes.length > 0 ? getMatchedBox(lineItem.bbox, textMatchedBoxes) : lineItem.bbox;
                const boxH = Math.max(2, bbox.y1 - bbox.y0);

                const fontSize = Math.min(Math.max(boxH * 0.75, 6), 120);
                const textColor = sampleColors ? sampleColor(bbox) : "#000000";

                const svgText = document.createElementNS(SVG_NS, "text");
                svgText.setAttribute("x", bbox.x0);
                svgText.setAttribute("y", bbox.y1 - (boxH * 0.15));
                svgText.setAttribute("font-size", `${fontSize}px`);
                svgText.setAttribute("font-family", "Arial, sans-serif");
                svgText.setAttribute("fill", textColor);
                svgText.textContent = cleanText;

                fragment.appendChild(svgText);
            });
        });
    });

    pageGroup.appendChild(fragment);

    // Container Resolution
    let container = null;
    if (targetContainer) {
        container = typeof targetContainer === 'string' ? document.querySelector(targetContainer) : targetContainer;
    }

    if (!container) {
        container = document.createElement('div');
        container.className = 'generated-svg-container';
        document.body.appendChild(container);
    }

    container.appendChild(svgEl);
    return svgEl;
}

async function convertCanvasToSVGLayout(
    mode = 'complete-layout',
    sampleColors = false,
    targetContainer = null,
    options = {}
) {
    const {
        minConfidence = 40,
        luminanceThreshold = 240,
        ocrThreshold = 140,
        clearContainer = false,
    } = options;

    const validModes = new Set(['complete-layout', 'text-only', 'shapes-only']);
    const activeMode = validModes.has(mode) ? mode : 'complete-layout';

    const sourceCanvas = document.getElementById('canvas');
    if (!sourceCanvas) {
        throw new Error("Canvas element with ID 'canvas' not found.");
    }

    const w = sourceCanvas.width;
    const h = sourceCanvas.height;
    if (w === 0 || h === 0) {
        throw new Error("Canvas has invalid dimensions (width or height is 0).");
    }

    const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
        throw new Error("Failed to get 2D context from canvas.");
    }

    const SVG_NS = "http://www.w3.org/2000/svg";
    const A4_WIDTH_PX = 794;
    const A4_HEIGHT_PX = 1123;

    const scale = Math.min(A4_WIDTH_PX / w, A4_HEIGHT_PX / h);
    const offsetX = (A4_WIDTH_PX - w * scale) / 2;
    const offsetY = (A4_HEIGHT_PX - h * scale) / 2;

    let mainImgData;
    try {
        mainImgData = ctx.getImageData(0, 0, w, h);
    } catch (e) {
        throw new Error(`Failed to retrieve canvas image data: ${e.message}`);
    }
    const data = mainImgData.data;

    // Composite alpha over white so transparent canvas pixels aren't treated as black
    const getEffectiveRGB = (pixelIndex) => {
        const alpha = data[pixelIndex + 3] / 255;
        if (alpha <= 0.02) return [255, 255, 255];
        const r = Math.round(data[pixelIndex] * alpha + 255 * (1 - alpha));
        const g = Math.round(data[pixelIndex + 1] * alpha + 255 * (1 - alpha));
        const b = Math.round(data[pixelIndex + 2] * alpha + 255 * (1 - alpha));
        return [r, g, b];
    };

    const getLuminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

    const fixText = (str) => {
        if (!str) return '';
        const cleaned = str.replace(/\s+/g, ' ').trim();
        if (!cleaned) return '';
        // Drop isolated single punctuation/symbol noise artifacts
        if (cleaned.length === 1 && !/[a-zA-Z0-9]/.test(cleaned)) return '';
        return cleaned;
    };

    // 1. Connected-Component Labeling (CCL) for layout shapes & text snapboxes
    function computeLayoutComponents() {
        const totalPixels = w * h;
        const binaryMap = new Uint8Array(totalPixels);

        for (let i = 0, p = 0; i < data.length; i += 4, p++) {
            const [r, g, b] = getEffectiveRGB(i);
            const lum = getLuminance(r, g, b);
            binaryMap[p] = lum < luminanceThreshold && !(r > 240 && g > 240 && b > 240) ? 1 : 0;
        }

        const labels = new Int32Array(totalPixels);
        const parent = [0];
        let nextLabel = 1;

        const find = (i) => {
            let root = i;
            while (root !== parent[root]) root = parent[root];
            let curr = i;
            while (curr !== root) {
                const nxt = parent[curr];
                parent[curr] = root;
                curr = nxt;
            }
            return root;
        };

        const union = (i, j) => {
            const rootI = find(i);
            const rootJ = find(j);
            if (rootI !== rootJ) parent[rootJ] = rootI;
        };

        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                const idx = rowOffset + x;
                if (!binaryMap[idx]) continue;

                const west = x > 0 ? labels[idx - 1] : 0;
                const north = y > 0 ? labels[idx - w] : 0;

                if (!west && !north) {
                    labels[idx] = nextLabel;
                    parent[nextLabel] = nextLabel;
                    nextLabel++;
                } else if (west && !north) {
                    labels[idx] = west;
                } else if (!west && north) {
                    labels[idx] = north;
                } else {
                    labels[idx] = west;
                    if (west !== north) union(west, north);
                }
            }
        }

        const boxMap = new Map();
        for (let y = 0; y < h; y++) {
            const rowOffset = y * w;
            for (let x = 0; x < w; x++) {
                const idx = rowOffset + x;
                const rawLabel = labels[idx];
                if (!rawLabel) continue;
                const root = find(rawLabel);

                let box = boxMap.get(root);
                if (!box) {
                    box = { x0: x, y0: y, x1: x, y1: y, count: 0 };
                    boxMap.set(root, box);
                }
                if (x < box.x0) box.x0 = x;
                if (x > box.x1) box.x1 = x;
                if (y < box.y0) box.y0 = y;
                if (y > box.y1) box.y1 = y;
                box.count++;
            }
        }

        const textMatchedBoxes = [];
        const layoutShapes = [];

        for (const b of boxMap.values()) {
            const boxW = b.x1 - b.x0 + 1;
            const boxH = b.y1 - b.y0 + 1;
            const aspect = boxW / Math.max(1, boxH);

            if ((boxH <= 3 && boxW > 30) || (boxW <= 3 && boxH > 30)) {
                layoutShapes.push({ type: 'line', ...b, boxW, boxH });
            } else if (
                b.count > 10 &&
                boxW > 40 &&
                boxH > 40 &&
                (aspect > 3 || aspect < 0.3 || (boxW < w * 0.9 && boxH < h * 0.9))
            ) {
                layoutShapes.push({ type: 'container', ...b, boxW, boxH });
            } else if (b.count > 5 && boxH >= 3 && boxH <= 300 && aspect > 0.05 && aspect < 100) {
                textMatchedBoxes.push(b);
            }
        }

        return { textMatchedBoxes, layoutShapes };
    }

    // Sample non-background color inside a bounding box
    function sampleColor(bbox) {
        const bx0 = Math.max(0, Math.floor(bbox.x0));
        const by0 = Math.max(0, Math.floor(bbox.y0));
        const bx1 = Math.min(w - 1, Math.ceil(bbox.x1));
        const by1 = Math.min(h - 1, Math.ceil(bbox.y1));

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;

        for (let y = by0; y <= by1; y++) {
            const rowOffset = y * w;
            for (let x = bx0; x <= bx1; x++) {
                const i = (rowOffset + x) * 4;
                const [r, g, b] = getEffectiveRGB(i);
                if (getLuminance(r, g, b) < 220) {
                    rSum += r;
                    gSum += g;
                    bSum += b;
                    count++;
                }
            }
        }

        if (count === 0) return "#000000";
        return `rgb(${Math.round(rSum / count)}, ${Math.round(gSum / count)}, ${Math.round(bSum / count)})`;
    }

    // Expand OCR word box if it overlaps substantially with a CCL text box
    function getMatchedBox(itemBbox, cclBoxes) {
        let bestMatch = null;
        let maxOverlap = 0;
        const itemW = Math.max(1, itemBbox.x1 - itemBbox.x0);
        const itemH = Math.max(1, itemBbox.y1 - itemBbox.y0);
        const itemArea = itemW * itemH;

        for (const box of cclBoxes) {
            const interX0 = Math.max(itemBbox.x0, box.x0);
            const interY0 = Math.max(itemBbox.y0, box.y0);
            const interX1 = Math.min(itemBbox.x1, box.x1);
            const interY1 = Math.min(itemBbox.y1, box.y1);

            if (interX1 > interX0 && interY1 > interY0) {
                const overlap = (interX1 - interX0) * (interY1 - interY0);
                if (overlap > maxOverlap) {
                    maxOverlap = overlap;
                    bestMatch = box;
                }
            }
        }

        if (bestMatch && maxOverlap / itemArea > 0.2) {
            return {
                x0: Math.min(itemBbox.x0, bestMatch.x0),
                y0: Math.min(itemBbox.y0, bestMatch.y0),
                x1: Math.max(itemBbox.x1, bestMatch.x1),
                y1: Math.max(itemBbox.y1, bestMatch.y1),
            };
        }
        return itemBbox;
    }

    const includeShapes = activeMode === 'complete-layout' || activeMode === 'shapes-only';
    const includeText = activeMode === 'complete-layout' || activeMode === 'text-only';

    const { textMatchedBoxes, layoutShapes } = computeLayoutComponents();

    let ocrResult = null;
    if (includeText) {
        if (typeof OCRPool === 'undefined' || typeof OCRPool.getWorker !== 'function') {
            throw new Error("OCRPool is not defined or initialized in the global scope.");
        }

        const binarizedCanvas = document.createElement('canvas');
        binarizedCanvas.width = w;
        binarizedCanvas.height = h;
        const bCtx = binarizedCanvas.getContext('2d');
        if (!bCtx) {
            throw new Error("Failed to create 2D context for binarized OCR canvas.");
        }

        const bImgData = bCtx.createImageData(w, h);
        for (let i = 0; i < data.length; i += 4) {
            const [r, g, b] = getEffectiveRGB(i);
            const v = getLuminance(r, g, b) < ocrThreshold ? 0 : 255;
            bImgData.data[i] = v;
            bImgData.data[i + 1] = v;
            bImgData.data[i + 2] = v;
            bImgData.data[i + 3] = 255;
        }
        bCtx.putImageData(bImgData, 0, 0);

        const worker = await OCRPool.getWorker();
        try {
            ocrResult = await worker.recognize(binarizedCanvas);
        } finally {
            if (typeof OCRPool.releaseWorker === 'function') {
                OCRPool.releaseWorker(worker);
            }
        }

        if (!ocrResult || !ocrResult.data) {
            throw new Error("OCR recognition failed to return valid data.");
        }
    }

    // 2. Build A4 SVG Node
    const svgEl = document.createElementNS(SVG_NS, "svg");
    svgEl.setAttribute("xmlns", SVG_NS);
    svgEl.setAttribute("viewBox", `0 0 ${A4_WIDTH_PX} ${A4_HEIGHT_PX}`);
    svgEl.setAttribute("width", "210mm");
    svgEl.setAttribute("height", "297mm");
    svgEl.setAttribute("data-mode", activeMode);

    const bgRect = document.createElementNS(SVG_NS, "rect");
    bgRect.setAttribute("width", String(A4_WIDTH_PX));
    bgRect.setAttribute("height", String(A4_HEIGHT_PX));
    bgRect.setAttribute("fill", "#ffffff");
    svgEl.appendChild(bgRect);

    const pageGroup = document.createElementNS(SVG_NS, "g");
    pageGroup.setAttribute("transform", `translate(${offsetX}, ${offsetY}) scale(${scale})`);
    svgEl.appendChild(pageGroup);

    const fragment = document.createDocumentFragment();

    // 3. Render Layout Shapes
    if (includeShapes) {
        const shapesGroup = document.createElementNS(SVG_NS, "g");
        shapesGroup.setAttribute("class", "layout-shapes");

        for (const shape of layoutShapes) {
            const strokeColor = sampleColors ? sampleColor(shape) : "#000000";

            if (shape.type === 'line') {
                const isHorizontal = shape.boxH <= 3 && shape.boxW > shape.boxH;
                const lineEl = document.createElementNS(SVG_NS, "line");

                if (isHorizontal) {
                    const midY = shape.y0 + shape.boxH / 2;
                    lineEl.setAttribute("x1", String(shape.x0));
                    lineEl.setAttribute("y1", String(midY));
                    lineEl.setAttribute("x2", String(shape.x1 + 1));
                    lineEl.setAttribute("y2", String(midY));
                    lineEl.setAttribute("stroke-width", String(Math.max(1, shape.boxH)));
                } else {
                    const midX = shape.x0 + shape.boxW / 2;
                    lineEl.setAttribute("x1", String(midX));
                    lineEl.setAttribute("y1", String(shape.y0));
                    lineEl.setAttribute("x2", String(midX));
                    lineEl.setAttribute("y2", String(shape.y1 + 1));
                    lineEl.setAttribute("stroke-width", String(Math.max(1, shape.boxW)));
                }

                lineEl.setAttribute("stroke", strokeColor);
                shapesGroup.appendChild(lineEl);
            } else if (shape.type === 'container') {
                const rectEl = document.createElementNS(SVG_NS, "rect");
                rectEl.setAttribute("x", String(shape.x0));
                rectEl.setAttribute("y", String(shape.y0));
                rectEl.setAttribute("width", String(shape.boxW));
                rectEl.setAttribute("height", String(shape.boxH));
                rectEl.setAttribute("fill", "none");
                rectEl.setAttribute("stroke", strokeColor);
                rectEl.setAttribute("stroke-width", "1");
                rectEl.setAttribute("rx", "4");
                shapesGroup.appendChild(rectEl);
            }
        }

        fragment.appendChild(shapesGroup);
    }

    // 4. Render OCR Text
    if (includeText && ocrResult?.data?.blocks) {
        const textGroup = document.createElementNS(SVG_NS, "g");
        textGroup.setAttribute("class", "layout-text");

        for (const blockItem of ocrResult.data.blocks) {
            if (!blockItem.paragraphs) continue;

            for (const paraItem of blockItem.paragraphs) {
                if (!paraItem.lines) continue;

                for (const lineItem of paraItem.lines) {
                    if (!lineItem.words) continue;

                    for (const wordItem of lineItem.words) {
                        const cleanText = fixText(wordItem.text);
                        if (wordItem.confidence < minConfidence || !cleanText) continue;

                        const bbox = textMatchedBoxes.length > 0
                            ? getMatchedBox(wordItem.bbox, textMatchedBoxes)
                            : wordItem.bbox;

                        const boxH = Math.max(2, bbox.y1 - bbox.y0);
                        const fontSize = Math.min(Math.max(boxH * 0.75, 6), 120);
                        const textColor = sampleColors ? sampleColor(bbox) : "#000000";

                        const svgText = document.createElementNS(SVG_NS, "text");
                        svgText.setAttribute("x", String(bbox.x0));
                        svgText.setAttribute("y", String(bbox.y1 - boxH * 0.15));
                        svgText.setAttribute("font-size", `${fontSize}px`);
                        svgText.setAttribute("font-family", "Arial, sans-serif");
                        svgText.setAttribute("fill", textColor);
                        svgText.setAttribute("xml:space", "preserve");
                        svgText.textContent = cleanText;

                        textGroup.appendChild(svgText);
                    }
                }
            }
        }

        fragment.appendChild(textGroup);
    }

    pageGroup.appendChild(fragment);

    // 5. Mount into target container
    let container = null;
    if (targetContainer) {
        container = typeof targetContainer === 'string'
            ? document.querySelector(targetContainer)
            : targetContainer;
    }

    if (!container) {
        container = document.createElement('div');
        container.className = 'generated-svg-container';
        document.body.appendChild(container);
    } else if (clearContainer) {
        container.replaceChildren();
    }

    container.appendChild(svgEl);
    return svgEl;
}

function stripShadowsAndBinarize() {
  const canvas = document.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // 1. Grayscale
  const gray = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    gray[j] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  }

  // 2. Estimate Background Illumination via a heavy Box Filter / Max Filter
  // (A kernel larger than stroke widths isolates the background light level)
  const bg = new Uint8Array(width * height);
  const blurRadius = 16; 

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let maxVal = 0;
      // Sampling points around the neighborhood to find local background intensity
      for (let dy = -blurRadius; dy <= blurRadius; dy += 4) {
        for (let dx = -blurRadius; dx <= blurRadius; dx += 4) {
          const nx = Math.min(Math.max(x + dx, 0), width - 1);
          const ny = Math.min(Math.max(y + dy, 0), height - 1);
          const val = gray[ny * width + nx];
          if (val > maxVal) maxVal = val;
        }
      }
      bg[y * width + x] = maxVal;
    }
  }

  // 3. Division Normalization + Binarization
  for (let i = 0; i < gray.length; i++) {
    // Normalizing pixel intensity relative to background light level
    const normalized = Math.min(255, (gray[i] / (bg[i] || 1)) * 255);
    
    // Thresholding the clean, shadow-free image
    const val = normalized < 180 ? 0 : 255;

    const idx = i * 4;
    data[idx] = data[idx + 1] = data[idx + 2] = val;
    data[idx + 3] = 255;
  }

  ctx.putImageData(imageData, 0, 0);
}

document.querySelector('#generatepptx').addEventListener('click', async () => {
      const pptx = new PptxGenJS();
      const slideWidth = 8.27;  // A4 width in inches
      const slideHeight = 11.69; // A4 height in inches
      pptx.defineLayout({ name: 'A4', width: slideWidth, height: slideHeight });
      pptx.layout = 'A4';
      const DPI = 96;

      let imagesarray = Array.from(document.querySelectorAll('img'));

      if (imagesarray.length && typeof images !== 'undefined' && images.length > 0) {
        imagesarray = await Promise.all(images.map(async (e) => {
          let src = e.img.src;
          if (src.startsWith('blob:')) {
            const response = await fetch(src);
            const blob = await response.blob();
            src = await blobToBase64(blob);            
          }
          return { src };
        }));
      }

      for (let img of imagesarray) {
        const src = img.src || img.getAttribute?.('src');
        if (!src || !src.startsWith("data:image")) continue;

        // Load to get dimensions
        const image = new Image();
        image.src = src;
        await new Promise((resolve) => (image.onload = resolve));

        // Convert pixels to inches
        const imgWidthIn = image.naturalWidth / DPI;
        const imgHeightIn = image.naturalHeight / DPI;

        // If image too large (e.g., > A4 × 2), resize before adding
        const maxWidthPx = slideWidth * DPI;
        const maxHeightPx = slideHeight * DPI;
        let finalSrc = src;

        if (image.naturalWidth > maxWidthPx * 2 || image.naturalHeight > maxHeightPx * 2) {
          console.log("Resizing heavy image...");
          finalSrc = await resizeImage(src, maxWidthPx, maxHeightPx);
        }

        // Scale to fit A4 width
        const aspectRatio = imgHeightIn / imgWidthIn;
        const widthInInches = slideWidth;
        const heightInInches = widthInInches * aspectRatio;
        const yOffset = Math.max((slideHeight - heightInInches) / 2, 0);

        const slide = pptx.addSlide();
        slide.addImage({
          data: finalSrc,
          x: 0,
          y: yOffset,
          w: widthInInches,
          h: heightInInches,
        });
      }

      // Add final slide with #output text made of divs
      const outputEl = document.querySelector('#output');
      if (outputEl && outputEl.textContent.trim() !== '') {
        const finalSlide = pptx.addSlide();

        // Collect each child div's text
        const lines = Array.from(outputEl.children)
          .map(div => div.innerText.trim())
          .filter(line => line.length > 0);

        // Join with \r to preserve line breaks in one text box
        const formattedText = lines.join('\n');

        finalSlide.addText(formattedText, {
          x: 0.5,
          y: 0.5,
          w: slideWidth - 1,
          h: slideHeight - 1,
          fontSize: 18,
          color: '363636',
          align: 'left',
          valign: 'top',
          wrap: true,
          margin: 0 // Remove text box padding/margin
        });
      }

      let name = "a4-images-presentation.pptx";
      if (outputEl) {
        const match = outputEl.textContent.match(/\d{5}-\d{7}-\d{1}/);
        if (match) {
          name = match[0] + ".pptx";
        } else {
          const userFilename = outputEl.querySelector('div')?.innerText.trim();
          if (userFilename) name = userFilename + ".pptx";
        }
      }

      await pptx.writeFile(name);
    });

function TrimWhite(canvas = document.querySelector("canvas"), marginInches = 0.5, dpi = 96) {
  if (!canvas) {
    console.error("Canvas element not found.");
    return;
  }

  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;

  const marginPixels = Math.round(marginInches * dpi);

  const left = marginPixels;
  const top = marginPixels;
  const trimmedWidth = width - (marginPixels * 2);
  const trimmedHeight = height - (marginPixels * 2);

  if (trimmedWidth <= 0 || trimmedHeight <= 0) {
    console.warn("Margin is larger than or equal to the canvas dimensions.");
    return;
  }

  const trimmedData = ctx.getImageData(left, top, trimmedWidth, trimmedHeight);
  canvas.width = trimmedWidth;
  canvas.height = trimmedHeight;
  ctx.putImageData(trimmedData, 0, 0);
    savecanvas();
}

// State variables
let imagesArray = []; // List of ImageObject instances
let activeIndex = 0;  // Currently selected image index
let showAll = false;  // Toggle state flag

const outputContainer = document.querySelector("#output");

// Dynamically create and configure the toggle button
const toggleButton = document.createElement("button");
toggleButton.id = "toggle-btn";
toggleButton.type = "button";
toggleButton.textContent = "Show All Texts";

// Insert the toggle button right after the output container in the DOM
outputContainer.insertAdjacentElement("afterend", toggleButton);

// 1. Function to update output text depending on toggle mode
function updateOutput() {
  if (showAll) {
    // Show alt text for all images separated by line breaks
    outputContainer.value = imagesArray
      .map((item, index) => `[Image ${index + 1}]: ${item.altText}`)
      .join("\n");
    outputContainer.readOnly = true; // Prevent editing in "All" view to avoid ambiguity
  } else {
    // Show alt text for the currently active image
    const activeImage = imagesArray[activeIndex];
    outputContainer.value = activeImage ? activeImage.altText : "";
    outputContainer.readOnly = false;
  }
}

// 2. Event listener: Save input changes back to the active image object
outputContainer.addEventListener("input", (e) => {
  if (!showAll && imagesArray[activeIndex]) {
    imagesArray[activeIndex].altText = e.target.value;
  }
});

// 3. Event listener: Toggle view mode button
toggleButton.addEventListener("click", () => {
  showAll = !showAll;
  toggleButton.textContent = showAll ? "Show Active Text" : "Show All Texts";
  updateOutput();
});

function toggleAllOCRFields() {
  const btn = document.querySelector('#ocrToggleBtn');
  const isGlobalToggled = btn ? btn.dataset.globalToggled === "true" : false;
  const nextState = !isGlobalToggled;

  // Helper to ensure data-value and data-label are populated
  const ensureDataset = (el) => {
    if (!el.dataset.label) {
      el.dataset.label = el.id || "Field";
    }
    // If data-value is missing, capture from current text content
    if (el.dataset.value === undefined) {
      el.dataset.value = el.textContent.trim();
    }
  };

  // 1. Target all HTML divs inside #output that have an ID
  const htmlElements = document.querySelectorAll('#output div[id]');
  htmlElements.forEach(el => {
    ensureDataset(el);
    const currentText = el.textContent;
    const label = el.dataset.label;

    if (nextState) {
      // Force "Label: Value" format
      if (!isGlobalToggled) {
        // Save live user edits if untoggled
        const colonIndex = currentText.indexOf(':');
        if (colonIndex === -1) {
          el.dataset.value = currentText.trim();
        } else {
          el.dataset.value = currentText.substring(colonIndex + 1).trim();
        }
      }
      el.textContent = el.dataset.value ? `${label}: ${el.dataset.value}` : `${label}: `;
      el.dataset.toggled = "true";
    } else {
      // Force plain "Value" format
      const colonIndex = currentText.indexOf(':');
      if (colonIndex !== -1) {
        el.dataset.value = currentText.substring(colonIndex + 1).trim();
      }
      el.textContent = el.dataset.value;
      el.dataset.toggled = "false";
    }
  });

  // 2. Target SVG <text> tags inside #svgTools
  const svgTextElements = document.querySelectorAll('#svgTools text[id]');
  svgTextElements.forEach(el => {
    ensureDataset(el);
    const label = el.dataset.label;

    if (nextState) {
      el.textContent = el.dataset.value ? `${label}: ${el.dataset.value}` : `${label}: `;
      el.dataset.toggled = "true";
    } else {
      el.textContent = el.dataset.value;
      el.dataset.toggled = "false";
    }
  });

  // Update button global state
  if (btn) {
    btn.dataset.globalToggled = nextState ? "true" : "false";
  }
}

const DPI = 96;
const A4_WIDTH_IN = 8.27;
const A4_HEIGHT_IN = 11.69;
const A4_WIDTH_PX = Math.round(A4_WIDTH_IN * DPI);   // ~794px
const A4_HEIGHT_PX = Math.round(A4_HEIGHT_IN * DPI); // ~1122px

function getBaseFilename(outputEl, fallbackBase = "a4-images-presentation") {
  if (!outputEl) return fallbackBase;
  const match = outputEl.textContent.match(/\d{5}-\d{7}-\d{1}/);
  if (match) return match[0];
  const userFilename = outputEl.querySelector("div")?.innerText.trim();
  return userFilename ? userFilename.replace(/[\\/:*?"<>|]/g, "_") : fallbackBase;
}

function downloadFile(content, filename, mimeType) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function collectSlidesData() {
  let imagesarray = Array.from(document.querySelectorAll("img"));

  if (imagesarray.length && typeof images !== "undefined" && images.length > 0) {
    imagesarray = await Promise.all(
      images.map(async (e) => {
        let src = e.img.src;
        if (src.startsWith("blob:")) {
          const response = await fetch(src);
          const blob = await response.blob();
          src = await blobToBase64(blob);
        }
        return { src };
      })
    );
  }

  const slides = [];

  for (const img of imagesarray) {
    const src = img.src || img.getAttribute?.("src");
    if (!src || !src.startsWith("data:image")) continue;

    const image = new Image();
    image.src = src;
    await new Promise((resolve) => {
      image.onload = resolve;
    });

    const maxWidthPx = A4_WIDTH_IN * DPI;
    const maxHeightPx = A4_HEIGHT_IN * DPI;
    let finalSrc = src;

    if (image.naturalWidth > maxWidthPx * 2 || image.naturalHeight > maxHeightPx * 2) {
      finalSrc = await resizeImage(src, maxWidthPx, maxHeightPx);
    }

    const imgWidthIn = image.naturalWidth / DPI;
    const imgHeightIn = image.naturalHeight / DPI;
    const aspectRatio = imgHeightIn / imgWidthIn;
    const widthInInches = A4_WIDTH_IN;
    const heightInInches = widthInInches * aspectRatio;
    const yOffsetIn = Math.max((A4_HEIGHT_IN - heightInInches) / 2, 0);

    slides.push({
      type: "image",
      data: finalSrc,
      xIn: 0,
      yIn: yOffsetIn,
      wIn: widthInInches,
      hIn: heightInInches,
    });
  }

  const outputEl = document.querySelector("#output");
  let outputLines = [];

  if (outputEl && outputEl.textContent.trim() !== "") {
    outputLines = Array.from(outputEl.children)
      .map((div) => div.innerText.trim())
      .filter((line) => line.length > 0);

    slides.push({
      type: "text",
      text: outputLines.join("\n"),
      lines: outputLines,
      xIn: 0.5,
      yIn: 0.5,
      wIn: A4_WIDTH_IN - 1,
      hIn: A4_HEIGHT_IN - 1,
      fontSizePt: 18,
      color: "#363636",
    });
  }

  const baseName = getBaseFilename(outputEl);
  return { slides, outputLines, baseName };
}

function buildJsonPayload({ slides, outputLines, baseName }) {
  return JSON.stringify(
    {
      title: baseName,
      layout: {
        name: "A4",
        widthIn: A4_WIDTH_IN,
        heightIn: A4_HEIGHT_IN,
        dpi: DPI,
      },
      outputLines,
      slides,
    },
    null,
    2
  );
}

function buildSvgDocument({ slides }) {
  const pageGapPx = 24;
  const totalHeightPx =
    slides.length > 0
      ? slides.length * A4_HEIGHT_PX + (slides.length - 1) * pageGapPx
      : A4_HEIGHT_PX;

  const pagesMarkup = slides
    .map((slide, index) => {
      const pageY = index * (A4_HEIGHT_PX + pageGapPx);

      let contentMarkup = "";
      if (slide.type === "image") {
        const xPx = slide.xIn * DPI;
        const yPx = slide.yIn * DPI;
        const wPx = slide.wIn * DPI;
        const hPx = slide.hIn * DPI;

        contentMarkup = `<image href="${escapeXml(slide.data)}" x="${xPx}" y="${yPx}" width="${wPx}" height="${hPx}" preserveAspectRatio="none" />`;
      } else if (slide.type === "text") {
        const xPx = slide.xIn * DPI;
        const yPx = slide.yIn * DPI;
        const fontPx = Math.round(slide.fontSizePt * (DPI / 72));
        const lineHeightPx = Math.round(fontPx * 1.35);

        const tspans = slide.lines
          .map((line, lineIdx) => {
            const dy = lineIdx === 0 ? 0 : lineHeightPx;
            return `<tspan x="${xPx}" dy="${dy}">${escapeXml(line)}</tspan>`;
          })
          .join("");

        contentMarkup = `<text x="${xPx}" y="${yPx + fontPx}" fill="${escapeXml(slide.color)}" font-family="sans-serif" font-size="${fontPx}">${tspans}</text>`;
      }

      return `
  <g transform="translate(0, ${pageY})">
    <rect x="0" y="0" width="${A4_WIDTH_PX}" height="${A4_HEIGHT_PX}" fill="#ffffff" stroke="#d0d0d0" stroke-width="1" />
    ${contentMarkup}
  </g>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${A4_WIDTH_PX} ${totalHeightPx}" width="${A4_WIDTH_PX}" height="${totalHeightPx}">
${pagesMarkup}
</svg>`;
}

document.querySelector("#generatejsonorsvg").addEventListener("click", async (event) => {
  // Read format from button attribute, or prompt/toggle as needed
  const format = (event.currentTarget.dataset.format || "json").toLowerCase();
  const data = await collectSlidesData();

  if (format === "svg") {
    const svgContent = buildSvgDocument(data);
    downloadFile(svgContent, `${data.baseName}.svg`, "image/svg+xml;charset=utf-8");
  } else {
    const jsonContent = buildJsonPayload(data);
    downloadFile(jsonContent, `${data.baseName}.json`, "application/json;charset=utf-8");
  }
});