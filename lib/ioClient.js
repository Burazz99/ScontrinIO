// lib/ioClient.js
//
// Client per l'invio di messaggi tramite le API ufficiali di App IO (PagoPA).
// Documentazione: https://developer.pagopa.it/app-io/guides/io-guida-tecnica
//
// Endpoint reale: POST {IO_API_BASE_URL}/messages
// Header:         Ocp-Apim-Subscription-Key: <api key del servizio>
// Body:           { fiscal_code, content: { subject, markdown } }
//
// Se in fase di test il servizio App IO non è ancora abilitato all'invio a
// codici fiscali reali, l'unico destinatario disponibile è il codice fiscale
// di test AAAAAA00A00A000A (vedi doc "Test con Codici Fiscali reali").
//
// MODALITÀ:
// - Se IO_API_KEY è impostata in .env  -> invio REALE alla sandbox/produzione IO
// - Se IO_API_KEY NON è impostata      -> modalità SIMULAZIONE (mock interno,
//   utile per sviluppo/demo senza credenziali PagoPA)

const axios = require('axios');
const { mascheraCodiceFiscale } = require('./privacy');

const IO_API_KEY = process.env.IO_API_KEY || '';
const IO_API_BASE_URL = (process.env.IO_API_BASE_URL || 'https://api.io.pagopa.it/api/v1').replace(/\/$/, '');
const MODALITA_REALE = Boolean(IO_API_KEY);

// Vincoli imposti dalle API IO sul contenuto del messaggio
const SUBJECT_MIN = 10;
const SUBJECT_MAX = 120;
const MARKDOWN_MIN = 80;
const MARKDOWN_MAX = 10000;

// --- Retry ---
// POST /messages NON è idempotente: ripetere una richiesta che App IO ha in
// realtà già elaborato manderebbe due volte lo stesso scontrino al cittadino.
// Per questo si riprova SOLO quando è certo (o quasi) che il messaggio non sia
// stato preso in carico:
//   - HTTP 429 (rate limit) e 503 (servizio non disponibile)
//   - errori di connessione prima che la richiesta parta (host non raggiungibile)
// NON si riprova su timeout (ECONNABORTED) né su altri 5xx: lì l'esito è
// ambiguo, e conviene segnalare l'errore all'operatore piuttosto che rischiare
// un doppio invio.
const IO_MAX_RETRIES = Number.isInteger(parseInt(process.env.IO_MAX_RETRIES, 10)) && parseInt(process.env.IO_MAX_RETRIES, 10) >= 0
  ? parseInt(process.env.IO_MAX_RETRIES, 10)
  : 2;
const IO_RETRY_BASE_MS = parseInt(process.env.IO_RETRY_BASE_MS, 10) > 0 ? parseInt(process.env.IO_RETRY_BASE_MS, 10) : 500;
const IO_RETRY_MAX_DELAY_MS = 10000;

const CODICI_ERRORE_RETE_RIPROVABILI = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

function eRiprovabile(error) {
  if (error.response) {
    return error.response.status === 429 || error.response.status === 503;
  }
  return CODICI_ERRORE_RETE_RIPROVABILI.has(error.code);
}

// Backoff esponenziale; se il server indica Retry-After (secondi) lo rispettiamo,
// con un tetto per non bloccare la richiesta della cassa troppo a lungo.
function ritardoRetryMs(error, tentativo) {
  const retryAfter = error.response && error.response.headers && parseInt(error.response.headers['retry-after'], 10);
  const ritardo = Number.isFinite(retryAfter) && retryAfter >= 0
    ? retryAfter * 1000
    : IO_RETRY_BASE_MS * Math.pow(2, tentativo);
  return Math.min(ritardo, IO_RETRY_MAX_DELAY_MS);
}

const attendi = (ms) => new Promise(resolve => setTimeout(resolve, ms));

class IOClientError extends Error {
  constructor(message, { status, dettagli } = {}) {
    super(message);
    this.name = 'IOClientError';
    this.status = status;
    this.dettagli = dettagli;
  }
}

