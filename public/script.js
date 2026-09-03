let cart = [
  { name: 'Tachipirina 1000mg', price: 7.50, qty: 1, aliquotaIva: 10 },
  { name: 'Acqua Minerale 1.5L', price: 0.60, qty: 2, aliquotaIva: 22 }
];

// Campi personalizzati liberi (etichetta/valore), es. tavolo, note, riferimento ordine.
// Ogni elemento: { etichetta: string, valore: string }
let customFields = [];

const ALIQUOTE_IVA_DISPONIBILI = [4, 5, 10, 22];

function renderCart() {
  const container = document.getElementById('cart-items');
  if (!container) return;

  container.innerHTML = '';

  if (cart.length === 0) {
    container.innerHTML = `<div style="text-align:center; color:#94A3B8; padding:40px 0;"><i class="ri-shopping-cart-2-line" style="font-size:40px;"></i><p style="margin-top:8px;">Nessun articolo nel carrello</p></div>`;
    updateTotals();
    return;
  }

  cart.forEach((item, index) => {
    const itemTotal = item.price * item.qty;

    const optionsHtml = ALIQUOTE_IVA_DISPONIBILI.map(aliquota =>
      `<option value="${aliquota}" ${item.aliquotaIva === aliquota ? 'selected' : ''}>${aliquota}%</option>`
    ).join('');

    const div = document.createElement('div');
    div.className = 'cart-item';
    div.innerHTML = `
      <div class="cart-item-info">
        <h5>${item.name}</h5>
        <p>€ ${item.price.toFixed(2)} cad.</p>
      </div>
      <div class="cart-item-controls">
        <select class="vat-select" title="Aliquota IVA" onchange="updateVat(${index}, this.value)">${optionsHtml}</select>
        <button class="qty-btn" type="button" onclick="updateQty(${index}, -1)">-</button>
        <span style="font-size:13px; font-weight:600;">${item.qty}</span>
        <button class="qty-btn" type="button" onclick="updateQty(${index}, 1)">+</button>
        <span class="cart-item-price">€ ${itemTotal.toFixed(2)}</span>
      </div>
    `;
    container.appendChild(div);
  });

  updateTotals();
}

function addToCart(name, price, aliquotaIva) {
  const existing = cart.find(i => i.name === name);
  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({ name, price, qty: 1, aliquotaIva: aliquotaIva || 22 });
  }
  renderCart();
}

function updateQty(index, change) {
  if (!cart[index]) return;
  cart[index].qty += change;
  if (cart[index].qty <= 0) {
    cart.splice(index, 1);
  }
  renderCart();
}

function updateVat(index, value) {
  if (!cart[index]) return;
  cart[index].aliquotaIva = parseFloat(value);
  renderCart();
}

function clearCart() {
  cart = [];
  renderCart();
}

// Calcola i totali scomponendo ogni riga secondo la propria aliquota IVA
// (non più una percentuale unica fissa), e mostra nell'etichetta le aliquote
// effettivamente in uso nel carrello.
function updateTotals() {
  let totale = 0;
  let imposta = 0;
  const aliquoteUsate = new Set();

  cart.forEach(item => {
    const rigaTotale = item.price * item.qty;
    const aliquota = item.aliquotaIva || 22;
    const rigaImponibile = rigaTotale / (1 + aliquota / 100);
    totale += rigaTotale;
    imposta += (rigaTotale - rigaImponibile);
    aliquoteUsate.add(aliquota);
  });

  const aliquoteOrdinate = Array.from(aliquoteUsate).sort((a, b) => a - b);
  const etichettaIva = aliquoteOrdinate.length > 0
    ? `IVA stimata (${aliquoteOrdinate.map(a => a + '%').join(' / ')})`
    : 'IVA stimata';

  document.getElementById('vat-label').innerText = etichettaIva;
  document.getElementById('subtotal').innerText = `€ ${totale.toFixed(2)}`;
  document.getElementById('vat-total').innerText = `€ ${imposta.toFixed(2)}`;
  document.getElementById('grand-total').innerText = `€ ${totale.toFixed(2)}`;
}

