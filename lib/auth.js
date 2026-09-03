// lib/auth.js
//
// Autenticazione minima basata su API key per le API esposte dal server.
// Ogni endpoint sensibile richiede l'header "X-API-Key" con un valore che
// corrisponde a una variabile d'ambiente specifica (chiavi diverse per
// contesti diversi: POS/cassa, webhook RT, diagnostica interna).
//
// Non è OAuth/JWT: per un PoC single-tenant una API key statica è la difesa
// "minima" richiesta in HANDOFF.md — sufficiente a impedire che chiunque
// scopra l'URL possa emettere scontrini o iniettare webhook falsi, ma va
// sostituita con qualcosa di più robusto (token per punto vendita, OAuth2,
// mTLS per l'RT, ecc.) quando si passa a multi-tenant/produzione.

const crypto = require('crypto');

// Confronto a tempo costante, per non far trapelare via timing quanti
// caratteri della chiave fornita sono corretti.
function safeCompare(fornita, attesa) {
  if (typeof fornita !== 'string' || typeof attesa !== 'string') return false;
  const bufFornita = Buffer.from(fornita);
  const bufAttesa = Buffer.from(attesa);
  if (bufFornita.length !== bufAttesa.length) {
    // Esegue comunque un confronto di lunghezza fissa per non rivelare
    // tramite il tempo di risposta che la lunghezza non corrisponde.
    crypto.timingSafeEqual(bufAttesa, bufAttesa);
    return false;
  }
  return crypto.timingSafeEqual(bufFornita, bufAttesa);
}

/**
 * Crea un middleware Express che richiede l'header X-API-Key, confrontandolo
 * con il valore della variabile d'ambiente indicata.
 *
 * Se la variabile d'ambiente non è configurata, l'endpoint viene bloccato
 * (fail-closed) invece di restare aperto per errore di configurazione.
 *
 * @param {string} envVarName Nome della variabile d'ambiente con la chiave attesa
 */
function richiedeApiKey(envVarName) {
  return (req, res, next) => {
    const attesa = process.env[envVarName];
    if (!attesa) {
      console.error(`⚠️  ${envVarName} non configurata in .env: endpoint bloccato per sicurezza (fail-closed)`);
      return res.status(500).json({ success: false, error: `Configurazione server incompleta: ${envVarName} non impostata` });
    }
    const fornita = req.header('X-API-Key');
    if (!fornita || !safeCompare(fornita, attesa)) {
      return res.status(401).json({ success: false, error: 'API key mancante o non valida (header richiesto: X-API-Key)' });
    }
    next();
  };
}

module.exports = { richiedeApiKey, safeCompare };
