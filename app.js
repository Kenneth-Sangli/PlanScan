/* ============================================
   PlanScan — Application Logic
   Détection automatique de points colorés
   sur plans de chantier
   ============================================ */

(function () {
    'use strict';

    // PDF.js worker
    if (typeof pdfjsLib !== 'undefined') {
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }

    // =============================================
    //  STATE
    // =============================================
    const state = {
        image: null,            // HTMLImageElement chargée
        imageData: null,        // ImageData du canvas
        mappings: [],           // [{id, color:{r,g,b,hex}, name, count}]
        results: [],            // [{mappingId, clusters:[{cx,cy,size}]}]
        tool: 'pipette',        // 'pipette' | 'move'
        zoom: 1,
        panX: 0,
        panY: 0,
        isPanning: false,
        lastMouse: { x: 0, y: 0 },
        nextMappingId: 1,
    };

    // =============================================
    //  DOM REFS
    // =============================================
    const $ = (sel) => document.querySelector(sel);
    const uploadZone = $('#uploadZone');
    const fileInput = $('#fileInput');
    const canvasZone = $('#canvasZone');
    const canvasWrapper = $('#canvasWrapper');
    const planCanvas = $('#planCanvas');
    const overlayCanvas = $('#overlayCanvas');
    const planCtx = planCanvas.getContext('2d', { willReadFrequently: true });
    const overlayCtx = overlayCanvas.getContext('2d');

    const btnPipette = $('#btnPipette');
    const btnMove = $('#btnMove');
    const btnZoomIn = $('#btnZoomIn');
    const btnZoomOut = $('#btnZoomOut');
    const btnFitView = $('#btnFitView');
    const btnNewPlan = $('#btnNewPlan');
    const zoomLabel = $('#zoomLevel');

    const pipettePreview = $('#pipettePreview');
    const pipetteSwatch = $('#pipetteSwatch');
    const pipetteRGB = $('#pipetteRGB');

    const mappingList = $('#mappingList');
    const btnAddMapping = $('#btnAddMapping');
    const btnAnalyze = $('#btnAnalyze');
    const analysisProgress = $('#analysisProgress');
    const progressFill = $('#progressFill');
    const progressText = $('#progressText');

    const toleranceSlider = $('#toleranceSlider');
    const toleranceValue = $('#toleranceValue');
    const minSizeSlider = $('#minSizeSlider');
    const minSizeValue = $('#minSizeValue');

    const resultsSection = $('#resultsSection');
    const resultsSummary = $('#resultsSummary');
    const resultsBody = $('#resultsBody');
    const resultsFoot = $('#resultsFoot');
    const btnExportCSV = $('#btnExportCSV');

    const colorModal = $('#colorModal');
    const modalSwatch = $('#modalSwatch');
    const modalRGBText = $('#modalRGBText');
    const modalEquipmentName = $('#modalEquipmentName');
    const modalConfirm = $('#modalConfirm');
    const modalCancel = $('#modalCancel');

    // =============================================
    //  INIT
    // =============================================
    function init() {
        bindUpload();
        bindToolbar();
        bindCanvas();
        bindConfig();
        bindModal();
        bindExport();
        updateAnalyzeButton();
    }

    // =============================================
    //  IMAGE UPLOAD
    // =============================================
    function bindUpload() {
        const zone = uploadZone.querySelector('.upload-content');

        // Drag & drop
        zone.addEventListener('dragover', (e) => {
            e.preventDefault();
            zone.classList.add('drag-over');
        });
        zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
        zone.addEventListener('drop', (e) => {
            e.preventDefault();
            zone.classList.remove('drag-over');
            const file = e.dataTransfer.files[0];
            if (file) loadImage(file);
        });

        // File input
        fileInput.addEventListener('change', () => {
            if (fileInput.files[0]) loadImage(fileInput.files[0]);
        });

        // New plan button
        btnNewPlan.addEventListener('click', () => {
            fileInput.value = '';
            fileInput.click();
        });
    }

    function loadImage(file) {
        const isImage = file.type.startsWith('image/');
        const isPDF = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

        if (!isImage && !isPDF) {
            alert('Veuillez sélectionner un fichier image (JPG, PNG, BMP, WEBP) ou PDF.');
            return;
        }

        if (isPDF) {
            loadPDF(file);
            return;
        }

        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                displayLoadedImage(img);
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    }

    function displayLoadedImage(img) {
        state.image = img;

        // Setup canvases
        planCanvas.width = img.width;
        planCanvas.height = img.height;
        overlayCanvas.width = img.width;
        overlayCanvas.height = img.height;

        planCtx.drawImage(img, 0, 0);
        state.imageData = planCtx.getImageData(0, 0, img.width, img.height);

        // Show canvas, hide upload
        uploadZone.style.display = 'none';
        canvasZone.style.display = 'flex';

        // Fit to view
        fitToView();

        // Clear results
        clearResults();
    }

    function loadPDF(file) {
        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const typedArray = new Uint8Array(e.target.result);
                const pdf = await pdfjsLib.getDocument({ data: typedArray }).promise;
                const page = await pdf.getPage(1);

                // Render at 2x scale for good quality
                const scale = 2;
                const viewport = page.getViewport({ scale });

                const tempCanvas = document.createElement('canvas');
                tempCanvas.width = viewport.width;
                tempCanvas.height = viewport.height;
                const tempCtx = tempCanvas.getContext('2d');

                await page.render({ canvasContext: tempCtx, viewport }).promise;

                // Convert canvas to Image
                const img = new Image();
                img.onload = () => displayLoadedImage(img);
                img.src = tempCanvas.toDataURL('image/png');
            } catch (err) {
                alert('Erreur lors de la lecture du PDF. Vérifiez que le fichier est valide.');
                console.error('PDF load error:', err);
            }
        };
        reader.readAsArrayBuffer(file);
    }

    // =============================================
    //  CANVAS: ZOOM, PAN, TRANSFORM
    // =============================================
    function fitToView() {
        const wrapRect = canvasWrapper.getBoundingClientRect();
        const scaleX = wrapRect.width / planCanvas.width;
        const scaleY = wrapRect.height / planCanvas.height;
        state.zoom = Math.min(scaleX, scaleY) * 0.95;
        state.panX = (wrapRect.width - planCanvas.width * state.zoom) / 2;
        state.panY = (wrapRect.height - planCanvas.height * state.zoom) / 2;
        applyTransform();
    }

    function applyTransform() {
        const t = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
        planCanvas.style.transform = t;
        overlayCanvas.style.transform = t;
        zoomLabel.textContent = Math.round(state.zoom * 100) + '%';
    }

    function bindCanvas() {
        // Wheel zoom
        canvasWrapper.addEventListener('wheel', (e) => {
            e.preventDefault();
            const rect = canvasWrapper.getBoundingClientRect();
            const mx = e.clientX - rect.left;
            const my = e.clientY - rect.top;

            const oldZoom = state.zoom;
            const delta = e.deltaY > 0 ? 0.9 : 1.1;
            state.zoom = Math.max(0.05, Math.min(20, state.zoom * delta));

            // Zoom toward cursor
            state.panX = mx - (mx - state.panX) * (state.zoom / oldZoom);
            state.panY = my - (my - state.panY) * (state.zoom / oldZoom);

            applyTransform();
        }, { passive: false });

        // Mouse down
        canvasWrapper.addEventListener('mousedown', (e) => {
            if (state.tool === 'move' || e.button === 1) {
                state.isPanning = true;
                state.lastMouse = { x: e.clientX, y: e.clientY };
                e.preventDefault();
            }
        });

        // Mouse move
        canvasWrapper.addEventListener('mousemove', (e) => {
            if (state.isPanning) {
                state.panX += e.clientX - state.lastMouse.x;
                state.panY += e.clientY - state.lastMouse.y;
                state.lastMouse = { x: e.clientX, y: e.clientY };
                applyTransform();
                return;
            }

            if (state.tool === 'pipette' && state.image) {
                const pos = screenToImage(e);
                if (pos) {
                    const idx = (pos.y * state.imageData.width + pos.x) * 4;
                    const r = state.imageData.data[idx];
                    const g = state.imageData.data[idx + 1];
                    const b = state.imageData.data[idx + 2];
                    pipetteSwatch.style.background = `rgb(${r},${g},${b})`;
                    pipetteRGB.textContent = `RGB(${r}, ${g}, ${b})`;
                    pipettePreview.style.display = 'flex';
                    pipettePreview.style.left = e.clientX + 'px';
                    pipettePreview.style.top = e.clientY + 'px';
                } else {
                    pipettePreview.style.display = 'none';
                }
            }
        });

        // Mouse up
        window.addEventListener('mouseup', () => {
            state.isPanning = false;
        });

        // Mouse leave
        canvasWrapper.addEventListener('mouseleave', () => {
            pipettePreview.style.display = 'none';
        });

        // Click (pipette)
        canvasWrapper.addEventListener('click', (e) => {
            if (state.tool !== 'pipette' || !state.image) return;

            const pos = screenToImage(e);
            if (!pos) return;

            const idx = (pos.y * state.imageData.width + pos.x) * 4;
            const r = state.imageData.data[idx];
            const g = state.imageData.data[idx + 1];
            const b = state.imageData.data[idx + 2];

            openColorModal(r, g, b);
        });

        // Touch support
        let lastTouchDist = 0;
        let lastTouchCenter = { x: 0, y: 0 };

        canvasWrapper.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) {
                state.isPanning = true;
                state.lastMouse = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            } else if (e.touches.length === 2) {
                state.isPanning = false;
                lastTouchDist = getTouchDist(e.touches);
                lastTouchCenter = getTouchCenter(e.touches);
            }
            e.preventDefault();
        }, { passive: false });

        canvasWrapper.addEventListener('touchmove', (e) => {
            if (e.touches.length === 1 && state.isPanning) {
                state.panX += e.touches[0].clientX - state.lastMouse.x;
                state.panY += e.touches[0].clientY - state.lastMouse.y;
                state.lastMouse = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                applyTransform();
            } else if (e.touches.length === 2) {
                const dist = getTouchDist(e.touches);
                const center = getTouchCenter(e.touches);
                const scale = dist / lastTouchDist;
                const rect = canvasWrapper.getBoundingClientRect();
                const mx = center.x - rect.left;
                const my = center.y - rect.top;
                const oldZoom = state.zoom;
                state.zoom = Math.max(0.05, Math.min(20, state.zoom * scale));
                state.panX = mx - (mx - state.panX) * (state.zoom / oldZoom);
                state.panY = my - (my - state.panY) * (state.zoom / oldZoom);
                state.panX += center.x - lastTouchCenter.x;
                state.panY += center.y - lastTouchCenter.y;
                lastTouchDist = dist;
                lastTouchCenter = center;
                applyTransform();
            }
            e.preventDefault();
        }, { passive: false });

        canvasWrapper.addEventListener('touchend', () => {
            state.isPanning = false;
        });
    }

    function getTouchDist(touches) {
        const dx = touches[0].clientX - touches[1].clientX;
        const dy = touches[0].clientY - touches[1].clientY;
        return Math.sqrt(dx * dx + dy * dy);
    }

    function getTouchCenter(touches) {
        return {
            x: (touches[0].clientX + touches[1].clientX) / 2,
            y: (touches[0].clientY + touches[1].clientY) / 2,
        };
    }

    function screenToImage(e) {
        const rect = canvasWrapper.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const ix = Math.floor((sx - state.panX) / state.zoom);
        const iy = Math.floor((sy - state.panY) / state.zoom);

        if (ix < 0 || iy < 0 || ix >= planCanvas.width || iy >= planCanvas.height) return null;
        return { x: ix, y: iy };
    }

    // =============================================
    //  TOOLBAR
    // =============================================
    function bindToolbar() {
        btnPipette.addEventListener('click', () => setTool('pipette'));
        btnMove.addEventListener('click', () => setTool('move'));

        btnZoomIn.addEventListener('click', () => {
            state.zoom = Math.min(20, state.zoom * 1.25);
            applyTransform();
        });

        btnZoomOut.addEventListener('click', () => {
            state.zoom = Math.max(0.05, state.zoom * 0.8);
            applyTransform();
        });

        btnFitView.addEventListener('click', fitToView);
    }

    function setTool(tool) {
        state.tool = tool;
        btnPipette.classList.toggle('active', tool === 'pipette');
        btnMove.classList.toggle('active', tool === 'move');
        canvasWrapper.classList.toggle('tool-move', tool === 'move');
        if (tool === 'move') pipettePreview.style.display = 'none';
    }

    // =============================================
    //  CONFIGURATION / MAPPING
    // =============================================
    function bindConfig() {
        btnAddMapping.addEventListener('click', () => addMapping({ r: 200, g: 50, b: 50 }, ''));

        toleranceSlider.addEventListener('input', () => {
            toleranceValue.textContent = toleranceSlider.value;
        });

        minSizeSlider.addEventListener('input', () => {
            minSizeValue.textContent = minSizeSlider.value;
        });

        btnAnalyze.addEventListener('click', runAnalysis);
    }

    function addMapping(color, name) {
        const id = state.nextMappingId++;
        const hex = rgbToHex(color.r, color.g, color.b);
        const mapping = { id, color: { r: color.r, g: color.g, b: color.b, hex }, name, count: null };
        state.mappings.push(mapping);
        renderMappingItem(mapping);
        updateAnalyzeButton();
    }

    function renderMappingItem(mapping) {
        const div = document.createElement('div');
        div.className = 'mapping-item';
        div.dataset.id = mapping.id;

        div.innerHTML = `
            <input type="color" class="mapping-color-input" value="${mapping.color.hex}" title="Changer la couleur">
            <input type="text" class="mapping-name-input" value="${escapeHTML(mapping.name)}" placeholder="Nom de l'équipement...">
            <span class="mapping-count-badge" title="Nombre détecté"></span>
            <button class="mapping-delete" title="Supprimer">
                <svg viewBox="0 0 20 20" width="14" height="14"><path d="M6 6l8 8M14 6l-8 8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
            </button>
        `;

        const colorInput = div.querySelector('.mapping-color-input');
        const nameInput = div.querySelector('.mapping-name-input');
        const deleteBtn = div.querySelector('.mapping-delete');

        colorInput.addEventListener('input', () => {
            const hex = colorInput.value;
            const rgb = hexToRgb(hex);
            mapping.color = { ...rgb, hex };
        });

        nameInput.addEventListener('input', () => {
            mapping.name = nameInput.value;
            updateAnalyzeButton();
        });

        deleteBtn.addEventListener('click', () => {
            state.mappings = state.mappings.filter(m => m.id !== mapping.id);
            div.remove();
            updateAnalyzeButton();
            clearResults();
        });

        mappingList.appendChild(div);
    }

    function updateAnalyzeButton() {
        const hasMappings = state.mappings.length > 0 && state.mappings.some(m => m.name.trim());
        const hasImage = state.image !== null;
        btnAnalyze.disabled = !(hasMappings && hasImage);
    }

    // =============================================
    //  COLOR MODAL
    // =============================================
    function bindModal() {
        modalCancel.addEventListener('click', closeColorModal);
        colorModal.querySelector('.modal-backdrop').addEventListener('click', closeColorModal);

        modalConfirm.addEventListener('click', () => {
            const name = modalEquipmentName.value.trim();
            if (!name) {
                modalEquipmentName.focus();
                modalEquipmentName.style.borderColor = '#ef4444';
                return;
            }
            const { r, g, b } = colorModal._color;
            addMapping({ r, g, b }, name);
            closeColorModal();
        });

        // Enter key confirme
        modalEquipmentName.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') modalConfirm.click();
            modalEquipmentName.style.borderColor = '';
        });
    }

    function openColorModal(r, g, b) {
        const hex = rgbToHex(r, g, b);
        colorModal._color = { r, g, b };
        modalSwatch.style.background = hex;
        modalRGBText.textContent = `${hex}  —  RGB(${r}, ${g}, ${b})`;
        modalEquipmentName.value = '';
        modalEquipmentName.style.borderColor = '';
        colorModal.style.display = 'flex';
        setTimeout(() => modalEquipmentName.focus(), 100);
    }

    function closeColorModal() {
        colorModal.style.display = 'none';
    }

    // =============================================
    //  DETECTION ALGORITHM
    // =============================================
    async function runAnalysis() {
        if (!state.image || state.mappings.length === 0) return;

        const tolerance = parseInt(toleranceSlider.value);
        const minSize = parseInt(minSizeSlider.value);
        const { data, width, height } = state.imageData;

        // Show progress
        btnAnalyze.disabled = true;
        analysisProgress.style.display = 'block';
        progressFill.style.width = '0%';
        progressText.textContent = 'Préparation...';

        // Clear overlay
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
        state.results = [];

        // Process each mapping
        const totalMappings = state.mappings.length;

        for (let mi = 0; mi < totalMappings; mi++) {
            const mapping = state.mappings[mi];
            progressText.textContent = `Analyse : ${mapping.name || 'Couleur ' + (mi + 1)}...`;
            progressFill.style.width = ((mi / totalMappings) * 80) + '%';

            // Yield to UI
            await sleep(20);

            // Step 1: find matching pixels
            const matches = new Uint8Array(width * height);
            const targetR = mapping.color.r;
            const targetG = mapping.color.g;
            const targetB = mapping.color.b;
            const tolSq = tolerance * tolerance;

            for (let i = 0, p = 0; i < data.length; i += 4, p++) {
                const dr = data[i] - targetR;
                const dg = data[i + 1] - targetG;
                const db = data[i + 2] - targetB;
                if (dr * dr + dg * dg + db * db <= tolSq) {
                    matches[p] = 1;
                }
            }

            // Step 2: connected component labeling (BFS)
            const labels = new Int32Array(width * height);
            let currentLabel = 0;
            const clusters = [];

            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    const idx = y * width + x;
                    if (matches[idx] === 1 && labels[idx] === 0) {
                        currentLabel++;
                        const cluster = bfs(matches, labels, width, height, x, y, currentLabel);
                        if (cluster.size >= minSize) {
                            clusters.push(cluster);
                        }
                    }
                }
            }

            mapping.count = clusters.length;
            state.results.push({ mappingId: mapping.id, clusters });

            // Update badge on mapping item
            const item = mappingList.querySelector(`[data-id="${mapping.id}"]`);
            if (item) {
                const badge = item.querySelector('.mapping-count-badge');
                badge.textContent = clusters.length;
                badge.classList.add('visible');
            }
        }

        progressFill.style.width = '90%';
        progressText.textContent = 'Dessin des marqueurs...';
        await sleep(20);

        // Draw overlay markers
        drawMarkers();

        progressFill.style.width = '100%';
        progressText.textContent = 'Analyse terminée !';

        // Show results
        renderResults();

        setTimeout(() => {
            analysisProgress.style.display = 'none';
            btnAnalyze.disabled = false;
        }, 800);
    }

    function bfs(matches, labels, width, height, startX, startY, label) {
        const queue = [startX + startY * width];
        labels[startY * width + startX] = label;
        let sumX = 0, sumY = 0, count = 0;
        let head = 0;

        while (head < queue.length) {
            const idx = queue[head++];
            const x = idx % width;
            const y = (idx - x) / width;
            sumX += x;
            sumY += y;
            count++;

            // 4-connectivity neighbors
            const neighbors = [
                y > 0 ? idx - width : -1,
                y < height - 1 ? idx + width : -1,
                x > 0 ? idx - 1 : -1,
                x < width - 1 ? idx + 1 : -1,
            ];

            for (const n of neighbors) {
                if (n >= 0 && matches[n] === 1 && labels[n] === 0) {
                    labels[n] = label;
                    queue.push(n);
                }
            }
        }

        return {
            cx: Math.round(sumX / count),
            cy: Math.round(sumY / count),
            size: count,
        };
    }

    // =============================================
    //  OVERLAY MARKERS
    // =============================================
    function drawMarkers() {
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

        let globalIndex = 1;

        for (const result of state.results) {
            const mapping = state.mappings.find(m => m.id === result.mappingId);
            if (!mapping) continue;

            const { r, g, b } = mapping.color;
            const rgbStr = `rgb(${r},${g},${b})`;

            for (const cluster of result.clusters) {
                // Outer ring
                overlayCtx.beginPath();
                overlayCtx.arc(cluster.cx, cluster.cy, 18, 0, Math.PI * 2);
                overlayCtx.fillStyle = 'rgba(255,255,255,0.85)';
                overlayCtx.fill();
                overlayCtx.strokeStyle = rgbStr;
                overlayCtx.lineWidth = 3;
                overlayCtx.stroke();

                // Inner dot
                overlayCtx.beginPath();
                overlayCtx.arc(cluster.cx, cluster.cy, 6, 0, Math.PI * 2);
                overlayCtx.fillStyle = rgbStr;
                overlayCtx.fill();

                // Number label
                overlayCtx.font = 'bold 11px sans-serif';
                overlayCtx.textAlign = 'center';
                overlayCtx.textBaseline = 'bottom';
                overlayCtx.fillStyle = 'rgba(0,0,0,0.7)';
                overlayCtx.fillText(globalIndex, cluster.cx, cluster.cy - 20);

                globalIndex++;
            }
        }
    }

    // =============================================
    //  RESULTS TABLE
    // =============================================
    function renderResults() {
        let totalCount = 0;
        let totalTypes = 0;

        resultsBody.innerHTML = '';

        for (const result of state.results) {
            const mapping = state.mappings.find(m => m.id === result.mappingId);
            if (!mapping) continue;

            totalCount += result.clusters.length;
            if (result.clusters.length > 0) totalTypes++;

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><span class="color-dot" style="background:${mapping.color.hex}"></span>${mapping.color.hex}</td>
                <td>${escapeHTML(mapping.name)}</td>
                <td><strong>${result.clusters.length}</strong></td>
            `;
            resultsBody.appendChild(tr);
        }

        resultsFoot.innerHTML = `
            <tr>
                <td colspan="2">TOTAL</td>
                <td><strong>${totalCount}</strong></td>
            </tr>
        `;

        resultsSummary.innerHTML = `
            <div class="summary-card">
                <div class="summary-card-value">${totalCount}</div>
                <div class="summary-card-label">Points détectés</div>
            </div>
            <div class="summary-card">
                <div class="summary-card-value">${totalTypes}</div>
                <div class="summary-card-label">Types d'équipements</div>
            </div>
            <div class="summary-card">
                <div class="summary-card-value">${state.mappings.length}</div>
                <div class="summary-card-label">Couleurs analysées</div>
            </div>
        `;

        resultsSection.style.display = 'block';
    }

    function clearResults() {
        resultsSection.style.display = 'none';
        resultsBody.innerHTML = '';
        resultsFoot.innerHTML = '';
        resultsSummary.innerHTML = '';
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

        state.results = [];
        state.mappings.forEach(m => m.count = null);

        // Hide all badges
        mappingList.querySelectorAll('.mapping-count-badge').forEach(b => {
            b.classList.remove('visible');
        });
    }

    // =============================================
    //  EXPORT CSV
    // =============================================
    function bindExport() {
        btnExportCSV.addEventListener('click', exportCSV);
    }

    function exportCSV() {
        if (state.results.length === 0) return;

        // BOM for UTF-8 Excel compatibility
        let csv = '\uFEFF';
        csv += 'Couleur;Équipement;Quantité\n';

        let total = 0;
        for (const result of state.results) {
            const mapping = state.mappings.find(m => m.id === result.mappingId);
            if (!mapping) continue;
            csv += `${mapping.color.hex};${mapping.name};${result.clusters.length}\n`;
            total += result.clusters.length;
        }
        csv += `;TOTAL;${total}\n`;

        // Download
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `PlanScan_Inventaire_${formatDate()}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    }

    // =============================================
    //  UTILITIES
    // =============================================
    function rgbToHex(r, g, b) {
        return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
    }

    function hexToRgb(hex) {
        const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        return result ? {
            r: parseInt(result[1], 16),
            g: parseInt(result[2], 16),
            b: parseInt(result[3], 16),
        } : { r: 0, g: 0, b: 0 };
    }

    function escapeHTML(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function formatDate() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    // =============================================
    //  START
    // =============================================
    init();
})();
