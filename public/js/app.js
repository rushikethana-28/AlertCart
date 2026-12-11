/* ============================================================
   AlertCart – Frontend Dashboard & Application Logic
   ============================================================ */

const API = '/api/products';

// ── DOM refs ──────────────────────────────────────────────
const form               = document.getElementById('addProductForm');
const productList        = document.getElementById('productList');
const dashboardTableBody = document.getElementById('dashboardTableBody');
const alertsList         = document.getElementById('alertsList');
const formAlert          = document.getElementById('form-alert');
const addBtn             = document.getElementById('addBtn');
const addBtnText         = document.getElementById('addBtnText');
const addBtnLoader       = document.getElementById('addBtnLoader');
const toast              = document.getElementById('toast');

let allProducts = [];
let productsById = {};
let activePlatformFilter = 'all';
let currentUser = null;
let refreshInterval = null;

const VIEW_TITLES = {
  dashboard: 'Product Price Dashboard',
  add: 'Add Product to Track',
  products: 'My Tracked Products',
  alerts: 'Price Drop Alerts',
  performance: 'Tracking & Website Performance',
  settings: 'Settings & System Status',
};

// ── Helpers ───────────────────────────────────────────────
const escHtml = (str) =>
  String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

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
  setTimeout(() => formAlert.classList.add('hidden'), 6000);
};

const setLoading = (loading) => {
  addBtn.disabled = loading;
  addBtnText.classList.toggle('hidden', loading);
  addBtnLoader.classList.toggle('hidden', !loading);
};

const formatDate = (dateStr) => {
  if (!dateStr) return 'Never';
  return new Date(dateStr).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const formatRupees = (val) => {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return `₹${Number(val).toLocaleString('en-IN')}`;
};

const getPreviousPrice = (product) => {
  const history = Array.isArray(product.priceHistory) ? product.priceHistory : [];
  if (history.length >= 2) {
    return history[history.length - 2].price;
  }
  return null;
};

const isPriceDropped = (p) =>
  p.currentPrice !== null && p.currentPrice !== undefined && p.currentPrice <= p.targetPrice;

const formatPlatformName = (platform) => {
  if (!platform || platform === 'unknown') return 'Store';
  return platform.charAt(0).toUpperCase() + platform.slice(1);
};

const getPlatformBadgeClass = (platform) => {
  if (platform === 'amazon') return 'badge-amazon';
  if (platform === 'flipkart') return 'badge-flipkart';
  if (!platform || platform === 'unknown') return 'badge-unknown';
  return 'badge-store';
};

// ── Navigation / Views ────────────────────────────────────
const toggleSidebar = (open) => {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebarOverlay');
  sidebar.classList.toggle('open', open);
  overlay.classList.toggle('hidden', !open);
};

const switchView = (viewName) => {
  if (viewName === 'settings' && !(currentUser && currentUser.isAdmin)) {
    viewName = 'performance';
  }
  document.querySelectorAll('.view-section').forEach(el => el.classList.add('hidden'));
  const target = document.getElementById(`view-${viewName}`);
  if (target) target.classList.remove('hidden');

  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  document.getElementById('pageTitle').textContent = VIEW_TITLES[viewName] || 'AlertCart';
  toggleSidebar(false);

  if (viewName === 'settings') {
    loadSystemHealth();
    loadAdminAuthStatus();
  }
  if (viewName === 'performance') {
    renderPerformanceView(allProducts);
    loadSystemHealth();
  }
  if (viewName === 'add' && currentUser) {
    const emailInput = document.getElementById('userEmail');
    if (emailInput && !emailInput.value.trim()) {
      emailInput.value = currentUser.email;
    }
  }
};

// ── User Auth Flow ────────────────────────────────────────
const showAuthAlert = (msg, type = 'error') => {
  const el = document.getElementById('authAlert');
  el.className = `alert alert-${type}`;
  el.textContent = msg;
  el.classList.remove('hidden');
};

const switchAuthTab = (tab) => {
  const isLogin = tab === 'login';
  document.getElementById('userLoginForm').classList.toggle('hidden', !isLogin);
  document.getElementById('userRegisterForm').classList.toggle('hidden', isLogin);
  document.getElementById('authAlert').classList.add('hidden');
  document.querySelectorAll('.auth-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.authTab === tab);
  });
};

