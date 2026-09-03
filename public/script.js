let cart = [
  { name: 'Tachipirina 1000mg', price: 7.50, qty: 1 },
  { name: 'Acqua Minerale 1.5L', price: 0.60, qty: 2 }
];

function renderCart() {
  const container = document.getElementById('cart-items');
  if (!container) return;

  container.innerHTML = '';

  if (cart.length === 0) {
    container.innerHTML = `<div style="text-align:center; color:#94A3B8; padding:40px 0;"><i class="ri-shopping-cart-2-line" style="font-size:40px;"></i><p style="margin-top:8px;">Nessun articolo nel carrello</p></div>`;
    updateTotals(0);
    return;
  }

  let total = 0;
  cart.forEach((item, index) => {
    const itemTotal = item.price * item.qty;
    total += itemTotal;

    const div = document.createElement('div');
    div.className = 'cart-item';
    div.innerHTML = `
      <div class="cart-item-info">
        <h5>${item.name}</h5>
        <p>€ ${item.price.toFixed(2)} cad.</p>
      </div>
      <div class="cart-item-controls">
        <button class="qty-btn" type="button" onclick="updateQty(${index}, -1)">-</button>
        <span style="font-size:13px; font-weight:600;">${item.qty}</span>
        <button class="qty-btn" type="button" onclick="updateQty(${index}, 1)">+</button>
        <span class="cart-item-price">€ ${itemTotal.toFixed(2)}</span>
      </div>
    `;
    container.appendChild(div);
  });

  updateTotals(total);
}

function addToCart(name, price) {
  const existing = cart.find(i => i.name === name);
  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({ name, price, qty: 1 });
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

function clearCart() {
  cart = [];
  renderCart();
}

function updateTotals(total) {
  const vat = total * 0.15;
  document.getElementById('subtotal').innerText = `€ ${total.toFixed(2)}`;
  document.getElementById('vat-total').innerText = `€ ${vat.toFixed(2)}`;
  document.getElementById('grand-total').innerText = `€ ${total.toFixed(2)}`;
}

function simulateScan() {
  const demoCFs = ['RSSMRA85M01H501Z', 'VRDLGI90B12F205X', 'BNCMNN75C45L219Y'];
  const randomCF = demoCFs[Math.floor(Math.random() * demoCFs.length)];
  document.getElementById('fiscal-code').value = randomCF;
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

  try {
    const response = await fetch('/api/cassa/emetti', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': window.__POS_API_KEY__ || ''
      },
      body: JSON.stringify({ codiceFiscale: cf, items: cart })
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
});