/**
 * PipController - Picture-in-Picture 룬·거탐 상태 오버레이 관리자
 */
class PipController {
  constructor() {
    this.pipWindow = null;
    this.pipCanvas = document.createElement('canvas');
    this.pipCanvas.width = 360;
    this.pipCanvas.height = 120;
    this.pipCtx = this.pipCanvas.getContext('2d');

    this.pipVideo = document.createElement('video');
    this.pipVideo.autoplay = true;
    this.pipVideo.muted = true;

    this.isPipActive = false;
    this.renderInterval = null;
    this.updateTimer = null;
  }

  async togglePip() {
    if (this.isPipActive) {
      this.closePip();
    } else {
      await this.openPip();
    }
  }

  async openPip() {
    try {
      // 1. Document Picture-in-Picture API 지원 여부 확인 (Chrome 111+)
      if ('documentPictureInPicture' in window) {
        this.pipWindow = await window.documentPictureInPicture.requestWindow({
          width: 320,
          height: 130
        });

        // 스타일 복사
        const style = document.createElement('style');
        style.textContent = `
          body {
            background: #0a0d14;
            color: #f1f2f6;
            font-family: system-ui, sans-serif;
            margin: 0;
            padding: 12px;
            box-sizing: border-box;
          }
          .pip-container {
            display: flex;
            flex-direction: column;
            gap: 8px;
          }
          .status-box {
            background: rgba(255,255,255,0.06);
            border-radius: 8px;
            padding: 8px 12px;
            border: 1px solid rgba(255,255,255,0.1);
          }
          .status-title { font-size: 12px; color: #a4b0be; font-weight: bold; }
          .status-title.countdown { font-size: 18px; color: #ffd35b; }
          .alert-pill {
            display: inline-block;
            font-size: 11px;
            font-weight: bold;
            padding: 3px 8px;
            border-radius: 12px;
            background: #2ed573;
            color: #000;
            margin-top: 4px;
          }
          .alert-pill.warn {
            background: #ff4757;
            color: #fff;
            animation: blink 0.6s infinite alternate;
          }
          @keyframes blink { 0% { opacity: 0.5; } 100% { opacity: 1; } }
        `;
        this.pipWindow.document.head.appendChild(style);

        const container = document.createElement('div');
        container.className = 'pip-container';
        container.innerHTML = `
          <div class="status-box">
            <div class="status-title" id="pip-title">🪶 룬·거탐 저부하 집중 감지</div>
          </div>
          <div style="display:flex; justify-content:space-between; gap:6px;">
            <span class="alert-pill" id="pip-rune-pill">룬: 대기</span>
            <span class="alert-pill" id="pip-popup-pill">거탐: 대기</span>
          </div>
        `;
        this.pipWindow.document.body.appendChild(container);

        const pipWindow = this.pipWindow;
        pipWindow.addEventListener('pagehide', () => {
          if (this.pipWindow !== pipWindow) return;
          this.stopUpdateLoop();
          this.pipWindow = null;
          this.isPipActive = false;
        });

        this.isPipActive = true;
        this.startUpdateLoop();
        return;
      }

      // 2. Fallback: Canvas Video Stream PiP
      const stream = this.pipCanvas.captureStream(15);
      this.pipVideo.srcObject = stream;
      await this.pipVideo.play();
      await this.pipVideo.requestPictureInPicture();

      this.pipVideo.addEventListener('leavepictureinpicture', () => {
        this.isPipActive = false;
        if (this.renderInterval) clearInterval(this.renderInterval);
      }, { once: true });

      this.isPipActive = true;
      this.startCanvasRenderLoop();
    } catch (e) {
      console.error('PiP 실행 실패:', e);
      alert('PiP 브라우저 기능을 사용할 수 없거나 거부되었습니다.');
    }
  }

