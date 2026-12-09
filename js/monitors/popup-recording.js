const CLIP_MS = 20_000;
const ENABLED_KEY = 'maple-popup-recording-enabled';
const WRITE_PERMISSION = { mode: 'readwrite' };
const CHOOSE_FOLDER = '바탕화면에 메이플 녹화 같은 하위 폴더를 만들어 선택하세요. 미선택 시 브라우저 다운로드 위치에 저장합니다.';
const MAX_PRE_ALERT_FRAMES = 8;
const FALLBACK_DOWNLOAD_STAGGER_MS = 250;

function hasValidAnalysisBox(evidence) {
  const box = evidence?.analysisBox;
  const size = evidence?.analysisSize;
  return Boolean(
    box && size
    && Number.isFinite(size.width) && size.width > 0
    && Number.isFinite(size.height) && size.height > 0
    && Number.isFinite(box.x) && Number.isFinite(box.y)
    && Number.isFinite(box.width) && box.width > 0
    && Number.isFinite(box.height) && box.height > 0
  );
}

function encodeCanvasPng(canvas) {
  if (typeof canvas?.toBlob !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob || null), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

function drawFrameRgba(canvas, ctx, frame) {
  if (!frame?.data?.length || !(frame.width > 0) || !(frame.height > 0)) return false;
  if (typeof ImageData !== 'function' || typeof ctx?.putImageData !== 'function') return false;
  canvas.width = frame.width;
  canvas.height = frame.height;
  const bytes = frame.data instanceof Uint8ClampedArray
    ? frame.data
    : new Uint8ClampedArray(frame.data);
  if (bytes.length !== frame.width * frame.height * 4) return false;
  ctx.putImageData(new ImageData(bytes, frame.width, frame.height), 0, 0);
  return true;
}

function renderPreAlertSheet(frames) {
  const valid = Array.isArray(frames)
    ? frames.filter((frame) => frame?.data?.length && frame.width > 0 && frame.height > 0).slice(-MAX_PRE_ALERT_FRAMES)
    : [];
  if (!valid.length || typeof ImageData !== 'function') return Promise.resolve(null);
  try {
    const cols = Math.min(4, valid.length);
    const rows = Math.ceil(valid.length / cols);
    const cellW = Math.max(...valid.map((frame) => frame.width));
    const cellH = Math.max(...valid.map((frame) => frame.height));
    const headerH = 22;
    const gap = 4;
    const sheet = document.createElement('canvas');
    sheet.width = cols * cellW + (cols + 1) * gap;
    sheet.height = rows * (cellH + headerH) + (rows + 1) * gap;
    const ctx = sheet.getContext('2d');
    if (!ctx) return Promise.resolve(null);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, sheet.width, sheet.height);

    const scratch = document.createElement('canvas');
    const scratchCtx = scratch.getContext('2d');
    if (!scratchCtx) return Promise.resolve(null);

    valid.forEach((frame, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const cellX = gap + col * (cellW + gap);
      const cellY = gap + row * (cellH + headerH + gap);

      ctx.fillStyle = frame.verified ? '#7f1d1d' : '#1e293b';
      ctx.fillRect(cellX, cellY, cellW, headerH);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '11px monospace';
      const offsetLabel = Number.isFinite(frame.offsetFromAlertMs) ? `${frame.offsetFromAlertMs}ms` : '';
      const frameLabel = frame.frameId != null ? `#${frame.frameId}` : `F${index + 1}`;
      const scoreLabel = Number.isFinite(frame.confidence)
        ? ` c=${frame.confidence}`
        : (Number.isFinite(frame.normalizedScore) ? ` s=${frame.normalizedScore}` : '');
      const statusLabel = frame.verified ? ' V' : '';
      ctx.fillText(`${frameLabel} ${offsetLabel}${statusLabel}${scoreLabel}`.trim(), cellX + 4, cellY + 15, cellW - 8);

      if (drawFrameRgba(scratch, scratchCtx, frame)) {
        ctx.drawImage(scratch, cellX, cellY + headerH, cellW, cellH);
      }
      if (frame.box && Number.isFinite(frame.box.x) && Number.isFinite(frame.box.y)
        && frame.box.width > 0 && frame.box.height > 0) {
        const sx = cellW / frame.width;
        const sy = cellH / frame.height;
        ctx.strokeStyle = '#ff3636';
        ctx.lineWidth = 2;
        ctx.strokeRect(
          cellX + frame.box.x * sx,
          cellY + headerH + frame.box.y * sy,
          frame.box.width * sx,
          frame.box.height * sy
        );
      }
    });
    return encodeCanvasPng(sheet);
  } catch {
    return Promise.resolve(null);
  }
}