const enterDashboard = (user) => {
  currentUser = user;
  document.getElementById('sidebarUserName').textContent = user.name || 'User';
  document.getElementById('sidebarUserEmail').textContent = user.email || '';
  document.getElementById('navSettingsBtn').classList.toggle('hidden', !user.isAdmin);
  document.getElementById('authScreen').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');

  const emailInput = document.getElementById('userEmail');
  if (emailInput && !emailInput.value.trim()) {
    emailInput.value = user.email || '';
  }

  switchView('dashboard');
  refreshAllData();
  if (!refreshInterval) {
    refreshInterval = setInterval(loadProducts, 60000);
  }
};

const showAuthScreen = () => {
  currentUser = null;
  allProducts = [];
  productsById = {};
  if (refreshInterval) {
    clearInterval(refreshInterval);
    refreshInterval = null;
  }
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('authScreen').classList.remove('hidden');
};

const checkUserSession = async () => {
  try {
    const res = await fetch('/api/auth/me');
    const data = await res.json();
    if (data.authenticated && data.user) {
      enterDashboard(data.user);
    } else {
      showAuthScreen();
    }
  } catch {
    showAuthScreen();
  }
};

document.getElementById('userLoginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('userLoginBtn');
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;

  btn.disabled = true;
  document.getElementById('authAlert').classList.add('hidden');
  try {
    const res = await fetch('/api/auth/user-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (res.ok && data.success) {
      document.getElementById('loginPassword').value = '';
      enterDashboard(data.user);
      showToast(`Welcome back, ${data.user.name}!`);
    } else {
      showAuthAlert(data.message || 'Sign in failed.');
    }
  } catch {
    showAuthAlert('Network error. Please try again.');
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('userRegisterForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('userRegisterBtn');
  const name = document.getElementById('registerName').value.trim();
  const email = document.getElementById('registerEmail').value.trim();
  const password = document.getElementById('registerPassword').value;

  btn.disabled = true;
  document.getElementById('authAlert').classList.add('hidden');
  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password }),
    });
    const data = await res.json();
    if (res.ok && data.success) {
      document.getElementById('registerPassword').value = '';
      enterDashboard(data.user);
      showToast(`Account created! Welcome, ${data.user.name}.`);
    } else {
      showAuthAlert(data.message || 'Registration failed.');
    }
  } catch {
    showAuthAlert('Network error. Please try again.');
  } finally {
    btn.disabled = false;
  }
});

const userLogout = async () => {
  try {
    await fetch('/api/auth/user-logout', { method: 'POST' });
  } catch {
    // Ignore network error on logout
  }
  showAuthScreen();
  showToast('Signed out.');
};

const setPlatformFilter = (platform, btn) => {
  activePlatformFilter = platform;
  document.querySelectorAll('.btn-filter').forEach(el => el.classList.remove('active'));
  if (btn) btn.classList.add('active');
  renderMyProducts(allProducts);
};

// ── Load & Render ─────────────────────────────────────────
const loadProducts = async () => {
  try {
    const res = await fetch(API);
    if (res.status === 401) {
      showAuthScreen();
      return;
    }
    const data = await res.json();
    allProducts = data.data || [];
    productsById = Object.fromEntries(allProducts.map(p => [p._id, p]));
    renderAllViews();
  } catch {
    dashboardTableBody.innerHTML =
      '<tr><td colspan="7" class="table-empty">Failed to load products. Is the server running?</td></tr>';
    productList.innerHTML =
      '<p class="alert alert-error">Failed to load products. Is the server running?</p>';
  }
};

const renderAllViews = () => {
  updateStats(allProducts);
  renderDashboardTable(allProducts);
  renderMyProducts(allProducts);
  renderAlertsView(allProducts);
  renderPerformanceView(allProducts);
};

const formatUptime = (seconds) => {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
};

