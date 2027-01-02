/**
 * ScreenCaptureManager - 룬·거짓말 탐지기 저부하 화면 분석 모듈
 */
class ScreenCaptureManager {
  constructor() {
    this.mediaStream = null;
    this.capturePending = false;
    this.videoEl = document.getElementById('game-video');
    this.analysisCanvas = document.getElementById('analysis-canvas');
    this.overlayCanvas = document.getElementById('roi-overlay-canvas');
    
    this.analysisCtx = this.analysisCanvas ? this.analysisCanvas.getContext('2d', { willReadFrequently: true }) : null;
    this.overlayCtx = this.overlayCanvas ? this.overlayCanvas.getContext('2d') : null;

    // 초경량 마이크로 ROI 캔버스
    this.runeCanvas = document.createElement('canvas');
    this.runeCtx = this.runeCanvas.getContext('2d', { willReadFrequently: true });

    // 🚨 거탐 전체 화면 다운샘플링 캔버스 (240x135 해상도)
    this.popupCanvas = document.createElement('canvas');
    this.popupCanvas.width = 240;
    this.popupCanvas.height = 135;
    this.popupCtx = this.popupCanvas.getContext('2d', { willReadFrequently: true });
    // 안내 문구 판독용. 240x135에서는 한글 획이 뭉개져 두 배 크기로 따로 줄인다.
    this.popupTextCanvas = document.createElement('canvas');
    this.popupTextCtx = this.popupTextCanvas.getContext('2d', { willReadFrequently: true });
    this.popupZoomCanvas = document.createElement('canvas');
    this.popupZoomCanvas.width = 192;
    this.popupZoomCanvas.height = 224;
    this.popupZoomCtx = this.popupZoomCanvas.getContext('2d', { willReadFrequently: true });
    this.popupPreviewCanvas = document.createElement('canvas');
    // 240x135의 60% 크기. 50%에서는 실제 두 자리 숫자와 네 문장이 한두
    // 픽셀로 뭉쳐 사라졌지만, 이 크기에서는 구조를 보존하면서 픽셀 수는 36%다.
    this.popupPreviewCanvas.width = 144;
    this.popupPreviewCanvas.height = 81;
    this.popupPreviewCtx = this.popupPreviewCanvas.getContext('2d', { willReadFrequently: true });

    this.isStreaming = false;
    this.loopIntervalId = null;
    this.analysisTick = 0;
    this.backgroundGuardPeers = null;
    this.backgroundGuardStarting = null;
    this.videoFrameCallbackId = null;
    this.presentedFrameGeneration = 0;
    this.latestPresentedFrame = null;
    this.lastAnalyzedPopupPresentedSeq = null;
    this.lastAnalyzedPopupFrameBytes = null;
    this.lastAnalyzedPopupFrameWidth = 0;
    this.lastAnalyzedPopupFrameHeight = 0;
    this.popupFrameSequence = 0;
    // 룬 150ms, 거탐 300ms 주기로 검사한다.

    // ⚡ 1사분면 무설정 자동 캡처 범위 (% 비율 단위 - 1사분면 최상단 1줄 제외)
    // 실제 1280x720 사냥 화면 기준 미니맵 내부 전체(제목줄 제외).
    this.runeRoi = { x: 0.3, y: 8.3, w: 14.5, h: 13 };
    this.popupRoi = { x: 0, y: 0, w: 100, h: 100 };

    // 200% 정밀 모달 관련 상태
    this.modalEl = document.getElementById('roi-modal');
    this.modalCanvas = document.getElementById('roi-modal-canvas');
    this.modalCtx = this.modalCanvas ? this.modalCanvas.getContext('2d') : null;
    this.modalWrapper = document.getElementById('roi-canvas-wrapper');
    this.modalViewport = document.getElementById('roi-modal-viewport');

    this.modalTarget = null;
    this.modalZoom = 2.0;
    this.modalTempRoi = { x: 0, y: 0, w: 0, h: 0 };
    this.isModalDragging = false;
    this.modalDragStart = { x: 0, y: 0 };
    this.modalDragCurrent = { x: 0, y: 0 };

    this.initEvents();
  }

  initEvents() {
    if (this.overlayCanvas) {
      this.overlayCanvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
      this.overlayCanvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
      this.overlayCanvas.addEventListener('mouseup', () => this.handleMouseUp());
      this.overlayCanvas.addEventListener('mouseleave', () => this.handleMouseUp());
    }
    window.addEventListener('resize', () => this.resizeCanvas());
    this.videoEl?.addEventListener?.('resize', () => this.resizeCanvas());

    this.initModalEvents();
  }

