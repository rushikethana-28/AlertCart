/* ============================================================
   AlertCart – Frontend App Logic
   ============================================================ */

const API = '/api/products';

// ── DOM refs ──────────────────────────────────────────────
const form         = document.getElementById('addProductForm');
const productList  = document.getElementById('productList');
const formAlert    = document.getElementById('form-alert');
const addBtn       = document.getElementById('addBtn');
const addBtnText   = document.getElementById('addBtnText');
const addBtnLoader = document.getElementById('addBtnLoader');
const toast        = document.getElementById('toast');

// ── Helpers ───────────────────────────────────────────────
const showToast = (msg, type = 'success') => {
  toast.textContent = msg;
  toast.className = `toast ${type}`;
  toast.classList.remove('hidden');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.add('hidden'), 3500);
};

const showAlert = (msg, type) => {
  formAlert.className = `alert alert-${type}`;
  formAlert.textContent = msg;
  formAlert.classList.remove('hidden');
  setTimeout(() => formAlert.classList.add('hidden'), 5000);
};

const setLoading = (loading) => {
  addBtn.disabled = loading;
  addBtnText.classList.toggle('hidden', loading);
  addBtnLoader.classList.toggle('hidden', !loading);
};

const formatDate = (dateStr) => {
  if (!dateStr) return 'Never';
  return new Date(dateStr).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
};

let productsById = {};

// ── Load & Render Products ────────────────────────────────
const loadProducts = async () => {
  try {
    const res = await fetch(API);
    const data = await res.json();
    const products = data.data || [];
    productsById = Object.fromEntries(products.map(p => [p._id, p]));
    renderProducts(products);
  } catch (err) {
    productList.innerHTML = `<p class="alert alert-error">Failed to load products. Is the server running?</p>`;
  }
};

const renderProducts = (products) => {
  // Update stats
  document.getElementById('stat-total').textContent = products.length;
  document.getElementById('stat-alerted').textContent = products.filter(p => p.notified).length;
  document.getElementById('stat-amazon').textContent = products.filter(p => p.platform === 'amazon').length;
  document.getElementById('stat-flipkart').textContent = products.filter(p => p.platform === 'flipkart').length;

  if (!products.length) {
    productList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">📭</div>
        <p>No products tracked yet. Add your first product above!</p>
      </div>`;
    return;
  }

  productList.innerHTML = products.map(p => {
    const hasDrop = p.currentPrice !== null && p.currentPrice <= p.targetPrice;
    const priceClass = p.currentPrice === null ? 'price-na'
      : hasDrop ? 'price-current-drop' : 'price-current-ok';
    const priceDisplay = p.currentPrice !== null ? `₹${p.currentPrice.toLocaleString('en-IN')}` : '—';

    const platformBadge = p.platform === 'amazon'
      ? '<span class="badge badge-amazon">Amazon</span>'
      : p.platform === 'flipkart'
        ? '<span class="badge badge-flipkart">Flipkart</span>'
        : '<span class="badge badge-unknown">Unknown</span>';

    const notifiedBadge = p.notified
      ? '<span class="badge badge-notified">✓ Alert Sent</span>' : '';

    const dropBanner = hasDrop
      ? `<div style="background:#eafaf1;color:#1e8449;border-radius:6px;padding:8px 12px;margin-top:10px;font-size:0.85rem;font-weight:600;">
           🎉 Price has dropped to ₹${p.currentPrice}! Saving ₹${(p.targetPrice - p.currentPrice).toFixed(0)}.
         </div>` : '';

    return `
      <div class="product-card ${p.notified ? 'notified' : ''}" id="card-${p._id}">
        <div class="pc-top">
          <div style="flex:1;min-width:0">
            <div class="pc-name">${escHtml(p.name)}</div>
            <a class="pc-url" href="${escHtml(p.productURL)}" target="_blank" rel="noopener">
              🔗 ${escHtml(p.productURL.substring(0, 60))}${p.productURL.length > 60 ? '…' : ''}
            </a>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end">
            ${platformBadge} ${notifiedBadge}
          </div>
        </div>

        <div class="pc-prices">
          <div class="price-item">
            <div class="price-label">Target Price</div>
            <div class="price-value price-target">₹${p.targetPrice.toLocaleString('en-IN')}</div>
          </div>
          <div style="display:flex;align-items:center;color:#ccc;font-size:1.3rem">→</div>
          <div class="price-item">
            <div class="price-label">Current Price</div>
            <div class="price-value ${priceClass}">${priceDisplay}</div>
          </div>
        </div>

        ${dropBanner}

        <div class="pc-meta">
          <span>📧 ${escHtml(p.userEmail)}</span>
          <span>🕐 Added: ${formatDate(p.createdAt)}</span>
          <span>🔍 Checked: ${formatDate(p.lastChecked)}</span>
          ${Array.isArray(p.priceHistory) && p.priceHistory.length > 0 ? `<span>📈 History: ${p.priceHistory.length} check${p.priceHistory.length === 1 ? '' : 's'}</span>` : ''}
        </div>

        <div class="pc-actions">
          <button class="btn btn-sm btn-check" onclick="checkNow('${p._id}', this)">⚡ Check Now</button>
          <button class="btn btn-sm btn-edit"  onclick="openEditById('${p._id}')">✏️ Edit</button>
          <button class="btn btn-sm btn-del"   onclick="deleteProduct('${p._id}')">🗑️ Delete</button>
        </div>
      </div>`;
  }).join('');
};

const escHtml = (str) =>
  String(str).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// ── Add Product ───────────────────────────────────────────
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  setLoading(true);

  const payload = {
    productURL:  document.getElementById('productURL').value.trim(),
    targetPrice: document.getElementById('targetPrice').value,
    userEmail:   document.getElementById('userEmail').value.trim(),
  };

  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();

    if (data.success) {
      const priceText = data.data.currentPrice !== null && data.data.currentPrice !== undefined
        ? `₹${data.data.currentPrice}`
        : '— (will retry automatically)';
      showAlert(`✅ "${data.data.name}" added! Current price: ${priceText}`, 'success');
      form.reset();
      loadProducts();
    } else {
      showAlert(`❌ ${data.message}`, 'error');
    }
  } catch (err) {
    showAlert('❌ Network error. Please check if the server is running.', 'error');
  } finally {
    setLoading(false);
  }
});

// ── Delete Product ────────────────────────────────────────
const deleteProduct = async (id) => {
  if (!confirm('Delete this product from tracking?')) return;
  try {
    const res = await fetch(`${API}/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) { showToast('🗑️ Product removed.'); loadProducts(); }
    else showToast(data.message, 'error');
  } catch { showToast('Delete failed.', 'error'); }
};

