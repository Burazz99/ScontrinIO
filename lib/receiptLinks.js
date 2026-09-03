// lib/receiptLinks.js
//
// Link "tokenizzati a tempo" per i PDF degli scontrini (privacy by design,
// vedi README: minimizzazione dei dati e riservatezza della spesa).
//
// Il token è auto-contenuto e firmato (HMAC-SHA256): incorpora il nome del
// file e la scadenza, non richiede un database né uno storage di sessione.
// Formato: base64url(payloadJSON) + "." + base64url(firmaHMAC)
//
// Chi possiede il link può scaricare il PDF SOLO finché non è scaduto e SOLO
// se la firma corrisponde (quindi non può essere alterato per puntare a un
// altro scontrino, né rigenerato con una scadenza diversa senza conoscere
// RECEIPT_LINK_SECRET).

const crypto = require('crypto');
const path = require('path');

const SECRET = process.env.RECEIPT_LINK_SECRET || '';
const TTL_SECONDS_DEFAULT = parseInt(process.env.RECEIPT_LINK_TTL_SECONDS, 10) || 86400; // 24h

function base64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlDecode(str) {
  const normalizzato = str.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalizzato.length % 4 === 0 ? '' : '='.repeat(4 - (normalizzato.length % 4));
  return Buffer.from(normalizzato + padding, 'base64');
}

function firma(payloadBuf) {
  return crypto.createHmac('sha256', SECRET).update(payloadBuf).digest();
}

/**
 * Genera un link firmato con scadenza per un file già presente nella
 * cartella privata dei PDF (vedi RECEIPTS_DIR in server.js).
 *
 * @param {string} filename Nome del file (solo basename, niente path)
 * @param {number} [ttlSeconds] Durata di validità in secondi (default: RECEIPT_LINK_TTL_SECONDS o 24h)
 * @returns {string} token da usare come /receipts/:token
 */
function generaLinkToken(filename, ttlSeconds = TTL_SECONDS_DEFAULT) {
  if (!SECRET) {
    throw new Error('RECEIPT_LINK_SECRET non configurata: impossibile generare link sicuri ai PDF');
  }
  const scadenza = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payloadBuf = Buffer.from(JSON.stringify({ f: filename, exp: scadenza }), 'utf-8');
  return `${base64url(payloadBuf)}.${base64url(firma(payloadBuf))}`;
}

/**
 * Verifica un token ricevuto in /receipts/:token.
 * @returns {{valido: true, filename: string, scadenza: number} | {valido: false, errore: string, scaduto?: boolean}}
 */
function verificaLinkToken(token) {
  if (!SECRET) {
    return { valido: false, errore: 'RECEIPT_LINK_SECRET non configurata sul server' };
  }
  if (typeof token !== 'string' || !token.includes('.')) {
    return { valido: false, errore: 'Token malformato' };
  }
  const [payloadParte, firmaParte] = token.split('.');
  let payloadBuf, firmaFornita;
  try {
    payloadBuf = base64urlDecode(payloadParte);
    firmaFornita = base64urlDecode(firmaParte);
  } catch (e) {
    return { valido: false, errore: 'Token malformato' };
  }

  const firmaAttesa = firma(payloadBuf);
  if (firmaFornita.length !== firmaAttesa.length || !crypto.timingSafeEqual(firmaFornita, firmaAttesa)) {
    return { valido: false, errore: 'Firma del link non valida' };
  }

  let dati;
  try {
    dati = JSON.parse(payloadBuf.toString('utf-8'));
  } catch (e) {
    return { valido: false, errore: 'Payload del token non valido' };
  }
  if (!dati || typeof dati.f !== 'string' || typeof dati.exp !== 'number') {
    return { valido: false, errore: 'Payload del token incompleto' };
  }

  // Il payload è firmato quindi non è manomettibile, ma per difesa in
  // profondità verifichiamo comunque che sia un semplice nome file (niente
  // "../" o path assoluti) prima di usarlo per costruire un percorso su disco.
  const nomeFileSicuro = path.basename(dati.f);
  if (nomeFileSicuro !== dati.f) {
    return { valido: false, errore: 'Nome file nel token non valido' };
  }

  if (Math.floor(Date.now() / 1000) > dati.exp) {
    return { valido: false, errore: 'Link scaduto', scaduto: true };
  }

  return { valido: true, filename: dati.f, scadenza: dati.exp };
}

module.exports = { generaLinkToken, verificaLinkToken, TTL_SECONDS_DEFAULT };