  handleMouseDown(e) {
    if (!this.isStreaming || !this.overlayCanvas) return;
    const rect = this.overlayCanvas.getBoundingClientRect();
    this.isDragging = true;
    this.dragStart = {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height
    };
    this.dragCurrent = { ...this.dragStart };
  }

  handleMouseMove(e) {
    if (!this.isDragging || !this.overlayCanvas) return;
    const rect = this.overlayCanvas.getBoundingClientRect();
    this.dragCurrent = {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
    };
    this.drawOverlayWithDrag();
  }

  handleMouseUp() {
    if (!this.isDragging) return;
    this.isDragging = false;

    const x1 = Math.min(this.dragStart.x, this.dragCurrent.x);
    const y1 = Math.min(this.dragStart.y, this.dragCurrent.y);
    const w = Math.abs(this.dragCurrent.x - this.dragStart.x);
    const h = Math.abs(this.dragCurrent.y - this.dragStart.y);

    if (w > 0.01 && h > 0.01) {
      this.runeRoi = {
        x: Math.round(x1 * 100 * 10) / 10,
        y: Math.round(y1 * 100 * 10) / 10,
        w: Math.round(w * 100 * 10) / 10,
        h: Math.round(h * 100 * 10) / 10
      };
    }
    this.drawOverlay();
    if (window.saveCurrentConfig) window.saveCurrentConfig();
  }

  drawOverlayWithDrag() {
    this.drawOverlay();
    if (!this.isDragging || !this.overlayCtx) return;

    const w = this.overlayCanvas.width;
    const h = this.overlayCanvas.height;

    const x1 = Math.min(this.dragStart.x, this.dragCurrent.x) * w;
    const y1 = Math.min(this.dragStart.y, this.dragCurrent.y) * h;
    const mw = Math.abs(this.dragCurrent.x - this.dragStart.x) * w;
    const mh = Math.abs(this.dragCurrent.y - this.dragStart.y) * h;

    this.overlayCtx.strokeStyle = '#f39c12';
    this.overlayCtx.lineWidth = 3;
    this.overlayCtx.setLineDash([4, 2]);
    this.overlayCtx.strokeRect(x1, y1, mw, mh);
    this.overlayCtx.setLineDash([]);

    this.overlayCtx.fillStyle = 'rgba(243, 156, 18, 0.2)';
    this.overlayCtx.fillRect(x1, y1, mw, mh);
  }

