// 인증 앱(Google Authenticator, Microsoft Authenticator 등)에 등록할 비밀값을 만든다.
//   npm run totp-setup
// 나온 TOTP_SECRET 값을 .env에 넣고, otpauth 주소나 비밀값을 인증 앱에 등록한다.
import { generateSecret, otpauthUri, totpAt, totpCounter } from "../security.js";

const secret = process.argv[2] || generateSecret();
const now = totpAt(secret, totpCounter());

console.log(`
1) .env에 아래 줄을 넣으세요 (이 값은 비밀번호처럼 다루세요. 디스코드나 깃허브에 올리지 마세요)

   TOTP_SECRET=${secret}

2) 휴대폰 인증 앱에서 '설정 키 입력'(수동 입력)을 고르고 아래 값을 넣으세요
   계정 이름: claude-discord-bot
   키: ${secret}
   종류: 시간 기준

   QR 코드로 등록하려면 아래 주소를 QR 코드 생성기에 넣어도 됩니다 (온라인 생성기에는 넣지 마세요)
   ${otpauthUri(secret)}

3) 등록이 맞는지 확인: 지금 인증 앱에 ${now} 이(가) 보이면 됩니다 (30초마다 바뀜)

4) 봇을 다시 시작한 뒤 디스코드에서 !unlock 123456 처럼 코드를 보내 잠금을 푸세요
`);
