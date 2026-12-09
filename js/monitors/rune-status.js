// 룬 상태 표시는 기존 감지(imageAnalyzer)와 정밀 모델(main.js tick)이 함께 갱신한다.
// 두 경로가 같은 요소를 번갈아 덮어쓰면 감지 문구가 0.5초 안에 사라지고 클래스와 문구가 어긋나므로,
// 경로별 마지막 상태를 따로 보관하고 이 함수 하나로 표시 문구와 감지 여부를 정한다.
// 우선순위: 감지(정밀 발견 또는 기존 감지) > 안내(오류·공유 대기 등) > 평상시 감시 문구.
export function composeRuneStatus({ enabled = true, mode = 'combined', precision = null, legacy = null, notice = '' } = {}) {
  if (!enabled) return { text: '감시 꺼짐', detected: false, live: false };
  const usePrecision = mode !== 'legacy';
  const useLegacy = mode !== 'precision';
  if (usePrecision && precision?.active) return { text: precision.text || '룬 발견', detected: true, live: true };
  if (useLegacy && legacy?.detected) return { text: legacy.text, detected: true, live: true };
  if (notice) return { text: notice, detected: false, live: false };
  const idle = (usePrecision && precision?.text) || (useLegacy && legacy?.text) || '';
  return { text: idle || '화면 공유 대기', detected: false, live: Boolean(idle) };
}
