// Autenticação em dois fatores (TOTP - RFC 6238, HMAC-SHA1, 6 dígitos, janela de 30s).
// Implementação nativa usando node:crypto, sem dependências externas.
import crypto from 'node:crypto';

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function gerarSegredoTotp(bytes = 20) {
  const buf = crypto.randomBytes(bytes);
  let bits = 0;
  let valor = 0;
  let out = '';
  for (const b of buf) {
    valor = (valor << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALFABETO[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALFABETO[(valor << (5 - bits)) & 31];
  return out;
}

function decodificarBase32(str) {
  const limpo = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let valor = 0;
  const bytes = [];
  for (const ch of limpo) {
    const idx = ALFABETO.indexOf(ch);
    if (idx === -1) continue;
    valor = (valor << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function codigoTotp(segredo, { timestamp = Date.now(), passo = 30, digitos = 6 } = {}) {
  const chave = decodificarBase32(segredo);
  const contador = Math.floor(timestamp / 1000 / passo);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(contador));
  const hmac = crypto.createHmac('sha1', chave).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binario =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binario % (10 ** digitos)).padStart(digitos, '0');
}

export function verificarTotp(segredo, codigo, { janela = 1, timestamp = Date.now(), passo = 30 } = {}) {
  const limpo = String(codigo || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(limpo) || !segredo) return false;
  const esperadoBuf = Buffer.from(limpo);
  for (let delta = -janela; delta <= janela; delta++) {
    const gerado = codigoTotp(segredo, { timestamp: timestamp + delta * passo * 1000, passo });
    if (crypto.timingSafeEqual(esperadoBuf, Buffer.from(gerado))) return true;
  }
  return false;
}

export function uriOtpAuth({ segredo, email, emissor = 'Rito' }) {
  const label = encodeURIComponent(`${emissor}:${email}`);
  const iss = encodeURIComponent(emissor);
  return `otpauth://totp/${label}?secret=${segredo}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}