function simulateScan() {
  const demoCFs = ['RSSMRA85M01H501Z', 'VRDLGI90B12F205X', 'BNCMNN75C45L219Y'];
  const randomCF = demoCFs[Math.floor(Math.random() * demoCFs.length)];
  document.getElementById('fiscal-code').value = randomCF;
}

// --- METODO DI PAGAMENTO ---
// Mostra/nasconde il campo libero quando si seleziona "Altro..."
function onPaymentMethodChange() {
  const select = document.getElementById('payment-method');
  const customInput = document.getElementById('payment-method-custom');
  customInput.style.display = select.value === 'ALTRO' ? 'block' : 'none';
}

function getMetodoPagamento() {
  const select = document.getElementById('payment-method');
  if (select.value === 'ALTRO') {
    const custom = document.getElementById('payment-method-custom').value.trim();
    return custom || 'ALTRO';
  }
  return select.value;
}

// --- CAMPI PERSONALIZZATI (etichetta/valore liberi) ---
function addCustomField() {
  customFields.push({ etichetta: '', valore: '' });
  renderCustomFields();
}

function removeCustomField(index) {
  customFields.splice(index, 1);
  renderCustomFields();
}

function updateCustomField(index, campo, value) {
  if (!customFields[index]) return;
  customFields[index][campo] = value;
}

function renderCustomFields() {
  const container = document.getElementById('custom-fields-list');
  if (!container) return;

  container.innerHTML = '';
  customFields.forEach((campo, index) => {
    const row = document.createElement('div');
    row.className = 'custom-field-row';
    row.innerHTML = `
      <input type="text" placeholder="Etichetta (es. Tavolo)" maxlength="40" value="${campo.etichetta}"
        oninput="updateCustomField(${index}, 'etichetta', this.value)">
      <input type="text" placeholder="Valore (es. 12)" maxlength="200" value="${campo.valore}"
        oninput="updateCustomField(${index}, 'valore', this.value)">
      <button class="remove-field-btn" type="button" onclick="removeCustomField(${index})" title="Rimuovi campo">
        <i class="ri-close-line"></i>
      </button>
    `;
    container.appendChild(row);
  });
}

async function sendReceiptToAppIO() {
  const cfInput = document.getElementById('fiscal-code');
  const cf = cfInput ? cfInput.value.trim() : '';

  if (cart.length === 0) {
    alert('Aggiungi almeno un prodotto al carrello!');
    return;
  }
  if (!cf || cf.length < 11) {
    alert('Inserisci un Codice Fiscale o Tessera Sanitaria valida.');
    return;
  }

  // Solo i campi personalizzati compilati su entrambi i lati vengono inviati
  // (una riga vuota lasciata a metà non deve bloccare l'emissione).
  const campiPersonalizzatiValidi = customFields
    .map(c => ({ etichetta: c.etichetta.trim(), valore: c.valore.trim() }))
    .filter(c => c.etichetta && c.valore);

  const operatore = document.getElementById('operator-name').value.trim();

  const payload = {
    codiceFiscale: cf,
    items: cart.map(item => ({ name: item.name, price: item.price, qty: item.qty, aliquotaIva: item.aliquotaIva })),
    metodoPagamento: getMetodoPagamento()
  };
  if (operatore) payload.operatore = operatore;
  if (campiPersonalizzatiValidi.length > 0) payload.campiPersonalizzati = campiPersonalizzatiValidi;

  try {
    const response = await fetch('/api/cassa/emetti', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': window.__POS_API_KEY__ || ''
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || `Errore server: ${response.status}`);
    }

    console.log('Scontrino inviato:', data);

    const toast = document.getElementById('toast');
    if (toast) {
      toast.classList.add('show');
      setTimeout(() => {
        toast.classList.remove('show');
        clearCart();
        cfInput.value = '';
        customFields = [];
        renderCustomFields();
        document.getElementById('operator-name').value = '';
      }, 3500);
    }
  } catch (error) {
    console.error('Errore durante l\'invio dello scontrino:', error);
    alert(`Errore durante l'invio dello scontrino su App IO: ${error.message}`);
  }
}

// Inizializzazione al caricamento del DOM
document.addEventListener('DOMContentLoaded', () => {
  renderCart();
  renderCustomFields();
});
