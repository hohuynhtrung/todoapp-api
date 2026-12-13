import { currentTotp } from "../src/utils/totp.js";

declare const process: { argv: string[] };

// Dùng: npx tsx scripts/totp.ts <mã-bí-mật>
console.log(currentTotp(process.argv[2] ?? ""));