function validaContenuto(subject, markdown) {
  const errori = [];
  if (!subject || subject.length < SUBJECT_MIN || subject.length > SUBJECT_MAX) {
    errori.push(`subject deve essere tra ${SUBJECT_MIN} e ${SUBJECT_MAX} caratteri (attuale: ${subject ? subject.length : 0})`);
  }
  if (!markdown || markdown.length < MARKDOWN_MIN || markdown.length > MARKDOWN_MAX) {
    errori.push(`markdown deve essere tra ${MARKDOWN_MIN} e ${MARKDOWN_MAX} caratteri (attuale: ${markdown ? markdown.length : 0})`);
  }
  if (errori.length > 0) {
    throw new IOClientError(`Contenuto messaggio non valido per le API IO: ${errori.join('; ')}`, { status: 400 });
  }
}

/**
 * Invia un messaggio a un cittadino tramite App IO.
 * In assenza di IO_API_KEY, simula l'invio (utile in sviluppo/demo).
 *
 * @param {string} fiscalCode Codice fiscale del destinatario
 * @param {{subject: string, markdown: string, dueDate?: string}} messaggio
 * @returns {Promise<{id: string, simulato: boolean}>}
 */
async function inviaMessaggio(fiscalCode, { subject, markdown, dueDate } = {}) {
  if (!fiscalCode) {
    throw new IOClientError('Codice fiscale destinatario mancante', { status: 400 });
  }
  validaContenuto(subject, markdown);

  if (!MODALITA_REALE) {
    // --- MODALITÀ SIMULAZIONE ---
    // Nessuna IO_API_KEY configurata: non chiamiamo PagoPA, logghiamo soltanto.
    console.log(`\n🧪 [IO SIMULAZIONE] Nessuna IO_API_KEY configurata: invio simulato.`);
    console.log(`🛎️  Notifica push simulata per CF: ${mascheraCodiceFiscale(fiscalCode)}`);
    console.log(`📱 Oggetto: ${subject}`);
    console.log(`📝 Testo:\n${markdown}\n`);
    return { id: `sim_${Date.now()}`, simulato: true };
  }

  // --- MODALITÀ REALE ---
  const body = {
    fiscal_code: fiscalCode,
    content: { subject, markdown }
  };
  if (dueDate) body.due_date = dueDate;

  for (let tentativo = 0; ; tentativo++) {
    try {
      const risposta = await axios.post(`${IO_API_BASE_URL}/messages`, body, {
        headers: {
          'Content-Type': 'application/json',
          'Ocp-Apim-Subscription-Key': IO_API_KEY
        },
        timeout: 10000
      });
      return { id: risposta.data.id, simulato: false, tentativi: tentativo + 1 };
    } catch (error) {
      if (tentativo < IO_MAX_RETRIES && eRiprovabile(error)) {
        await attendi(ritardoRetryMs(error, tentativo));
        continue;
      }

      if (error.response) {
        // L'API IO ha risposto con un errore (es. 403 utente non iscritto/non consenziente,
        // 400 payload non valido, 429 rate limit)
        throw new IOClientError(
          `Errore dalle API App IO (HTTP ${error.response.status})`,
          { status: error.response.status, dettagli: error.response.data }
        );
      }
      if (error.code === 'ECONNABORTED') {
        throw new IOClientError('Timeout durante la chiamata alle API App IO', { status: 504 });
      }
      throw new IOClientError(`Impossibile contattare le API App IO: ${error.message}`, { status: 502 });
    }
  }
}

/**
 * Recupera lo stato/contenuto di un messaggio già inviato (solo modalità reale).
 * Utile per verificare che l'invio sia andato a buon fine.
 *
 * @param {string} fiscalCode
 * @param {string} messageId
 */
async function statoMessaggio(fiscalCode, messageId) {
  if (!MODALITA_REALE) {
    throw new IOClientError('statoMessaggio disponibile solo in modalità reale (IO_API_KEY configurata)', { status: 400 });
  }
  try {
    const risposta = await axios.get(`${IO_API_BASE_URL}/messages/${fiscalCode}/${messageId}`, {
      headers: { 'Ocp-Apim-Subscription-Key': IO_API_KEY },
      timeout: 10000
    });
    return risposta.data;
  } catch (error) {
    if (error.response) {
      throw new IOClientError(`Errore dalle API App IO (HTTP ${error.response.status})`, { status: error.response.status, dettagli: error.response.data });
    }
    throw new IOClientError(`Impossibile contattare le API App IO: ${error.message}`, { status: 502 });
  }
}

module.exports = {
  inviaMessaggio,
  statoMessaggio,
  IOClientError,
  MODALITA_REALE,
  IO_API_BASE_URL
};