async function folderPreference(folder) {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open('maple-recording', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('preferences');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction('preferences', folder ? 'readwrite' : 'readonly');
      const store = transaction.objectStore('preferences');
      const request = folder ? store.put(folder, 'desktop-folder') : store.get('desktop-folder');
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export function bindPopupRecording(panel) {
  const toggle = panel.querySelector('[data-record-enabled]');
  const choose = panel.querySelector('[data-record-folder]');
  const reauthorize = panel.querySelector('[data-record-reauthorize]');
  const download = panel.querySelector('[data-record-download]');
  const status = panel.querySelector('[data-record-status]');
  let folder;
  let current;
  let latestClip;
  let initialized = false;
  let selecting = false;
  let savingCount = 0;
  let saveQueue = Promise.resolve();
  let evidenceRenderToken = 0;

  function show(message) {
    status.textContent = message;
  }

  function updateButtons() {
    const busy = Boolean(current) || savingCount > 0;
    choose.disabled = !initialized || toggle.disabled || selecting || busy ||
      typeof window.showDirectoryPicker !== 'function';
    reauthorize.disabled = !initialized || toggle.disabled || selecting || busy;
  }

  function showPermission(granted) {
    reauthorize.hidden = granted || typeof folder?.requestPermission !== 'function';
    show(granted
      ? '저장 폴더: ' + folder.name
      : '폴더 쓰기 권한이 필요합니다. 저장 권한을 다시 허용하거나 다른 폴더를 선택하세요.');
  }

  async function restore() {
    try {
      toggle.checked = localStorage.getItem(ENABLED_KEY) === 'true';
      folder = await folderPreference();
      if (folder) showPermission(await folder.queryPermission(WRITE_PERMISSION) === 'granted');
      else show(CHOOSE_FOLDER);
    } catch {
      if (folder) showPermission(false);
      else show(CHOOSE_FOLDER);
    } finally {
      initialized = true;
      toggle.disabled = typeof MediaRecorder !== 'function';
      updateButtons();
      if (toggle.disabled) {
        reauthorize.hidden = true;
        show('이 브라우저는 화면 녹화를 지원하지 않습니다.');
      } else if (choose.disabled && !folder) {
        show('이 브라우저에서는 기본 다운로드 위치에 저장합니다.');
      }
    }
  }

  toggle.addEventListener('change', () => {
    try { localStorage.setItem(ENABLED_KEY, String(toggle.checked)); }
    catch { /* The choice still applies in the current page. */ }
  });

  choose.addEventListener('click', async () => {
    if (selecting || current) return;
    selecting = true;
    updateButtons();
    try {
      const selected = await window.showDirectoryPicker({ ...WRITE_PERMISSION, id: 'maple-desktop-recordings', startIn: 'desktop' });
      folder = selected;
      const granted = await selected.queryPermission(WRITE_PERMISSION) === 'granted';
      showPermission(granted);
      try { await folderPreference(selected); }
      catch {
        if (granted) show('저장 폴더: ' + selected.name + ' · 새로고침하면 다시 선택해야 합니다.');
      }
    } catch (error) {
      if (error.name === 'SecurityError') {
        show('브라우저가 폴더 접근을 막았습니다. Chrome 또는 Edge의 일반 탭에서 페이지를 열고 다시 선택하세요.');
      } else {
        show('폴더 선택이 완료되지 않았습니다. ' + CHOOSE_FOLDER);
      }
    } finally {
      selecting = false;
      updateButtons();
    }
  });

  reauthorize.addEventListener('click', async () => {
    if (selecting || current || !folder) return;
    selecting = true;
    updateButtons();
    try {
      showPermission(await folder.requestPermission(WRITE_PERMISSION) === 'granted');
    } catch {
      showPermission(false);
    } finally {
      selecting = false;
      updateButtons();
    }
  });

  function downloadClip(clip) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(clip.blob);
    link.download = clip.name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  download.addEventListener('click', () => {
    if (latestClip) downloadClip(latestClip);
  });

  function renderEvidenceLinks(files) {
    const links = panel.querySelector('[data-evidence-links]');
    if (!links) return;
    links.replaceChildren();
    for (const file of files) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-small btn-secondary';
      button.textContent = file.name.endsWith('.json')
        ? '감지 기록 다운로드'
        : (file.name.includes('-prealert.') ? '직전 프레임 모음 다운로드' : '캡처 다운로드');
      button.onclick = () => downloadClip(file);
      links.append(button);
    }
  }

  function triggerFallbackDownloads(files) {
    files.forEach((clip, index) => {
      if (index === 0) downloadClip(clip);
      else setTimeout(() => downloadClip(clip), index * FALLBACK_DOWNLOAD_STAGGER_MS);
    });
  }

  function saveClip(files, destination) {
    const task = saveQueue.catch(() => {}).then(async () => {
      const videoFile = files.find((file) => /\.(?:webm|mp4)$/i.test(file.name));
      if (videoFile) {
        latestClip = videoFile;
        download.hidden = false;
      }
      let permissionMissing = false;
      let savedCount = 0;
      const unsaved = [];

      try {
        permissionMissing = Boolean(destination) && await destination.queryPermission(WRITE_PERMISSION) !== 'granted';
      } catch (error) {
        permissionMissing = error?.name === 'NotAllowedError' || error?.name === 'SecurityError';
      }

      if (destination && !permissionMissing) {
        show('선택한 폴더에 저장 중…');
        for (let index = 0; index < files.length; index++) {
          const clip = files[index];
          let output = null;
          try {
            const file = await destination.getFileHandle(clip.name, { create: true });
            output = await file.createWritable();
            await output.write(clip.blob);
            await output.close();
            output = null;
            savedCount++;
          } catch (error) {
            permissionMissing = error?.name === 'NotAllowedError' || error?.name === 'SecurityError';
            try { await output?.abort(); } catch { /* The stream may already be closed. */ }
            unsaved.push(...files.slice(index));
            break;
          }
        }
        if (!unsaved.length) {
          if (destination === folder) reauthorize.hidden = true;
          show('녹화 저장 완료 · ' + destination.name);
          return;
        }
      } else {
        unsaved.push(...files);
      }

      triggerFallbackDownloads(unsaved);
      if (permissionMissing && destination === folder && typeof destination?.requestPermission === 'function') {
        reauthorize.hidden = false;
        show(savedCount > 0
          ? '일부 파일만 폴더에 저장됐고 나머지는 브라우저 다운로드를 요청했습니다. 저장 권한을 다시 허용하세요.'
          : '폴더 쓰기 권한이 없어 브라우저 다운로드를 요청했습니다. 다음 녹화 전에 저장 권한을 다시 허용하세요.');
      } else if (savedCount > 0) {
        show('일부 파일 저장에 실패해 남은 증거 파일의 브라우저 다운로드를 요청했습니다.');
      } else {
        show('브라우저 다운로드 요청 완료 · 차단되면 아래 다운로드 버튼을 눌러주세요.');
      }
    });
    saveQueue = task;
    return task;
  }

  async function buildEvidenceFiles(base, videoFile, events, startedAt) {
    const files = videoFile ? [videoFile] : [];
    const alerts = [];
    for (const [index, item] of events.entries()) {
      const suffix = index ? '-' + (index + 1) : '';
      const png = await item.snapshot;
      const screenshot = png ? base + suffix + '.png' : null;
      if (png) files.push({ name: screenshot, blob: png });
      const preAlertPng = await item.preAlertSnapshot;
      const preAlertSheet = preAlertPng ? base + suffix + '-prealert.png' : null;
      if (preAlertPng) files.push({ name: preAlertSheet, blob: preAlertPng });
      const offsetMs = Number.isFinite(startedAt)
        ? Math.max(0, Date.parse(item.event.alertAt) - startedAt)
        : 0;
      alerts.push({ ...item.event, offsetMs, screenshot, preAlertSheet });
    }
    const metadata = {
      video: videoFile?.name ?? null,
      recordingStartedAt: Number.isFinite(startedAt) ? new Date(startedAt).toISOString() : null,
      alerts
    };
    files.push({
      name: base + '.json',
      blob: new Blob([JSON.stringify(metadata, null, 2)], { type: 'application/json' })
    });
    return files;
  }

  function stop() {
    if (!current) return;
    clearTimeout(current.timeout);
    if (current.recorder.state !== 'inactive') current.recorder.stop();
  }

  function record(stream, video, evidence) {
    const { preAlertFrames, ...serializableEvidence } = evidence && typeof evidence === 'object' ? evidence : {};
    const event = { ...serializableEvidence, alertAt: new Date().toISOString(), region: null };
    const preview = panel.querySelector('[data-alert-preview]');
    let snapshot = Promise.resolve(null);
    const preAlertSnapshot = renderPreAlertSheet(preAlertFrames);

    try {
      const snapCanvas = document.createElement('canvas');
      let rendered = false;
      if (video?.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        snapCanvas.width = video.videoWidth;
        snapCanvas.height = video.videoHeight;
        event.sourceSize = { width: snapCanvas.width, height: snapCanvas.height };
        const ctx = snapCanvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0);
          if (hasValidAnalysisBox(serializableEvidence)) {
            const { x, y, width, height } = serializableEvidence.analysisBox;
            const sx = snapCanvas.width / serializableEvidence.analysisSize.width;
            const sy = snapCanvas.height / serializableEvidence.analysisSize.height;
            const left = Math.max(0, Math.floor(x * sx));
            const top = Math.max(0, Math.floor(y * sy));
            event.region = {
              x: left,
              y: top,
              width: Math.max(1, Math.min(snapCanvas.width, Math.ceil((x + width) * sx)) - left),
              height: Math.max(1, Math.min(snapCanvas.height, Math.ceil((y + height) * sy)) - top)
            };
            ctx.strokeStyle = '#ff3636';
            ctx.lineWidth = Math.max(2, snapCanvas.width / 480);
            ctx.strokeRect(left, top, event.region.width, event.region.height);
          }
          rendered = true;
        }
      } else if (Array.isArray(preAlertFrames) && preAlertFrames.length) {
        const lastFrame = preAlertFrames[preAlertFrames.length - 1];
        const ctx = snapCanvas.getContext('2d');
        if (ctx && drawFrameRgba(snapCanvas, ctx, lastFrame)) {
          event.sourceSize = { width: snapCanvas.width, height: snapCanvas.height };
          if (lastFrame.box && lastFrame.box.width > 0 && lastFrame.box.height > 0) {
            event.region = { ...lastFrame.box };
            ctx.strokeStyle = '#ff3636';
            ctx.lineWidth = 2;
            ctx.strokeRect(lastFrame.box.x, lastFrame.box.y, lastFrame.box.width, lastFrame.box.height);
          }
          rendered = true;
        }
      }

      if (rendered) {
        const previewCanvas = preview?.querySelector('canvas');
        if (previewCanvas) {
          previewCanvas.width = snapCanvas.width;
          previewCanvas.height = snapCanvas.height;
          previewCanvas.getContext('2d')?.drawImage(snapCanvas, 0, 0);
          preview.hidden = false;
        }
        snapshot = encodeCanvasPng(snapCanvas);
      } else if (preview) {
        preview.hidden = true;
      }
    } catch {
      if (preview) preview.hidden = true;
    }

    if (current?.recorder.state === 'recording') {
      current.events.push({ event, snapshot, preAlertSnapshot });
      return;
    }

    const canRecordVideo = initialized && toggle.checked && !current && typeof MediaRecorder === 'function';
    const tracks = canRecordVideo
      ? (stream?.getVideoTracks().filter(track => track.readyState === 'live') || [])
      : [];
    if (!canRecordVideo || !tracks.length) {
      // 녹화가 꺼져 있거나 스트림이 없을 때도 이전 녹화의 오래된 다운로드 버튼을 지우고
      // 방금 발생한 알림의 PNG/직전 프레임/JSON 증거를 바로 내려받을 수 있게 갱신한다.
      const token = ++evidenceRenderToken;
      const recordedAt = new Date().toISOString().replace(/[:.]/g, '-');
      const base = `메이플-거탐-${recordedAt}-${crypto.randomUUID().slice(0, 8)}`;
      renderEvidenceLinks([]);
      void buildEvidenceFiles(base, null, [{ event, snapshot, preAlertSnapshot }], null).then((files) => {
        if (token === evidenceRenderToken && !current) renderEvidenceLinks(files);
      });
      return;
    }

    const mimeType = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4']
      .find(type => MediaRecorder.isTypeSupported(type));
    try {
      const recorder = new MediaRecorder(new MediaStream(tracks), {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 2_000_000,
      });
      const chunks = [];
      const destination = folder;
      const recordedAt = new Date().toISOString().replace(/[:.]/g, '-');
      const startedAt = Date.now();
      const job = { recorder, timeout: null, settled: false, events: [{ event, snapshot, preAlertSnapshot }] };
      current = job;
      recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      recorder.onerror = () => {
        if (job.settled) return;
        job.settled = true;
        clearTimeout(job.timeout);
        if (current === job) current = undefined;
        savingCount++;
        updateButtons();
        const base = `메이플-거탐-${recordedAt}-${crypto.randomUUID().slice(0, 8)}`;
        void buildEvidenceFiles(base, null, job.events, startedAt)
          .then(async (files) => {
            evidenceRenderToken++;
            renderEvidenceLinks(files);
            await saveClip(files, destination);
            show('영상 녹화는 실패했지만 감지 증거(PNG·JSON)를 저장했습니다.');
          })
          .catch(() => show('공유 화면을 녹화하지 못했습니다.'))
          .finally(() => {
            savingCount = Math.max(0, savingCount - 1);
            updateButtons();
          });
      };
      recorder.onstop = async () => {
        if (job.settled) return;
        job.settled = true;
        clearTimeout(job.timeout);
        // 저장 비동기 작업 중 새 거탐 알림이 오면 바로 새 녹화를 시작할 수 있도록
        // onstop 진입 즉시 current 슬롯을 비우고 savingCount로 완료 상태를 분리한다.
        if (current === job) current = undefined;
        savingCount++;
        updateButtons();
        try {
          const baseId = crypto.randomUUID().slice(0, 8);
          if (!chunks.length) {
            const base = `메이플-거탐-${recordedAt}-${baseId}`;
            const files = await buildEvidenceFiles(base, null, job.events, startedAt);
            evidenceRenderToken++;
            renderEvidenceLinks(files);
            await saveClip(files, destination);
            show('공유 화면이 종료돼 영상은 없지만 감지 증거(PNG·JSON)를 저장했습니다.');
            return;
          }
          const type = recorder.mimeType || chunks[0].type || 'video/webm';
          const extension = type.includes('mp4') ? 'mp4' : 'webm';
          const name = `메이플-거탐-${recordedAt}-${baseId}.${extension}`;
          const base = name.slice(0, -(extension.length + 1));
          const videoFile = { name, blob: new Blob(chunks, { type }) };
          const files = await buildEvidenceFiles(base, videoFile, job.events, startedAt);
          evidenceRenderToken++;
          renderEvidenceLinks(files.slice(1));
          await saveClip(files, destination);
        } finally {
          savingCount = Math.max(0, savingCount - 1);
          updateButtons();
        }
      };
      recorder.start(1000);
      job.timeout = setTimeout(() => {
        if (current === job) stop();
      }, CLIP_MS);
      updateButtons();
      show('거탐 감지 · 공유 화면 20초 녹화 중…');
    } catch {
      current = undefined;
      updateButtons();
      show('공유 화면 녹화를 시작하지 못했습니다.');
    }
  }

  void restore();
  return { record, stop };
}
