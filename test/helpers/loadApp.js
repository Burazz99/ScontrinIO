// test/helpers/loadApp.js
//
// Carica server.js (e i moduli di lib/) con una configurazione d'ambiente
// controllata. Serve perché lib/ioClient.js, lib/receiptLinks.js e i rate
// limiter leggono le variabili d'ambiente al momento del require(): per
// provare configurazioni diverse (chiave mancante, modalità reale, limiti
// bassi...) si resetta la cache dei moduli e si ricarica tutto.
//
// Le variabili NON elencate in "env" vengono cancellate, così un eventuale
// .env dello sviluppatore non può influenzare i test (dotenv non sovrascrive
// le variabili già presenti in process.env, quindi basta definirle qui).

const fs = require('fs');
const os = require('os');
const path = require('path');

const VARIABILI_GESTITE = [
  'PORT', 'BASE_URL',
  'IO_API_KEY', 'IO_API_BASE_URL', 'IO_MAX_RETRIES', 'IO_RETRY_BASE_MS',
  'POS_API_KEY', 'RT_API_KEY',
  'RECEIPT_LINK_SECRET', 'RECEIPT_LINK_TTL_SECONDS', 'RECEIPT_RETENTION_SECONDS', 'RECEIPTS_DIR',
  'RATE_LIMIT_GLOBALE_MAX', 'RATE_LIMIT_EMISSIONE_MAX', 'RATE_LIMIT_DOWNLOAD_MAX'
];

const CHIAVI_DI_TEST = {
  POS_API_KEY: 'chiave-pos-di-test',
  RT_API_KEY: 'chiave-rt-di-test',
  RECEIPT_LINK_SECRET: 'segreto-link-di-test',
  RECEIPT_LINK_TTL_SECONDS: '3600',
  RATE_LIMIT_GLOBALE_MAX: '100000',
  RATE_LIMIT_EMISSIONE_MAX: '100000',
  RATE_LIMIT_DOWNLOAD_MAX: '100000',
  IO_RETRY_BASE_MS: '1'
};

/**
 * @param {Object<string, string|undefined>} [envExtra] sovrascrive/aggiunge variabili;
 *        un valore undefined rimuove la variabile (es. { POS_API_KEY: undefined })
 * @returns {{app: Function, receiptsDir: string, ioClient: object, receiptLinks: object, pulisci: Function}}
 */
function caricaApp(envExtra = {}) {
  jest.resetModules();

  VARIABILI_GESTITE.forEach(nome => delete process.env[nome]);

  const receiptsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scontrinio-test-'));
  const env = { ...CHIAVI_DI_TEST, RECEIPTS_DIR: receiptsDir, ...envExtra };
  Object.entries(env).forEach(([nome, valore]) => {
    if (valore !== undefined) process.env[nome] = valore;
  });

  const app = require('../../server');
  const ioClient = require('../../lib/ioClient');
  const receiptLinks = require('../../lib/receiptLinks');

  return {
    app,
    receiptsDir,
    ioClient,
    receiptLinks,
    pulisci: () => fs.rmSync(receiptsDir, { recursive: true, force: true })
  };
}

module.exports = { caricaApp, CHIAVI_DI_TEST };
