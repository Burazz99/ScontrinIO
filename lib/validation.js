// lib/validation.js
//
// Validazione "minima ma reale" degli input che arrivano dall'esterno:
// - dalla UI cassa (/api/cassa/emetti)
// - dal Registratore Telematico (/api/rt/notifica-chiusura)
//
// Obiettivo: bloccare dati palesemente malformati o abnormi (stringhe
// enormi, quantità/prezzi assurdi, Codice Fiscale/Partita IVA nel formato
// sbagliato) PRIMA che arrivino a pdfkit o alle API App IO. Non è una
// validazione fiscale completa (es. non verifica il carattere di controllo
// del Codice Fiscale): è la difesa "minima" indicata in HANDOFF.md.

const LIMITI = {
  MAX_ARTICOLI_CARRELLO: 50,
  MAX_QUANTITA_PER_ARTICOLO: 50,
  MAX_PREZZO_UNITARIO: 5000, // €, oltre è quasi certamente un errore di input
  MAX_LUNGHEZZA_NOME_ARTICOLO: 100,
  MAX_LUNGHEZZA_TESTO_ESERCENTE: 200
};

// Formato Codice Fiscale persone fisiche, comprese le lettere di omocodia
// (sostituiscono le cifre in caso di collisione). Non verifica il carattere
// di controllo finale: è un controllo di FORMATO, non di validità fiscale.
const REGEX_CODICE_FISCALE = /^[A-Za-z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Za-z][0-9LMNPQRSTUV]{3}[A-Za-z]$/;

// Partita IVA italiana: 11 cifre (anche qui, formato non checksum).
const REGEX_PARTITA_IVA = /^[0-9]{11}$/;

function validaCodiceFiscale(cf) {
  return typeof cf === 'string' && REGEX_CODICE_FISCALE.test(cf.trim());
}

function validaPartitaIva(piva) {
  return typeof piva === 'string' && REGEX_PARTITA_IVA.test(piva.trim());
}

function validaTestoBreve(valore, maxLen) {
  return typeof valore === 'string' && valore.trim().length > 0 && valore.trim().length <= maxLen;
}

function validaNumeroPositivo(valore, max) {
  const n = typeof valore === 'number' ? valore : parseFloat(valore);
  return Number.isFinite(n) && n > 0 && n <= max;
}

function validaInteroPositivo(valore, max) {
  const n = typeof valore === 'number' ? valore : parseInt(valore, 10);
  return Number.isInteger(n) && n > 0 && n <= max;
}

/**
 * Valida il carrello ricevuto da POST /api/cassa/emetti: [{name, price, qty}].
 * @returns {string|null} messaggio d'errore, oppure null se tutto ok
 */
function validaItemsCassa(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return 'Carrello vuoto o non valido';
  }
  if (items.length > LIMITI.MAX_ARTICOLI_CARRELLO) {
    return `Troppi articoli nel carrello (massimo ${LIMITI.MAX_ARTICOLI_CARRELLO})`;
  }
  for (const item of items) {
    if (!item || !validaTestoBreve(item.name, LIMITI.MAX_LUNGHEZZA_NOME_ARTICOLO)) {
      return `Nome articolo non valido (deve essere una stringa non vuota, max ${LIMITI.MAX_LUNGHEZZA_NOME_ARTICOLO} caratteri)`;
    }
    if (!validaNumeroPositivo(item.price, LIMITI.MAX_PREZZO_UNITARIO)) {
      return `Prezzo non valido per "${item.name}" (deve essere un numero positivo, massimo € ${LIMITI.MAX_PREZZO_UNITARIO})`;
    }
    if (item.qty !== undefined && !validaInteroPositivo(item.qty, LIMITI.MAX_QUANTITA_PER_ARTICOLO)) {
      return `Quantità non valida per "${item.name}" (deve essere un intero tra 1 e ${LIMITI.MAX_QUANTITA_PER_ARTICOLO})`;
    }
  }
  return null;
}

/**
 * Valida un singolo <Articolo> proveniente dal webhook RT.
 * @returns {string|null} messaggio d'errore, oppure null se tutto ok
 */
function validaArticoloRT(articolo) {
  if (!articolo || !validaTestoBreve(articolo.Descrizione, LIMITI.MAX_LUNGHEZZA_NOME_ARTICOLO)) {
    return `Descrizione articolo non valida (deve essere una stringa non vuota, max ${LIMITI.MAX_LUNGHEZZA_NOME_ARTICOLO} caratteri)`;
  }
  if (!validaNumeroPositivo(articolo.PrezzoUnitario, LIMITI.MAX_PREZZO_UNITARIO)) {
    return `PrezzoUnitario non valido per "${articolo.Descrizione}" (deve essere un numero positivo, massimo € ${LIMITI.MAX_PREZZO_UNITARIO})`;
  }
  if (!validaInteroPositivo(articolo.Quantita, LIMITI.MAX_QUANTITA_PER_ARTICOLO)) {
    return `Quantita non valida per "${articolo.Descrizione}" (deve essere un intero tra 1 e ${LIMITI.MAX_QUANTITA_PER_ARTICOLO})`;
  }
  return null;
}

/**
 * Valida i dati anagrafici dell'esercente ricevuti dal webhook RT.
 * @returns {string|null} messaggio d'errore, oppure null se tutto ok
 */
function validaEsercenteRT(esercenteXml) {
  if (!validaTestoBreve(esercenteXml.RagioneSociale, LIMITI.MAX_LUNGHEZZA_TESTO_ESERCENTE)) {
    return 'RagioneSociale esercente mancante o troppo lunga';
  }
  if (!validaTestoBreve(esercenteXml.Indirizzo, LIMITI.MAX_LUNGHEZZA_TESTO_ESERCENTE)) {
    return 'Indirizzo esercente mancante o troppo lungo';
  }
  if (!validaPartitaIva(esercenteXml.PartitaIva)) {
    return 'Partita IVA esercente non valida (attese 11 cifre)';
  }
  if (!validaTestoBreve(esercenteXml.Telefono, 30)) {
    return 'Telefono esercente mancante o troppo lungo';
  }
  return null;
}

module.exports = {
  LIMITI,
  validaCodiceFiscale,
  validaPartitaIva,
  validaTestoBreve,
  validaNumeroPositivo,
  validaInteroPositivo,
  validaItemsCassa,
  validaArticoloRT,
  validaEsercenteRT
};
