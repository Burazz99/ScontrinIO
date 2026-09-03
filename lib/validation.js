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
  MAX_LUNGHEZZA_TESTO_ESERCENTE: 200,
  MAX_LUNGHEZZA_METODO_PAGAMENTO: 30,
  MAX_CAMPI_PERSONALIZZATI: 20,
  MAX_LUNGHEZZA_ETICHETTA_CAMPO: 40,
  MAX_LUNGHEZZA_VALORE_CAMPO: 200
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

function validaAliquotaIva(valore) {
  const n = typeof valore === 'number' ? valore : parseFloat(valore);
  return Number.isFinite(n) && n >= 0 && n <= 100;
}

/**
 * Valida il carrello ricevuto da POST /api/cassa/emetti:
 * [{name, price, qty, aliquotaIva?}]. aliquotaIva è opzionale per ogni
 * articolo (percentuale, 0-100): se assente si usa il default di config.js.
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
    if (item.aliquotaIva !== undefined && !validaAliquotaIva(item.aliquotaIva)) {
      return `Aliquota IVA non valida per "${item.name}" (deve essere una percentuale tra 0 e 100)`;
    }
  }
  return null;
}

/**
 * Valida il metodo di pagamento (testo libero ma limitato in lunghezza:
 * niente enum fisso, così si può usare "CONTANTE", "CARTA", "SATISPAY",
 * "BUONI PASTO" o qualsiasi altra dicitura scelta dall'esercente).
 */
function validaMetodoPagamento(valore) {
  return validaTestoBreve(valore, LIMITI.MAX_LUNGHEZZA_METODO_PAGAMENTO);
}

/**
 * Valida l'elenco di campi personalizzati liberi (etichetta/valore) da
 * stampare sullo scontrino, es. numero tavolo, note, riferimento ordine.
 * @returns {string|null} messaggio d'errore, oppure null se tutto ok
 */
function validaCampiPersonalizzati(campi) {
  if (campi === undefined) return null; // campo opzionale
  if (!Array.isArray(campi)) {
    return 'campiPersonalizzati deve essere un array di { etichetta, valore }';
  }
  if (campi.length > LIMITI.MAX_CAMPI_PERSONALIZZATI) {
    return `Troppi campi personalizzati (massimo ${LIMITI.MAX_CAMPI_PERSONALIZZATI})`;
  }
  for (const campo of campi) {
    if (!campo || !validaTestoBreve(campo.etichetta, LIMITI.MAX_LUNGHEZZA_ETICHETTA_CAMPO)) {
      return `Etichetta non valida in campiPersonalizzati (stringa non vuota, max ${LIMITI.MAX_LUNGHEZZA_ETICHETTA_CAMPO} caratteri)`;
    }
    if (!validaTestoBreve(campo.valore, LIMITI.MAX_LUNGHEZZA_VALORE_CAMPO)) {
      return `Valore non valido in campiPersonalizzati per "${campo.etichetta}" (stringa non vuota, max ${LIMITI.MAX_LUNGHEZZA_VALORE_CAMPO} caratteri)`;
    }
  }
  return null;
}

/**
 * Valida un singolo <Articolo> proveniente dal webhook RT.
 * AliquotaIva è opzionale (percentuale, 0-100).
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
  if (articolo.AliquotaIva !== undefined && !validaAliquotaIva(articolo.AliquotaIva)) {
    return `AliquotaIva non valida per "${articolo.Descrizione}" (deve essere una percentuale tra 0 e 100)`;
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
  validaAliquotaIva,
  validaItemsCassa,
  validaArticoloRT,
  validaEsercenteRT,
  validaMetodoPagamento,
  validaCampiPersonalizzati
};
