// test/unit/validation.test.js
const validation = require('../../lib/validation');

describe('validaCodiceFiscale', () => {
  test('accetta un Codice Fiscale nel formato corretto', () => {
    expect(validation.validaCodiceFiscale('RSSMRA80A01H501U')).toBe(true);
  });

  test('accetta il Codice Fiscale di test ufficiale App IO', () => {
    expect(validation.validaCodiceFiscale('AAAAAA00A00A000A')).toBe(true);
  });

  test('rifiuta stringhe troppo corte', () => {
    expect(validation.validaCodiceFiscale('CIAO123')).toBe(false);
  });

  test('rifiuta un mese non valido', () => {
    // 'U' non è tra le lettere valide per il mese (posizione 9)
    expect(validation.validaCodiceFiscale('RSSMRA80U01H501U')).toBe(false);
  });

  test('rifiuta valori non stringa', () => {
    expect(validation.validaCodiceFiscale(undefined)).toBe(false);
    expect(validation.validaCodiceFiscale(12345)).toBe(false);
  });
});

describe('validaPartitaIva', () => {
  test('accetta 11 cifre', () => {
    expect(validation.validaPartitaIva('12345678901')).toBe(true);
  });

  test('rifiuta lunghezze diverse da 11', () => {
    expect(validation.validaPartitaIva('123')).toBe(false);
    expect(validation.validaPartitaIva('123456789012')).toBe(false);
  });

  test('rifiuta caratteri non numerici', () => {
    expect(validation.validaPartitaIva('1234567890A')).toBe(false);
  });
});

describe('validaItemsCassa', () => {
  test('accetta un carrello valido', () => {
    const items = [{ name: 'Caffè', price: 1.2, qty: 2 }];
    expect(validation.validaItemsCassa(items)).toBeNull();
  });

  test('accetta un articolo senza qty esplicita (default gestito altrove)', () => {
    const items = [{ name: 'Caffè', price: 1.2 }];
    expect(validation.validaItemsCassa(items)).toBeNull();
  });

  test('rifiuta un carrello vuoto', () => {
    expect(validation.validaItemsCassa([])).toMatch(/vuoto/i);
  });

  test('rifiuta un carrello non-array', () => {
    expect(validation.validaItemsCassa(null)).toMatch(/vuoto|non valido/i);
    expect(validation.validaItemsCassa('non un array')).toMatch(/vuoto|non valido/i);
  });

  test('rifiuta troppi articoli', () => {
    const items = Array.from({ length: validation.LIMITI.MAX_ARTICOLI_CARRELLO + 1 }, () => ({
      name: 'Caffè', price: 1, qty: 1
    }));
    expect(validation.validaItemsCassa(items)).toMatch(/troppi articoli/i);
  });

  test('rifiuta nome articolo vuoto', () => {
    const items = [{ name: '', price: 1.2, qty: 1 }];
    expect(validation.validaItemsCassa(items)).toMatch(/nome articolo/i);
  });

  test('rifiuta nome articolo troppo lungo', () => {
    const items = [{ name: 'x'.repeat(validation.LIMITI.MAX_LUNGHEZZA_NOME_ARTICOLO + 1), price: 1, qty: 1 }];
    expect(validation.validaItemsCassa(items)).toMatch(/nome articolo/i);
  });

  test('rifiuta prezzo negativo, zero o oltre il limite', () => {
    expect(validation.validaItemsCassa([{ name: 'Caffè', price: -1, qty: 1 }])).toMatch(/prezzo/i);
    expect(validation.validaItemsCassa([{ name: 'Caffè', price: 0, qty: 1 }])).toMatch(/prezzo/i);
    expect(validation.validaItemsCassa([{ name: 'Caffè', price: validation.LIMITI.MAX_PREZZO_UNITARIO + 1, qty: 1 }])).toMatch(/prezzo/i);
  });

  test('rifiuta quantità negativa, zero, non intera o oltre il limite', () => {
    expect(validation.validaItemsCassa([{ name: 'Caffè', price: 1, qty: -5 }])).toMatch(/quantità/i);
    expect(validation.validaItemsCassa([{ name: 'Caffè', price: 1, qty: 0 }])).toMatch(/quantità/i);
    expect(validation.validaItemsCassa([{ name: 'Caffè', price: 1, qty: 1.5 }])).toMatch(/quantità/i);
    expect(validation.validaItemsCassa([{ name: 'Caffè', price: 1, qty: validation.LIMITI.MAX_QUANTITA_PER_ARTICOLO + 1 }])).toMatch(/quantità/i);
  });
});

describe('validaArticoloRT', () => {
  test('accetta un articolo RT valido', () => {
    const articolo = { Descrizione: 'Caffè', Quantita: 2, PrezzoUnitario: 1.2 };
    expect(validation.validaArticoloRT(articolo)).toBeNull();
  });

  test('rifiuta Descrizione mancante', () => {
    expect(validation.validaArticoloRT({ Quantita: 1, PrezzoUnitario: 1 })).toMatch(/descrizione/i);
  });

  test('rifiuta PrezzoUnitario non valido', () => {
    expect(validation.validaArticoloRT({ Descrizione: 'Caffè', Quantita: 1, PrezzoUnitario: -1 })).toMatch(/prezzounitario/i);
  });

  test('rifiuta Quantita non valida', () => {
    expect(validation.validaArticoloRT({ Descrizione: 'Caffè', Quantita: 0, PrezzoUnitario: 1 })).toMatch(/quantita/i);
  });
});

describe('validaEsercenteRT', () => {
  const esercenteValido = {
    RagioneSociale: 'BAR TEST',
    Indirizzo: 'Via Test 1',
    PartitaIva: '12345678901',
    Telefono: '0612345678'
  };

  test('accetta un esercente valido', () => {
    expect(validation.validaEsercenteRT(esercenteValido)).toBeNull();
  });

  test('rifiuta RagioneSociale mancante', () => {
    expect(validation.validaEsercenteRT({ ...esercenteValido, RagioneSociale: '' })).toMatch(/ragionesociale/i);
  });

  test('rifiuta Partita IVA non valida', () => {
    expect(validation.validaEsercenteRT({ ...esercenteValido, PartitaIva: '123' })).toMatch(/partita iva/i);
  });

  test('rifiuta Telefono mancante', () => {
    expect(validation.validaEsercenteRT({ ...esercenteValido, Telefono: '' })).toMatch(/telefono/i);
  });
});