  initModalEvents() {
    if (!this.modalCanvas) return;

    this.modalCanvas.addEventListener('mousedown', (e) => {
      if (!this.modalTarget) return;
      const rect = this.modalCanvas.getBoundingClientRect();
      this.isModalDragging = true;
      this.modalDragStart = {
        x: (e.clientX - rect.left) / rect.width,
        y: (e.clientY - rect.top) / rect.height
      };
      this.modalDragCurrent = { ...this.modalDragStart };
    });

    this.modalCanvas.addEventListener('mousemove', (e) => {
      if (!this.isModalDragging) return;
      const rect = this.modalCanvas.getBoundingClientRect();
      this.modalDragCurrent = {
        x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
        y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
      };
      this.drawModalCanvas();
    });

    this.modalCanvas.addEventListener('mouseup', () => {
      if (!this.isModalDragging) return;
      this.isModalDragging = false;

      const x1 = Math.min(this.modalDragStart.x, this.modalDragCurrent.x);
      const y1 = Math.min(this.modalDragStart.y, this.modalDragCurrent.y);
      const w = Math.abs(this.modalDragCurrent.x - this.modalDragStart.x);
      const h = Math.abs(this.modalDragCurrent.y - this.modalDragStart.y);

      if (w > 0.01 && h > 0.01) {
        this.modalTempRoi = {
          x: Math.round(x1 * 100),
          y: Math.round(y1 * 100),
          w: Math.round(w * 100),
          h: Math.round(h * 100)
        };
      }
      this.drawModalCanvas();
    });

    if (this.modalViewport) {
      this.modalViewport.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (e.deltaY < 0) {
          this.setModalZoom(this.modalZoom + 0.25);
        } else {
          this.setModalZoom(this.modalZoom - 0.25);
        }
      }, { passive: false });
    }

    const btnZoomOut = document.getElementById('btn-modal-zoom-out');
    const btnZoomIn = document.getElementById('btn-modal-zoom-in');
    const btnZoomReset = document.getElementById('btn-modal-zoom-reset');
    const btnClose = document.getElementById('btn-modal-close');
    const btnApply = document.getElementById('btn-modal-apply');

    if (btnZoomOut) btnZoomOut.onclick = () => this.setModalZoom(this.modalZoom - 0.5);
    if (btnZoomIn) btnZoomIn.onclick = () => this.setModalZoom(this.modalZoom + 0.5);
    if (btnZoomReset) btnZoomReset.onclick = () => this.setModalZoom(1.0);
    if (btnClose) btnClose.onclick = () => this.closeRoiModal();
    if (btnApply) btnApply.onclick = () => this.applyRoiModal();
  }

  setModalZoom(zoomVal) {
    this.modalZoom = Math.max(1.0, Math.min(4.0, zoomVal));
    const txtZoom = document.getElementById('txt-modal-zoom');
    if (txtZoom) txtZoom.textContent = `${Math.round(this.modalZoom * 100)}%`;

    if (this.modalCanvas && this.videoEl) {
      const vWidth = this.videoEl.videoWidth || 1280;
      const vHeight = this.videoEl.videoHeight || 720;
      
      const scaledWidth = Math.round(vWidth * this.modalZoom);
      const scaledHeight = Math.round(vHeight * this.modalZoom);

      this.modalCanvas.style.width = `${scaledWidth}px`;
      this.modalCanvas.style.height = `${scaledHeight}px`;
    }
  }

  openRoiModal(targetType) {
    if (!this.isStreaming || !this.videoEl) {
      alert('먼저 상단의 [▶ 게임 창 공유 시작] 버튼을 눌러 메이플 화면을 연결해 주세요!');
      return;
    }

    if (targetType !== 'rune') return;
    this.modalTarget = targetType;
    this.modalTempRoi = { ...this.runeRoi };

    const titleEl = document.getElementById('roi-modal-title');
    const subTitleEl = document.getElementById('roi-modal-subtitle');

    if (titleEl) titleEl.textContent = '📍 미니맵 영역 지정 (200% 정밀 확대)';
    if (subTitleEl) subTitleEl.textContent = '미니맵의 내부 지도 영역만 마우스 드래그로 직사각형으로 지정하세요.';

    const vWidth = this.videoEl.videoWidth || 1280;
    const vHeight = this.videoEl.videoHeight || 720;

    this.modalCanvas.width = vWidth;
    this.modalCanvas.height = vHeight;

    this.modalCtx.drawImage(this.videoEl, 0, 0, vWidth, vHeight);

    this.setModalZoom(2.0);
    if (this.modalEl) this.modalEl.classList.remove('hidden');

    this.drawModalCanvas();
  }

  drawModalCanvas() {
    if (!this.modalCtx || !this.videoEl) return;

    const w = this.modalCanvas.width;
    const h = this.modalCanvas.height;

    this.modalCtx.drawImage(this.videoEl, 0, 0, w, h);

    this.modalCtx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    this.modalCtx.fillRect(0, 0, w, h);

    let roi = this.modalTempRoi;
    if (this.isModalDragging) {
      const x1 = Math.min(this.modalDragStart.x, this.modalDragCurrent.x);
      const y1 = Math.min(this.modalDragStart.y, this.modalDragCurrent.y);
      const mw = Math.abs(this.modalDragCurrent.x - this.modalDragStart.x);
      const mh = Math.abs(this.modalDragCurrent.y - this.modalDragStart.y);
      roi = { x: x1 * 100, y: y1 * 100, w: mw * 100, h: mh * 100 };
    }

    const rx = (roi.x / 100) * w;
    const ry = (roi.y / 100) * h;
    const rw = (roi.w / 100) * w;
    const rh = (roi.h / 100) * h;

    this.modalCtx.drawImage(this.videoEl, rx, ry, rw, rh, rx, ry, rw, rh);

    const color = this.modalTarget === 'rune' ? '#ff0080' : '#9b59b6';
    const label = this.modalTarget === 'rune' ? '📍 미니맵 지도 선택 영역' : '⚡ 1사분면 버프 선택 영역';

    this.modalCtx.strokeStyle = color;
    this.modalCtx.lineWidth = 3;
    this.modalCtx.strokeRect(rx, ry, rw, rh);

    this.modalCtx.fillStyle = color;
    this.modalCtx.font = 'bold 16px sans-serif';
    this.modalCtx.fillText(label, rx + 6, ry > 22 ? ry - 8 : ry + 20);
  }

  closeRoiModal() {
    if (this.modalEl) this.modalEl.classList.add('hidden');
    this.modalTarget = null;
  }

  applyRoiModal() {
    if (!this.modalTarget || this.modalTempRoi.w <= 0) return;

    if (this.modalTarget === 'rune') this.runeRoi = { ...this.modalTempRoi };

    this.drawOverlay();
    this.closeRoiModal();
    if (window.saveCurrentConfig) window.saveCurrentConfig();
  }

  async startCapture() {
    if (this.isStreaming || this.capturePending) return;

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      alert('현재 브라우저 환경에서 화면 공유(WebRTC)를 지원하지 않거나 보안 연결이 아닙니다.');
      return;
    }

    const startBtn = document.getElementById('btn-start-share');
    this.capturePending = true;
    if (startBtn) startBtn.disabled = true;

    try {
      window.audioNotifier?.initAudioContext();
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
            displaySurface: 'window',
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { max: 15 }
        },
        audio: false
      });
      this.attachSharedCapture(stream);
    } catch (err) {
      if (err.name !== 'NotAllowedError' && err.name !== 'AbortError') {
        console.error('화면 공유 실패:', err);
        alert('화면 공유 중 오류가 발생했습니다: ' + err.message);
      }
    } finally {
      this.capturePending = false;
      if (startBtn) startBtn.disabled = false;
    }
  }

  // All detectors read frames from this video element.
  attachSharedCapture(stream, stopExternal = null) {
    if (this.mediaStream === stream) return;
    if (this.mediaStream) this.stopCapture();
    this.mediaStream = stream;
    this.sharedStop = stopExternal;
    this.sharedCleanups = [];
    this.videoEl.srcObject = stream;
    this.isStreaming = true;
    const ended = () => { if (this.mediaStream === stream) this.stopCapture(); };
    stream.getVideoTracks()[0]?.addEventListener('ended', ended, {once:true});
    if (stopExternal) {
      this.sharedWatch = setInterval(() => {
        if (!stream.getVideoTracks().some(track => track.readyState === 'live')) ended();
      }, 250);
    }
    this.videoEl.play().catch(e => console.log('비디오 재생:', e));
    document.getElementById('screen-placeholder')?.classList.add('hidden');
    this.videoEl.classList.remove('hidden');
    this.analysisCanvas?.classList.remove('hidden');
    this.updateStatusBadge(true);
    this.resizeCanvas();
    this.startBackgroundTimerGuard();
    this.startVideoFrameTracking();
    this.startLoop();
  }

  addSharedCaptureCleanup(cleanup) {
    this.sharedCleanups?.push(cleanup);
  }

  stopCapture() {
    const stream = this.mediaStream;
    const stopExternal = this.sharedStop;
    this.mediaStream = null;
    this.sharedStop = null;
    if (this.sharedWatch) clearInterval(this.sharedWatch);
    this.sharedWatch = null;
    for (const cleanup of this.sharedCleanups ?? []) cleanup();
    this.sharedCleanups = [];
    if (stopExternal) stopExternal();
    else stream?.getTracks().forEach(track => track.stop());
    if (this.videoEl) this.videoEl.srcObject = null;

    this.isStreaming = false;
    this.stopBackgroundTimerGuard();
    this.stopVideoFrameTracking();
    if (this.loopIntervalId) {
      clearInterval(this.loopIntervalId);
      this.loopIntervalId = null;
    }

    if (this.videoEl) this.videoEl.classList.add('hidden');
    if (this.analysisCanvas) this.analysisCanvas.classList.add('hidden');
    const placeholder = document.getElementById('screen-placeholder');
    if (placeholder) placeholder.classList.remove('hidden');

    this.updateStatusBadge(false);
    if (window.imageAnalyzer) window.imageAnalyzer.reset();
  }

  /**
   * Chrome은 소리·WebRTC가 없는 탭이 5분 넘게 뒤로 가면 setInterval을
   * 최악의 경우 1분마다만 확인한다. 거탐 안내창은 약 15초만 보이므로 그
   * 공백에 통째로 빠질 수 있다. 외부 서버나 영상 재인코딩 없이 로컬 데이터
   * 채널 하나만 열어 두면 백그라운드 타이머가 최소 1초 단위로 계속 깨어난다.
   */
  startBackgroundTimerGuard() {
    if (this.backgroundGuardPeers) return Promise.resolve(true);
    if (this.backgroundGuardStarting) return this.backgroundGuardStarting;
    if (typeof window.RTCPeerConnection !== 'function') return Promise.resolve(false);

    this.backgroundGuardStarting = (async () => {
      let sender = null;
      let receiver = null;
      let sendChannel = null;
      let receiveChannel = null;

      try {
        sender = new window.RTCPeerConnection({ iceServers: [] });
        receiver = new window.RTCPeerConnection({ iceServers: [] });
        sender.onicecandidate = (event) => {
          if (event.candidate) receiver.addIceCandidate(event.candidate).catch(() => {});
        };
        receiver.onicecandidate = (event) => {
          if (event.candidate) sender.addIceCandidate(event.candidate).catch(() => {});
        };

        const receiveReady = new Promise((resolve) => {
          receiver.ondatachannel = (event) => {
            receiveChannel = event.channel;
            resolve();
          };
        });
        sendChannel = sender.createDataChannel('maple-background-guard');

        const offer = await sender.createOffer();
        await sender.setLocalDescription(offer);
        await receiver.setRemoteDescription(offer);
        const answer = await receiver.createAnswer();
        await receiver.setLocalDescription(answer);
        await sender.setRemoteDescription(answer);
        await receiveReady;

        if (!this.isStreaming) {
          sendChannel.close();
          receiveChannel?.close();
          sender.close();
          receiver.close();
          return false;
        }

        this.backgroundGuardPeers = { sender, receiver, sendChannel, receiveChannel };
        return true;
      } catch (error) {
        console.warn('[백그라운드 감시] 실시간 연결 보강 실패', error);
        sendChannel?.close();
        receiveChannel?.close();
        sender?.close();
        receiver?.close();
        return false;
      } finally {
        this.backgroundGuardStarting = null;
      }
    })();

    return this.backgroundGuardStarting;
  }

  stopBackgroundTimerGuard() {
    const peers = this.backgroundGuardPeers;
    this.backgroundGuardPeers = null;
    if (!peers) return;
    peers.sendChannel?.close();
    peers.receiveChannel?.close();
    peers.sender?.close();
    peers.receiver?.close();
  }

  startVideoFrameTracking() {
    this.stopVideoFrameTracking();
    if (typeof this.videoEl?.requestVideoFrameCallback !== 'function') return;
    const generation = this.presentedFrameGeneration;
    let seq = 0;
    const onVideoFrame = (_now, metadata) => {
      if (!this.isStreaming || generation !== this.presentedFrameGeneration) return;
      seq++;
      const presentedFrames = Number.isFinite(metadata?.presentedFrames) ? metadata.presentedFrames : seq;
      const mediaTime = Number.isFinite(metadata?.mediaTime) ? metadata.mediaTime : null;
      this.latestPresentedFrame = {
        seq,
        presentedFrames,
        mediaTime,
        receivedAt: Date.now()
      };
      if (window.violetta) {
        try {
          window.violetta.frame(this.videoEl, performance.now(), {
            source: 'rvfc',
            presentedFrames,
            mediaTime
          });
        } catch (error) { console.warn('비올레타 분석 실패', error); }
      }
      try {
        this.videoFrameCallbackId = this.videoEl.requestVideoFrameCallback(onVideoFrame);
      } catch {
        this.videoFrameCallbackId = null;
      }
    };
    try {
      this.videoFrameCallbackId = this.videoEl.requestVideoFrameCallback(onVideoFrame);
    } catch {
      this.videoFrameCallbackId = null;
    }
  }

  stopVideoFrameTracking() {
    this.presentedFrameGeneration++;
    if (this.videoFrameCallbackId !== null) {
      try { this.videoEl?.cancelVideoFrameCallback?.(this.videoFrameCallbackId); } catch {}
      this.videoFrameCallbackId = null;
    }
    this.latestPresentedFrame = null;
    this.lastAnalyzedPopupPresentedSeq = null;
    this.lastAnalyzedPopupFrameBytes = null;
    this.lastAnalyzedPopupFrameWidth = 0;
    this.lastAnalyzedPopupFrameHeight = 0;
    this.popupFrameSequence = 0;
  }

  isSamePopupFrameBytes(imageData) {
    const data = imageData?.data;
    const prev = this.lastAnalyzedPopupFrameBytes;
    if (!data?.length || !prev || prev.length !== data.length) return false;
    if (imageData.width !== this.lastAnalyzedPopupFrameWidth
      || imageData.height !== this.lastAnalyzedPopupFrameHeight) return false;
    if ((data.byteOffset & 3) === 0 && (data.byteLength & 3) === 0) {
      const left = new Uint32Array(data.buffer, data.byteOffset, data.byteLength >>> 2);
      const right = new Uint32Array(prev.buffer, prev.byteOffset, prev.byteLength >>> 2);
      for (let i = 0; i < left.length; i++) {
        if (left[i] !== right[i]) return false;
      }
      return true;
    }
    for (let i = 0; i < data.length; i++) {
      if (data[i] !== prev[i]) return false;
    }
    return true;
  }

  recordAnalyzedPopupFrame(imageData) {
    const data = imageData?.data;
    if (!data?.length) return;
    if (!this.lastAnalyzedPopupFrameBytes || this.lastAnalyzedPopupFrameBytes.length !== data.length) {
      this.lastAnalyzedPopupFrameBytes = new Uint8ClampedArray(data.length);
    }
    this.lastAnalyzedPopupFrameBytes.set(data);
    this.lastAnalyzedPopupFrameWidth = imageData.width || 0;
    this.lastAnalyzedPopupFrameHeight = imageData.height || 0;
    this.lastAnalyzedPopupPresentedSeq = this.latestPresentedFrame?.seq ?? null;
  }

  buildPopupFrameMeta(imageData) {
    const presented = this.latestPresentedFrame;
    const expectedBytes = (imageData?.width || 0) * (imageData?.height || 0) * 4;
    const hasFullPixels = Boolean(imageData?.data?.length && expectedBytes > 0 && imageData.data.length >= expectedBytes);
    const sameBytes = hasFullPixels && this.isSamePopupFrameBytes(imageData);
    const presentedUnchanged = Boolean(
      presented && this.lastAnalyzedPopupPresentedSeq === presented.seq
    );
    // 포그라운드에서는 rVFC 제시 프레임 번호와 픽셀이 모두 그대로일 때,
    // 백그라운드/rVFC 미지원에서는 전체 픽셀이 완전히 동일할 때 중복 정지 프레임으로 판단한다.
    const isDuplicateFrame = presented
      ? (presentedUnchanged && sameBytes)
      : sameBytes;
    if (!isDuplicateFrame) {
      this.popupFrameSequence++;
      if (hasFullPixels) this.recordAnalyzedPopupFrame(imageData);
      else this.lastAnalyzedPopupPresentedSeq = presented?.seq ?? null;
    }
    return {
      frameId: this.popupFrameSequence,
      isDuplicateFrame,
      presentedFrames: presented?.presentedFrames ?? null,
      mediaTime: presented?.mediaTime ?? null,
      documentHidden: Boolean(document.hidden),
      capturedAt: Date.now()
    };
  }

  /**
   * 150ms 중간 틱은 절반 크기 화면에서 네 거탐 패널 템플릿과 떠다니는
   * 발동 안내 후보를 확인한다.
   * 순수 후보 탐색이라 운영 상태와 알림을 건드리지 않으며, 후보일 때만 원래
   * 240x135 색·구조·시간 정밀 판정을 당긴다.
   */
  hasPopupFastTemplateSignal(imageData) {
    if (!imageData?.data?.length || !window.imageAnalyzer?.findPopupTemplateMatch) return false;
    const raw = window.imageAnalyzer.findPopupTemplateMatch(imageData);
    if (raw?.found) return true;
    const floating = window.imageAnalyzer.findFloatingActivationFastEvidence?.(imageData);
    return Boolean(floating?.found);
  }

  updateStatusBadge(isConnected) {
    const badge = document.getElementById('stream-status-badge');
    const text = document.getElementById('stream-status-text');
    const startBtn = document.getElementById('btn-start-share');
    const stopBtn = document.getElementById('btn-stop-share');

    const runePill = document.getElementById('rune-status-pill');
    const popupPill = document.getElementById('popup-status-pill');

    if (badge) {
      badge.className = isConnected ? 'status-badge live' : 'status-badge disconnected';
    }
    if (text) {
      text.textContent = isConnected ? '게임 화면 공유 중' : '화면 공유 대기 중';
    }

    if (isConnected) {
      if (runePill && !window.imageAnalyzer?.runeState.isDetected) {
        runePill.textContent = '🟢 미니맵 스캔 중 (인식되지 않음)';
        runePill.className = 'status-pill active';
      }
      if (popupPill && !window.imageAnalyzer?.popupState.isDetected) {
        popupPill.textContent = document.getElementById('toggle-popup-detection')?.checked ? '감시 중' : '감시 꺼짐';
        popupPill.className = 'status-pill active';
      }
    } else {
      if (runePill) { runePill.textContent = '⚪ 대기 중 (연결 안 됨)'; runePill.className = 'status-pill'; }
      if (popupPill) { popupPill.textContent = '⚪ 대기 중 (연결 안 됨)'; popupPill.className = 'status-pill'; }
    }

    if (startBtn) startBtn.classList.toggle('hidden', isConnected);
    if (stopBtn) stopBtn.classList.toggle('hidden', !isConnected);
  }

  resizeCanvas() {
    if (!this.videoEl || !this.analysisCanvas || !this.overlayCanvas) return;
    const width = this.videoEl.videoWidth || 1280;
    const height = this.videoEl.videoHeight || 720;

    if (this.analysisCanvas.width !== width || this.analysisCanvas.height !== height) {
      this.analysisCanvas.width = width;
      this.analysisCanvas.height = height;
    }

    const rect = this.videoEl.getBoundingClientRect();
    if (this.overlayCanvas.width !== rect.width || this.overlayCanvas.height !== rect.height) {
      this.overlayCanvas.width = rect.width;
      this.overlayCanvas.height = rect.height;
    }

    this.drawOverlay();
  }

  drawOverlay() {
    if (!this.overlayCtx) return;
    const w = this.overlayCanvas.width;
    const h = this.overlayCanvas.height;
    this.overlayCtx.clearRect(0, 0, w, h);

    if (!this.isStreaming) return;

    if (this.getMonitorRegions) {
      const {videoWidth, videoHeight} = this.videoEl;
      if (!videoWidth || !videoHeight) return;
      const scale = Math.min(w / videoWidth, h / videoHeight);
      const width = videoWidth * scale;
      const height = videoHeight * scale;
      const frame = {x:(w-width)/2, y:(h-height)/2, width, height};
      for (const {roi,color,label} of this.getMonitorRegions()) {
        this.drawRoiBox(roi, color, label, frame);
      }
    } else {
      this.drawRoiBox(this.runeRoi, 'rgba(255, 0, 128, 0.9)', '📍 미니맵 (룬)');
    }
  }

  drawRoiBox(roi, color, label, frame = {x:0, y:0, width:this.overlayCanvas.width, height:this.overlayCanvas.height}) {
    const rx = frame.x + (roi.x / 100) * frame.width;
    const ry = frame.y + (roi.y / 100) * frame.height;
    const rw = (roi.w / 100) * frame.width;
    const rh = (roi.h / 100) * frame.height;

    this.overlayCtx.strokeStyle = color;
    this.overlayCtx.lineWidth = 2.5;
    this.overlayCtx.setLineDash([6, 3]);
    this.overlayCtx.strokeRect(rx, ry, rw, rh);
    this.overlayCtx.setLineDash([]);

    // 배경 라벨 뱃지
    this.overlayCtx.fillStyle = color;
    this.overlayCtx.font = 'bold 12px sans-serif';
    const textWidth = this.overlayCtx.measureText(label).width;
    
    const labelY = ry - frame.y > 22 ? ry - 22 : ry + 2;
    const labelX = Math.min(rx, frame.x + Math.max(0, frame.width - textWidth - 12));
    this.overlayCtx.fillRect(labelX, labelY, textWidth + 12, 20);

    this.overlayCtx.fillStyle = '#ffffff';
    this.overlayCtx.fillText(label, labelX + 6, labelY + 14);
  }

  startLoop() {
    if (this.loopIntervalId) {
      clearInterval(this.loopIntervalId);
    }
    if (this.videoFrameCallbackId === null && typeof this.videoEl?.requestVideoFrameCallback === 'function') {
      this.startVideoFrameTracking();
    }

    this.loopIntervalId = setInterval(() => {
      if (!this.isStreaming || !this.videoEl) return;
      // 게임·Chrome 부하로 버퍼가 잠깐 줄어도 현재 프레임(HAVE_CURRENT_DATA)은
      // 이미 Canvas에 그릴 수 있다. HAVE_ENOUGH_DATA(4)만 허용하면 readyState가
      // 2~3인 동안 룬·거탐 검사를 통째로 건너뛰므로, 표시 가능한 프레임부터 분석한다.
      if (this.videoEl.readyState >= this.videoEl.HAVE_CURRENT_DATA) {
        const vWidth = this.videoEl.videoWidth || 1280;
        const vHeight = this.videoEl.videoHeight || 720;

        if (window.imageAnalyzer) {
          const safelyAnalyze = (label, analyze) => {
            try {
              analyze();
            } catch (error) {
              console.error(`[${label}] 프레임 분석 실패`, error);
            }
          };

          const runeEnabled = document.getElementById('toggle-rune-detection')?.checked;
          const popupEnabled = document.getElementById('toggle-popup-detection')?.checked;

          // 룬 마이크로 ROI는 기존과 같은 150ms 주기를 유지한다.
          if (runeEnabled) {
            const rx = Math.max(0, Math.round((this.runeRoi.x / 100) * vWidth));
            const ry = Math.max(0, Math.round((this.runeRoi.y / 100) * vHeight));
            const rw = Math.max(10, Math.round((this.runeRoi.w / 100) * vWidth));
            const rh = Math.max(10, Math.round((this.runeRoi.h / 100) * vHeight));
            if (this.runeCanvas.width !== rw || this.runeCanvas.height !== rh) {
              this.runeCanvas.width = rw;
              this.runeCanvas.height = rh;
            }
            this.runeCtx.drawImage(this.videoEl, rx, ry, rw, rh, 0, 0, rw, rh);
            const runeImageData = this.runeCtx.getImageData(0, 0, rw, rh);
            safelyAnalyze('룬', () => window.imageAnalyzer.processRuneFrame(runeImageData, null));
          }

          this.analysisTick = (this.analysisTick + 1) % 2;
          // 보이는 탭에서는 기존 300ms 저부하 주기를 유지한다. Chrome이 뒤에 있는
          // 탭의 타이머를 1초 단위로 모을 때는 매번 거탐을 검사해, 추가 2배 지연을
          // 만들지 않는다. 백그라운드에서도 전체 화면은 초당 1장뿐이라 부담이 작다.
          const popupTickDue = document.hidden || this.analysisTick === 1;
          if (popupEnabled) {
            const popupHeight = 135;
            const popupWidth = Math.max(
              180,
              Math.min(360, Math.round((vWidth / Math.max(1, vHeight)) * popupHeight))
            );
            let shouldAnalyzePopup = popupTickDue;
            if (!popupTickDue) {
              this.popupPreviewCtx.drawImage(
                this.videoEl, 0, 0, vWidth, vHeight, 0, 0,
                this.popupPreviewCanvas.width, this.popupPreviewCanvas.height
              );
              const preview = this.popupPreviewCtx.getImageData(
                0, 0, this.popupPreviewCanvas.width, this.popupPreviewCanvas.height
              );
              shouldAnalyzePopup = this.hasPopupFastTemplateSignal(preview)
                || Boolean(window.violetta?.needsLocate?.())
                || Boolean(window.lieDetectorVariants?.hasFastSignal?.(preview));
            }
            if (shouldAnalyzePopup) {
              if (this.popupCanvas.width !== popupWidth || this.popupCanvas.height !== popupHeight) {
                this.popupCanvas.width = popupWidth;
                this.popupCanvas.height = popupHeight;
              }
              this.popupCtx.drawImage(
                this.videoEl, 0, 0, vWidth, vHeight, 0, 0, popupWidth, popupHeight
              );
              const popupImageData = this.popupCtx.getImageData(0, 0, popupWidth, popupHeight);
              const textWidth = popupWidth * 2;
              const textHeight = popupHeight * 2;
              if (this.popupTextCanvas.width !== textWidth || this.popupTextCanvas.height !== textHeight) {
                this.popupTextCanvas.width = textWidth;
                this.popupTextCanvas.height = textHeight;
              }
              this.popupTextCtx.drawImage(
                this.videoEl, 0, 0, vWidth, vHeight, 0, 0, textWidth, textHeight
              );
              popupImageData.textImage = this.popupTextCtx.getImageData(0, 0, textWidth, textHeight);
              // 문구 후보가 나온 자리만 두 배 크기로 다시 잘라 준다. 화면 밖은 검게 남는다.
              popupImageData.phraseZoom = (centerX, centerY) => {
                const { width, height } = this.popupZoomCanvas;
                const sourceWidth = width * vWidth / (textWidth * 2);
                const sourceHeight = height * vHeight / (textHeight * 2);
                this.popupZoomCtx.clearRect(0, 0, width, height);
                this.popupZoomCtx.drawImage(
                  this.videoEl, centerX * vWidth - sourceWidth / 2, centerY * vHeight - sourceHeight / 2,
                  sourceWidth, sourceHeight, 0, 0, width, height
                );
                return this.popupZoomCtx.getImageData(0, 0, width, height);
              };
              popupImageData.frameMeta = this.buildPopupFrameMeta(popupImageData);
              safelyAnalyze('거짓말 탐지기', () => (
                window.imageAnalyzer.processPopupStructureFrame(popupImageData)
              ));
              // Also process hidden tabs where requestVideoFrameCallback can pause.
              if(window.violetta) safelyAnalyze('비올레타', () => window.violetta.scan(
                popupImageData.textImage, this.videoEl, window.imageAnalyzer.popupState.popupEventActive
              ));
              if (window.lieDetectorVariants) safelyAnalyze('거탐 유형 알림', () => window.lieDetectorVariants.scan(
                popupImageData.textImage, this.videoEl, {
                  violettaActive: Boolean(window.violetta?.isActive?.()),
                }
              ));
            }
          }
        }
      }
    }, 150);
  }
}

window.screenCaptureManager = new ScreenCaptureManager();
