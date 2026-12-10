// test/unit/privacy.test.js
const { mascheraCodiceFiscale } = require('../../lib/privacy');

describe('mascheraCodiceFiscale', () => {
  test('lascia visibili solo i primi 3 caratteri e l\'ultimo', () => {
    expect(mascheraCodiceFiscale('RSSMRA80A01H501U')).toBe('RSS************U');
  });

  test('il risultato ha la stessa lunghezza dell\'originale e non contiene la parte centrale', () => {
    const cf = 'VRDLGI90B12F205X';
    const mascherato = mascheraCodiceFiscale(cf);
    expect(mascherato).toHaveLength(cf.length);
    expect(mascherato).not.toContain('LGI90B12F205');
  });

  test('ignora gli spazi ai bordi', () => {
    expect(mascheraCodiceFiscale('  RSSMRA80A01H501U ')).toBe('RSS************U');
  });

  test('valori molto corti vengono oscurati per intero', () => {
    expect(mascheraCodiceFiscale('ABCD')).toBe('****');
    expect(mascheraCodiceFiscale('AB')).toBe('**');
  });

  test.each([undefined, null, '', 12345, {}])('valore non utilizzabile (%p) non lancia errori', (valore) => {
    expect(mascheraCodiceFiscale(valore)).toBe('(non disponibile)');
  });
});
