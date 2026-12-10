// lib/privacy.js
//
// Il Codice Fiscale è un dato personale (GDPR): nei log non deve comparire in
// chiaro. Questo helper lo oscura lasciando visibili solo i primi 3 caratteri
// e l'ultimo, quanto basta a un operatore per distinguere due richieste senza
// poter risalire alla persona.

/**
 * @param {string} codiceFiscale
 * @returns {string} es. "RSSMRA80A01H501U" -> "RSS************U"
 */
function mascheraCodiceFiscale(codiceFiscale) {
  if (typeof codiceFiscale !== 'string' || codiceFiscale.length === 0) {
    return '(non disponibile)';
  }
  const cf = codiceFiscale.trim();
  if (cf.length <= 4) {
    return '*'.repeat(cf.length);
  }
  return `${cf.slice(0, 3)}${'*'.repeat(cf.length - 4)}${cf.slice(-1)}`;
}

module.exports = { mascheraCodiceFiscale };
