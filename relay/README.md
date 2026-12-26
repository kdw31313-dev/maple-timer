# 텔레그램 중계 배포

Cloudflare Workers에 `worker.mjs`를 배포합니다. CLI에서는 이 폴더의 `wrangler.jsonc`를 사용합니다.

- `TELEGRAM_BOT_TOKEN`에는 BotFather가 발급한 봇 토큰을 설정합니다.
- `TELEGRAM_CHAT_ID`에는 사용자 본인의 1:1 개인 대화 ID(양의 정수)를 설정하고 `TELEGRAM_THREAD_ID`를 비워 둡니다.
- `MAPLE_RELAY_KEY`에는 무작위 32바이트를 Base64URL로 인코딩한 값을 설정합니다.
- `TELEGRAM_TOPIC_ID`는 선택 사항입니다. 개인 대화에서 칸(주제)을 쓸 때 칸 번호를 넣으면 그 칸으로 보냅니다. 값이 없거나 숫자가 아니면 칸 없이 보내고, 텔레그램이 칸을 거절하면 칸 없이 한 번 더 보냅니다. 번호를 저장소에 적지 않습니다.
- `REPORT_BOT_TOKEN`, `REPORT_CHAT_ID`, `REPORT_TOPIC_ID`는 선택 사항입니다. 앞의 두 값이 있으면 거짓말 탐지기·룬 사진을 다른 봇 대화에도 한 장 더 보냅니다. 원래 전송이 끝난 뒤 따로 보내며, 실패해도 원래 알림에는 영향이 없습니다. 끄려면 `REPORT_BOT_TOKEN`을 지웁니다.
- 위 값은 모두 대시보드의 **Variables and Secrets**에서 **Secret**으로 설정합니다.

배포된 중계 주소는 `https://<worker>.<subdomain>.workers.dev/telegram`입니다. 기존 개인 실행 링크의 암호화 설정에 `relayUrl`과 `relayKey`를 넣으면 브라우저가 중계 서버를 사용합니다. 각 브라우저에서 기존 개인 실행 링크를 다시 열어 갱신합니다. 테스트 메시지를 보낸 뒤 룬 알림이 같은 채팅에 도착하는지 확인합니다.

중계 서버는 정해진 페이지에서 보낸 인증 요청만 처리합니다. 사진을 보내기 전에 Telegram의 getChat으로 개인 대화를 확인합니다. 서버가 설정한 수신자에게만 사진과 캡션을 전달합니다.