const renderPerformanceView = (products) => {
  const total = products.length;
  const withPrice = products.filter(p => p.currentPrice !== null && p.currentPrice !== undefined);
  const successRate = total > 0 ? Math.round((withPrice.length / total) * 100) : 100;
  const totalSavings = products.reduce((sum, p) => {
    if (isPriceDropped(p)) {
      return sum + Math.max(0, p.targetPrice - p.currentPrice);
    }
    return sum;
  }, 0);
  const totalChecks = products.reduce(
    (sum, p) => sum + (Array.isArray(p.priceHistory) ? p.priceHistory.length : 0),
    0
  );

  document.getElementById('perf-savings').textContent = formatRupees(Math.round(totalSavings));
  document.getElementById('perf-success-rate').textContent = `${successRate}% (${withPrice.length}/${total})`;
  document.getElementById('perf-total-checks').textContent = totalChecks;

  const byPlatform = {};
  for (const p of products) {
    const label = formatPlatformName(p.platform);
    byPlatform[label] = (byPlatform[label] || 0) + 1;
  }

  const breakdownEl = document.getElementById('perfBreakdown');
  const entries = Object.entries(byPlatform);
  breakdownEl.innerHTML = entries.length
    ? entries.map(([name, count]) => `<span class="perf-chip">${escHtml(name)}: ${count}</span>`).join('')
    : '<span>Add products to see your store-by-store performance breakdown.</span>';
};

const updateStats = (products) => {
  const dropsCount = products.filter(isPriceDropped).length;
  const alertedCount = products.filter(p => p.notified).length;
  const amazonCount = products.filter(p => p.platform === 'amazon').length;
  const flipkartCount = products.filter(p => p.platform === 'flipkart').length;
  const otherCount = products.filter(p => p.platform !== 'amazon' && p.platform !== 'flipkart').length;

  document.getElementById('stat-total').textContent = products.length;
  document.getElementById('stat-active-alerts').textContent = products.length;
  document.getElementById('stat-drops').textContent = dropsCount;
  document.getElementById('stat-amazon').textContent = amazonCount;
  document.getElementById('stat-flipkart').textContent = flipkartCount;
  const otherEl = document.getElementById('stat-other');
  if (otherEl) otherEl.textContent = otherCount;
  document.getElementById('stat-alerted').textContent = alertedCount;

  const badge = document.getElementById('navAlertBadge');
  badge.textContent = dropsCount;
  badge.classList.toggle('hidden', dropsCount === 0);
};