// ── Check Now ─────────────────────────────────────────────
const checkNow = async (id, btn) => {
  btn.disabled = true;
  btn.textContent = '⏳...';
  try {
    const res = await fetch(`${API}/${id}/check`, { method: 'POST' });
    const data = await res.json();
    if (data.success) { showToast(data.message); loadProducts(); }
    else showToast(data.message, 'error');
  } catch { showToast('Check failed.', 'error'); }
  finally { btn.disabled = false; btn.textContent = '⚡ Check Now'; }
};

// ── Edit Modal ────────────────────────────────────────────
const openEditById = (id) => {
  const product = productsById[id];
  if (!product) return;
  openEdit(product._id, product.targetPrice, product.userEmail);
};

const openEdit = (id, targetPrice, userEmail) => {
  document.getElementById('editId').value = id;
  document.getElementById('editTargetPrice').value = targetPrice;
  document.getElementById('editUserEmail').value = userEmail;
  document.getElementById('editModal').classList.remove('hidden');
};

const closeModal = () =>
  document.getElementById('editModal').classList.add('hidden');

const saveEdit = async () => {
  const id          = document.getElementById('editId').value;
  const targetPrice = document.getElementById('editTargetPrice').value;
  const userEmail   = document.getElementById('editUserEmail').value;

  try {
    const res = await fetch(`${API}/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPrice, userEmail }),
    });
    const data = await res.json();
    if (data.success) { showToast('✏️ Product updated!'); closeModal(); loadProducts(); }
    else showToast(data.message, 'error');
  } catch { showToast('Update failed.', 'error'); }
};

// Close modal on overlay click
document.getElementById('editModal').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closeModal();
});

// ── Init ──────────────────────────────────────────────────
loadProducts();
// Auto-refresh every 60 seconds
setInterval(loadProducts, 60000);