  closePip() {
    this.stopUpdateLoop();
    if (this.pipWindow) {
      this.pipWindow.close();
      this.pipWindow = null;
    }
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture();
    }
    this.isPipActive = false;
    if (this.renderInterval) clearInterval(this.renderInterval);
  }

  // 감지 상태 pill은 기존 감지기(.detected 클래스)와 정밀 감시(문구)가 함께 갱신한다.
  // '룬 발견' 같은 정밀 감지 문구도 경고로 보고, '감지 오류'처럼 실패를 뜻하는 문구는 제외한다.
  static isAlertStatus(text, element) {
    if (element?.classList?.contains('detected')) return true;
    const value = String(text || '');
    return /감지|발견/.test(value) && !/오류|실패/.test(value);
  }

  readStatus(id) {
    const element = document.getElementById(id);
    const text = element?.textContent || '';
    return { text, alert: PipController.isAlertStatus(text, element) };
  }

  // 거탐을 감지한 뒤 1분 동안만 남은 시간(못 읽었으면 지난 시간)을 제목 자리에 보여 준다.
  // 그 밖에는 경험치 휴식 중임을 같은 자리에 보여 준다.
  readCountdown() {
    const text = globalThis.popupCountdown?.text() || '';
    return text ? '⏱ ' + text : globalThis.experienceRestText || '';
  }

  // 메인 탭이 가려지거나 최소화되면 그 문서의 requestAnimationFrame은 멈춘다.
  // PiP 창은 화면에 보이는 별도 문서이므로 PiP 창의 타이머로 갱신해야 게임 위에서도 최신 상태가 유지된다.
  startUpdateLoop() {
    this.stopUpdateLoop();
    const pipWindow = this.pipWindow;
    if (!pipWindow) return;
    const update = () => {
      if (!this.isPipActive || this.pipWindow !== pipWindow) return;
      const rune = this.readStatus('rune-status-pill');
      const popup = this.readStatus('popup-status-pill');
      const title = pipWindow.document.getElementById('pip-title');
      const countdown = this.readCountdown();
      if (title) {
        title.textContent = countdown || PipController.TITLE;
        title.className = countdown ? 'status-title countdown' : 'status-title';
      }
      const pipRune = pipWindow.document.getElementById('pip-rune-pill');
      const pipPopup = pipWindow.document.getElementById('pip-popup-pill');
      if (pipRune && rune.text) {
        pipRune.textContent = `룬: ${rune.text}`;
        pipRune.className = rune.alert ? 'alert-pill warn' : 'alert-pill';
      }
      if (pipPopup && popup.text) {
        pipPopup.textContent = `거탐: ${popup.text}`;
        pipPopup.className = popup.alert ? 'alert-pill warn' : 'alert-pill';
      }
    };
    update();
    this.updateTimer = { window: pipWindow, id: pipWindow.setInterval(update, 250) };
  }

  stopUpdateLoop() {
    if (!this.updateTimer) return;
    try { this.updateTimer.window.clearInterval(this.updateTimer.id); } catch { /* PiP 창이 이미 닫혔을 수 있다. */ }
    this.updateTimer = null;
  }

  startCanvasRenderLoop() {
    this.renderInterval = setInterval(() => {
      if (!this.isPipActive) return;

      const ctx = this.pipCtx;
      const w = this.pipCanvas.width;
      const h = this.pipCanvas.height;

      const rune = this.readStatus('rune-status-pill');
      const popup = this.readStatus('popup-status-pill');
      const runeText = rune.text || '대기';
      const popupText = popup.text || '대기';

      ctx.fillStyle = '#0a0d14';
      ctx.fillRect(0, 0, w, h);

      const countdown = this.readCountdown();
      ctx.fillStyle = countdown ? '#ffd35b' : '#a4b0be';
      ctx.font = countdown ? 'bold 18px sans-serif' : 'bold 12px sans-serif';
      ctx.fillText(countdown || PipController.TITLE, 16, 28);

      ctx.fillStyle = rune.alert ? '#ff4757' : '#2ed573';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(`룬: ${runeText}`, 16, 64);

      ctx.fillStyle = popup.alert ? '#ff4757' : '#2ed573';
      ctx.fillText(`거탐: ${popupText}`, 16, 94);
    }, 200);
  }
}

PipController.TITLE = '🪶 룬·거탐 저부하 집중 감지';

if (typeof module === 'object' && module.exports) module.exports = { PipController };
if (typeof window === 'object') window.pipController = new PipController();