const renderDashboardTable = (products) => {
  if (!products.length) {
    dashboardTableBody.innerHTML =
      '<tr><td colspan="7" class="table-empty">No products tracked yet. Click "Add Product" to start tracking prices.</td></tr>';
    return;
  }

  dashboardTableBody.innerHTML = products.map(p => {
    const dropped = isPriceDropped(p);
    const prevPrice = getPreviousPrice(p);
    const platformName = formatPlatformName(p.platform);
    const badgeClass = getPlatformBadgeClass(p.platform);
    const alertBadge = dropped || p.notified
      ? '<span class="alert-pill alert-pill-on">🔔 ON</span>'
      : '<span class="alert-pill alert-pill-watch">✓ OK</span>';

    const scrapeWarn = (p.currentPrice === null || p.currentPrice === undefined) && p.lastError
      ? `<div class="td-scrape-warn" title="${escHtml(p.lastError)}">⚠️ ${escHtml(p.lastError.slice(0, 65))}${p.lastError.length > 65 ? '…' : ''}</div>`
      : '';

    return `
      <tr>
        <td>
          <div class="td-product-name" title="${escHtml(p.name)}">${escHtml(p.name)}</div>
          <a class="td-product-link" href="${escHtml(p.productURL)}" target="_blank" rel="noopener">View on ${escHtml(platformName)} ↗</a>
          ${scrapeWarn}
        </td>
        <td><span class="badge ${badgeClass}">${escHtml(platformName)}</span></td>
        <td class="${dropped ? 'price-drop-val' : 'price-ok-val'}">${formatRupees(p.currentPrice)}</td>
        <td class="price-prev-val">${formatRupees(prevPrice)}</td>
        <td>${formatRupees(p.targetPrice)}</td>
        <td>${alertBadge}</td>
        <td>
          <div class="table-actions">
            <button class="btn btn-xs btn-check" onclick="checkNow('${p._id}', this)" title="Check current price">⚡</button>
            <button class="btn btn-xs btn-hist" onclick="openHistoryById('${p._id}')" title="View price history">📈</button>
            <button class="btn btn-xs btn-edit" onclick="openEditById('${p._id}')" title="Edit target price">✏️</button>
            <button class="btn btn-xs btn-del" onclick="deleteProduct('${p._id}')" title="Delete product">🗑️</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
};

const renderProductCard = (p) => {
  const hasDrop = isPriceDropped(p);
  const prevPrice = getPreviousPrice(p);
  const priceClass = (p.currentPrice === null || p.currentPrice === undefined)
    ? 'price-na'
    : hasDrop ? 'price-current-drop' : 'price-current-ok';

  const platformName = formatPlatformName(p.platform);
  const badgeClass = getPlatformBadgeClass(p.platform);
  const platformBadge = `<span class="badge ${badgeClass}">${escHtml(platformName)}</span>`;

  const notifiedBadge = p.notified
    ? '<span class="badge badge-notified">✓ Alert Sent</span>' : '';

  const dropBanner = hasDrop
    ? `<div style="background:#dcfce7;color:#166534;border-radius:6px;padding:8px 12px;margin-top:10px;font-size:0.85rem;font-weight:600;">
         🎉 Price has dropped to ${formatRupees(p.currentPrice)}! Saving ₹${Math.max(0, p.targetPrice - p.currentPrice).toFixed(0)}.
       </div>`
    : (p.currentPrice === null || p.currentPrice === undefined) && p.lastError
      ? `<div style="background:#fef3c7;color:#92400e;border-radius:6px;padding:8px 12px;margin-top:10px;font-size:0.82rem;">
           ⚠️ ${escHtml(p.lastError)}
         </div>`
      : '';

  const historyCount = Array.isArray(p.priceHistory) ? p.priceHistory.length : 0;

  return `
    <div class="product-card ${p.notified ? 'notified' : ''}" id="card-${p._id}">
      <div class="pc-top">
        <div style="flex:1;min-width:0">
          <div class="pc-name">${escHtml(p.name)}</div>
          <a class="pc-url" href="${escHtml(p.productURL)}" target="_blank" rel="noopener">
            🔗 ${escHtml(p.productURL.substring(0, 70))}${p.productURL.length > 70 ? '…' : ''}
          </a>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end">
          ${platformBadge} ${notifiedBadge}
        </div>
      </div>

      <div class="pc-prices">
        <div class="price-item">
          <div class="price-label">Target Price</div>
          <div class="price-value price-target">${formatRupees(p.targetPrice)}</div>
        </div>
        <div class="price-item">
          <div class="price-label">Previous Price</div>
          <div class="price-value price-na">${formatRupees(prevPrice)}</div>
        </div>
        <div class="price-item">
          <div class="price-label">Current Price</div>
          <div class="price-value ${priceClass}">${formatRupees(p.currentPrice)}</div>
        </div>
      </div>

      ${dropBanner}

      <div class="pc-meta">
        <span>📧 ${escHtml(p.userEmail)}</span>
        <span>🕐 Added: ${formatDate(p.createdAt)}</span>
        <span>🔍 Checked: ${formatDate(p.lastChecked)}</span>
        ${historyCount > 0 ? `<span>📈 History: ${historyCount} check${historyCount === 1 ? '' : 's'}</span>` : ''}
      </div>

      <div class="pc-actions">
        <button class="btn btn-sm btn-check" onclick="checkNow('${p._id}', this)">⚡ Check Now</button>
        <button class="btn btn-sm btn-hist" onclick="openHistoryById('${p._id}')">📈 History</button>
        <button class="btn btn-sm btn-edit" onclick="openEditById('${p._id}')">✏️ Edit</button>
        <button class="btn btn-sm btn-del" onclick="deleteProduct('${p._id}')">🗑️ Delete</button>
      </div>
    </div>`;
};

const renderMyProducts = (products) => {
  const filtered = activePlatformFilter === 'all'
    ? products
    : activePlatformFilter === 'other'
      ? products.filter(p => p.platform !== 'amazon' && p.platform !== 'flipkart')
      : products.filter(p => p.platform === activePlatformFilter);

  if (!filtered.length) {
    productList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">📭</div>
        <p>No products found for this filter.</p>
      </div>`;
    return;
  }

  productList.innerHTML = filtered.map(renderProductCard).join('');
};

const renderAlertsView = (products) => {
  const drops = products.filter(p => isPriceDropped(p) || p.notified);
  if (!drops.length) {
    alertsList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🔕</div>
        <p>No price drops triggered yet. Active price watches appear on your Dashboard.</p>
      </div>`;
    return;
  }

  alertsList.innerHTML = drops.map(renderProductCard).join('');
};

// ── Health / Settings / Performance ───────────────────────
const loadSystemHealth = async () => {
  const pill = document.getElementById('sidebarStatusPill');
  const pillText = document.getElementById('sidebarStatusText');
  const startedAt = performance.now();

  try {
    const res = await fetch('/health');
    const latencyMs = Math.round(performance.now() - startedAt);
    const data = await res.json();
    const ok = res.ok && data.status === 'OK';

    pill.className = `status-pill ${ok ? 'ok' : 'err'}`;
    pillText.textContent = ok ? 'System Online' : 'DB Disconnected';

    document.getElementById('perf-uptime').textContent = ok
      ? `✅ Online (${formatUptime(data.uptime)})`
      : '⚠️ Degraded';
    document.getElementById('perf-latency').textContent = `⚡ ${latencyMs} ms`;
    document.getElementById('perf-db').textContent = data.database === 'connected' ? '✅ Connected' : '❌ Disconnected';

    document.getElementById('sys-status').textContent = data.status || 'Unknown';
    document.getElementById('sys-db').textContent = data.database === 'connected' ? '✅ Connected' : '❌ Disconnected';
    document.getElementById('sys-email').textContent = data.emailConfigured ? '✅ Configured' : '⚠️ Not configured';
    document.getElementById('sys-cron').textContent = data.cronEnabled
      ? `✅ Active (${data.cronSchedule || '0 */6 * * *'})`
      : '⏸️ Disabled';
    const scraperApiEl = document.getElementById('sys-scraper-api');
    if (scraperApiEl) {
      scraperApiEl.textContent = data.scraperApiConfigured
        ? '✅ Enabled (blocked-site fallback)'
        : 'ℹ️ Optional (not set)';
    }
  } catch {
    pill.className = 'status-pill err';
    pillText.textContent = 'Server Unreachable';
    document.getElementById('perf-uptime').textContent = '❌ Offline';
    document.getElementById('perf-latency').textContent = '—';
    document.getElementById('perf-db').textContent = '❌ Unreachable';
    document.getElementById('sys-status').textContent = 'Offline';
  }
};

const loadAdminAuthStatus = async () => {
  const notConfiguredEl = document.getElementById('adminNotConfiguredMsg');
  const loginForm = document.getElementById('adminLoginForm');
  const controlsPanel = document.getElementById('adminControlsPanel');
  const sessionEmailEl = document.getElementById('adminSessionEmail');

  try {
    const res = await fetch('/api/auth/status');
    const data = await res.json();

    if (!data.configured) {
      notConfiguredEl.classList.remove('hidden');
      loginForm.classList.add('hidden');
      controlsPanel.classList.add('hidden');
      return;
    }

    notConfiguredEl.classList.add('hidden');
    if (data.authenticated) {
      sessionEmailEl.textContent = data.adminEmail || 'Admin';
      loginForm.classList.add('hidden');
      controlsPanel.classList.remove('hidden');
    } else {
      loginForm.classList.remove('hidden');
      controlsPanel.classList.add('hidden');
    }
  } catch {
    // Keep form visible if status lookup fails
  }
};

document.getElementById('adminLoginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('adminLoginBtn');
  const email = document.getElementById('adminEmailInput').value.trim();
  const password = document.getElementById('adminPasswordInput').value;

  btn.disabled = true;
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast('✅ Signed in as admin.');
      document.getElementById('adminPasswordInput').value = '';
      loadAdminAuthStatus();
    } else {
      showToast(data.message || 'Login failed.', 'error');
    }
  } catch {
    showToast('Network error during login.', 'error');
  } finally {
    btn.disabled = false;
  }
});

const adminLogout = async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
    showToast('Signed out.');
    loadAdminAuthStatus();
  } catch {
    showToast('Logout failed.', 'error');
  }
};

const runAdminCheckAll = async () => {
  const btn = document.getElementById('runCheckAllBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`${API}/check-all`, {
      method: 'POST',
    });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast('✅ Full price check completed!');
      loadProducts();
    } else {
      showToast(data.message || 'Admin check failed.', 'error');
      if (res.status === 401) loadAdminAuthStatus();
    }
  } catch {
    showToast('Network error during admin check.', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
};

const refreshAllData = () => {
  loadProducts();
  loadSystemHealth();
  loadAdminAuthStatus();
};

// ── Add Product ───────────────────────────────────────────
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  setLoading(true);

  const payload = {
    productURL: document.getElementById('productURL').value.trim(),
    targetPrice: document.getElementById('targetPrice').value,
    userEmail: document.getElementById('userEmail').value.trim(),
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
      showToast('Product added to tracking!');
      form.reset();
      if (currentUser && currentUser.email) {
        document.getElementById('userEmail').value = currentUser.email;
      }
      await loadProducts();
    } else {
      showAlert(`❌ ${data.message}`, 'error');
    }
  } catch {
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
    if (data.success) {
      showToast('🗑️ Product removed.');
      loadProducts();
    } else {
      showToast(data.message, 'error');
    }
  } catch {
    showToast('Delete failed.', 'error');
  }
};

// ── Check Now ─────────────────────────────────────────────
const checkNow = async (id, btn) => {
  const prevLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳';
  try {
    const res = await fetch(`${API}/${id}/check`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      showToast(data.message);
      loadProducts();
    } else {
      showToast(data.message, 'error');
    }
  } catch {
    showToast('Check failed.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = prevLabel;
  }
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
  document.getElementById('editCurrentPrice').value = '';
  document.getElementById('editModal').classList.remove('hidden');
};

const closeModal = () =>
  document.getElementById('editModal').classList.add('hidden');

const saveEdit = async () => {
  const id           = document.getElementById('editId').value;
  const targetPrice  = document.getElementById('editTargetPrice').value;
  const userEmail    = document.getElementById('editUserEmail').value;
  const currentPrice = document.getElementById('editCurrentPrice').value.trim();

  const payload = { targetPrice, userEmail };
  if (currentPrice !== '') {
    payload.currentPrice = currentPrice;
  }

  try {
    const res = await fetch(`${API}/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || '✏️ Product updated!');
      closeModal();
      loadProducts();
    } else {
      showToast(data.message, 'error');
    }
  } catch {
    showToast('Update failed.', 'error');
  }
};

// ── History Modal ─────────────────────────────────────────
const openHistoryById = (id) => {
  const product = productsById[id];
  if (!product) return;
  document.getElementById('historyProductTitle').textContent = product.name;
  const history = Array.isArray(product.priceHistory) ? [...product.priceHistory].reverse() : [];

  const container = document.getElementById('historyContent');
  if (!history.length) {
    container.innerHTML = '<p class="form-hint">No price history checks recorded yet.</p>';
  } else {
    container.innerHTML = history.map(entry => `
      <div class="history-row">
        <span>${formatDate(entry.checkedAt)}</span>
        <strong>${formatRupees(entry.price)}</strong>
      </div>
    `).join('');
  }
  document.getElementById('historyModal').classList.remove('hidden');
};

const closeHistoryModal = () =>
  document.getElementById('historyModal').classList.add('hidden');

document.getElementById('editModal').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closeModal();
});
document.getElementById('historyModal').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closeHistoryModal();
});

// ── Init ──────────────────────────────────────────────────
checkUserSession();
