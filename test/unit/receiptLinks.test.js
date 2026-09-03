// test/unit/receiptLinks.test.js
//
// lib/receiptLinks.js legge RECEIPT_LINK_SECRET/RECEIPT_LINK_TTL_SECONDS al
// momento del require(), quindi ogni gruppo di test che ha bisogno di una
// configurazione diversa (secret assente, TTL diverso...) resetta la cache
// dei moduli e ri-richiede il modulo con le variabili d'ambiente che gli
// servono.

const path = require('path');

function caricaModuloConEnv(env) {
  jest.resetModules();
  const precedente = { ...process.env };
  Object.keys(process.env).forEach(k => {
    if (k.startsWith('RECEIPT_LINK_')) delete process.env[k];
  });
  Object.assign(process.env, env);
  const modulo = require('../../lib/receiptLinks');
  process.env = precedente; // ripristina, il modulo ha già letto i valori che servivano
  return modulo;
}

describe('generaLinkToken / verificaLinkToken — configurazione valida', () => {
  let receiptLinks;

  beforeEach(() => {
    receiptLinks = caricaModuloConEnv({ RECEIPT_LINK_SECRET: 'segreto-di-test', RECEIPT_LINK_TTL_SECONDS: '3600' });
  });

  test('un token appena generato è valido e riporta il filename corretto', () => {
    const token = receiptLinks.generaLinkToken('scontrino_123.pdf');
    const risultato = receiptLinks.verificaLinkToken(token);
    expect(risultato.valido).toBe(true);
    expect(risultato.filename).toBe('scontrino_123.pdf');
  });

  test('il token è nel formato payload.firma', () => {
    const token = receiptLinks.generaLinkToken('scontrino_123.pdf');
    expect(token.split('.')).toHaveLength(2);
  });

  test('un token scaduto viene rifiutato con scaduto:true', () => {
    const token = receiptLinks.generaLinkToken('scontrino_123.pdf', -1); // già scaduto
    const risultato = receiptLinks.verificaLinkToken(token);
    expect(risultato.valido).toBe(false);
    expect(risultato.scaduto).toBe(true);
  });

  test('un token con la firma manomessa viene rifiutato', () => {
    const token = receiptLinks.generaLinkToken('scontrino_123.pdf');
    const [payload] = token.split('.');
    const manomesso = `${payload}.firmaFalsaInventata`;
    const risultato = receiptLinks.verificaLinkToken(manomesso);
    expect(risultato.valido).toBe(false);
    expect(risultato.errore).toMatch(/firma/i);
  });

  test('un token con payload alterato (ma firma originale) viene rifiutato', () => {
    const tokenA = receiptLinks.generaLinkToken('scontrino_A.pdf');
    const tokenB = receiptLinks.generaLinkToken('scontrino_B.pdf');
    const [, firmaB] = tokenB.split('.');
    const [payloadA] = tokenA.split('.');
    const frankenstein = `${payloadA}.${firmaB}`; // payload di A con firma di B
    const risultato = receiptLinks.verificaLinkToken(frankenstein);
    expect(risultato.valido).toBe(false);
  });

  test('un token malformato (senza punto) viene rifiutato', () => {
    const risultato = receiptLinks.verificaLinkToken('non-e-un-token-valido');
    expect(risultato.valido).toBe(false);
  });

  test('un token con un filename che tenta path traversal viene rifiutato', () => {
    // Anche se firmato correttamente, il filename non è un semplice basename
    const token = receiptLinks.generaLinkToken('../../etc/passwd');
    const risultato = receiptLinks.verificaLinkToken(token);
    expect(risultato.valido).toBe(false);
  });

  test('due filename diversi producono token diversi', () => {
    const token1 = receiptLinks.generaLinkToken('scontrino_1.pdf');
    const token2 = receiptLinks.generaLinkToken('scontrino_2.pdf');
    expect(token1).not.toBe(token2);
  });
});

describe('generaLinkToken / verificaLinkToken — senza RECEIPT_LINK_SECRET configurata', () => {
  let receiptLinks;

  beforeEach(() => {
    receiptLinks = caricaModuloConEnv({ RECEIPT_LINK_SECRET: '' });
  });

  test('generaLinkToken lancia un errore chiaro', () => {
    expect(() => receiptLinks.generaLinkToken('scontrino_123.pdf')).toThrow(/RECEIPT_LINK_SECRET/);
  });

  test('verificaLinkToken segnala la configurazione mancante', () => {
    const risultato = receiptLinks.verificaLinkToken('qualsiasi.token');
    expect(risultato.valido).toBe(false);
    expect(risultato.errore).toMatch(/RECEIPT_LINK_SECRET/);
  });
});

describe('generaLinkToken — TTL di default quando non specificato', () => {
  test('usa RECEIPT_LINK_TTL_SECONDS se non viene passato un ttl esplicito', () => {
    const receiptLinks = caricaModuloConEnv({ RECEIPT_LINK_SECRET: 'segreto', RECEIPT_LINK_TTL_SECONDS: '100' });
    const prima = Math.floor(Date.now() / 1000);
    const token = receiptLinks.generaLinkToken('f.pdf');
    const risultato = receiptLinks.verificaLinkToken(token);
    // La scadenza deve cadere circa 100s dopo "prima" (tolleranza per il tempo di esecuzione del test)
    expect(risultato.scadenza).toBeGreaterThanOrEqual(prima + 99);
    expect(risultato.scadenza).toBeLessThanOrEqual(prima + 101);
  });
});
