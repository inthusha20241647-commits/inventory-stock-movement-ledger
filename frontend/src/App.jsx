import { useState, useEffect, useCallback, useMemo } from 'react';
import api from './api';
import './App.css';

function generateRequestId() {
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Helper: export an array of objects to a downloadable CSV file
function exportToCsv(filename, rows) {
  if (!rows || rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const csvLines = [
    headers.join(','),
    ...rows.map((row) =>
      headers
        .map((field) => {
          const val = row[field] ?? '';
          const escaped = String(val).replace(/"/g, '""');
          return `"${escaped}"`;
        })
        .join(',')
    ),
  ];
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const ITEMS_PER_PAGE = 5;

function App() {
  // Auth state
  const [token, setToken] = useState(localStorage.getItem('token') || '');
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('user');
    return saved ? JSON.parse(saved) : null;
  });
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('staff');
  const [authError, setAuthError] = useState('');

  // Data state
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [balances, setBalances] = useState([]);
  const [movements, setMovements] = useState([]);
  const [reconcileData, setReconcileData] = useState([]);
  const [statusMsg, setStatusMsg] = useState(null);

  // Movement Form + Tabs state
  const [form, setForm] = useState({
    request_id: generateRequestId(),
    type: 'RECEIVE',
    product_id: '1',
    from_warehouse_id: '1',
    to_warehouse_id: '2',
    quantity: '1',
    reason: '',
    reference: '',
  });

  // Stock Balances Filters & Pagination
  const [stockSearch, setStockSearch] = useState('');
  const [stockWarehouseFilter, setStockWarehouseFilter] = useState('');
  const [stockLowOnly, setStockLowOnly] = useState(false);
  const [stockPage, setStockPage] = useState(1);

  // Movement Ledger Filters & Pagination
  const [movProductFilter, setMovProductFilter] = useState('');
  const [movWarehouseFilter, setMovWarehouseFilter] = useState('');
  const [movDateFrom, setMovDateFrom] = useState('');
  const [movDateTo, setMovDateTo] = useState('');
  const [movPage, setMovPage] = useState(1);

  const handleLogout = useCallback(() => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setToken('');
    setUser(null);
    setReconcileData([]);
  }, []);

  const loadData = useCallback(async () => {
    if (!token) return;
    try {
      const [whRes, prodRes, balRes, movRes] = await Promise.all([
        api.get('/warehouses'),
        api.get('/products'),
        api.get('/stock-balances'),
        api.get('/movements'),
      ]);
      setWarehouses(whRes.data);
      setProducts(prodRes.data);
      setBalances(balRes.data);
      setMovements(movRes.data);
    } catch (err) {
      if (err.response?.status === 401) {
        handleLogout();
      }
    }
  }, [token, handleLogout]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Reset pagination to page 1 when filters change
  useEffect(() => {
    setStockPage(1);
  }, [stockSearch, stockWarehouseFilter, stockLowOnly]);

  useEffect(() => {
    setMovPage(1);
  }, [movProductFilter, movWarehouseFilter, movDateFrom, movDateTo]);

  // Auth submit
  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthError('');
    try {
      if (isRegister) {
        await api.post('/auth/register', { email, password, role });
        setIsRegister(false);
        setAuthError('Registered! Now click Login.');
      } else {
        const res = await api.post('/auth/login', { email, password });
        localStorage.setItem('token', res.data.token);
        localStorage.setItem('user', JSON.stringify(res.data.user));
        setToken(res.data.token);
        setUser(res.data.user);
      }
    } catch (err) {
      setAuthError(err.response?.data?.error || 'Authentication failed');
    }
  };

  // Switch movement tab
  const handleTabChange = (newType) => {
    setForm((prev) => ({
      ...prev,
      type: newType,
      request_id: generateRequestId(),
    }));
  };

  // Submit movement
  const handleSubmitMovement = async (e) => {
    e.preventDefault();
    setStatusMsg(null);
    try {
      const payload = {
        request_id: form.request_id,
        type: form.type,
        product_id: Number(form.product_id),
        from_warehouse_id:
          form.type === 'RECEIVE' || form.type === 'ADJUST'
            ? null
            : Number(form.from_warehouse_id),
        to_warehouse_id:
          form.type === 'ISSUE' ? null : Number(form.to_warehouse_id),
        quantity: Number(form.quantity),
        reason: form.reason,
        reference: form.reference,
      };

      const res = await api.post('/movements', payload);
      if (res.data.idempotent) {
        setStatusMsg({ type: 'warning', text: `Idempotent: ${res.data.message}` });
      } else {
        setStatusMsg({
          type: 'success',
          text: `Movement #${res.data.movement.id} (${form.type}) recorded successfully!`,
        });
        setForm((prev) => ({ ...prev, request_id: generateRequestId() }));
      }
      await loadData();
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err.response?.data?.error || 'Failed to record movement',
      });
    }
  };

  // Reconcile
  const handleReconcile = async () => {
    try {
      const res = await api.get('/reconcile');
      setReconcileData(res.data);
      const allZero = res.data.every((r) => r.difference === 0);
      setStatusMsg({
        type: allZero ? 'success' : 'error',
        text: allZero
          ? 'Reconciliation PASSED: All balances match the ledger (difference = 0)!'
          : 'Reconciliation WARNING: Mismatch detected!',
      });
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err.response?.data?.error || 'Reconciliation failed',
      });
    }
  };

  // Helper to get warehouse code by id
  const getWarehouseCode = (id) => {
    if (!id) return '-';
    const found = warehouses.find((w) => Number(w.id) === Number(id));
    return found ? found.code : `WH#${id}`;
  };

  // Filtered Stock Balances
  const filteredBalances = useMemo(() => {
    return balances.filter((b) => {
      const matchesSearch =
        !stockSearch ||
        b.sku.toLowerCase().includes(stockSearch.toLowerCase()) ||
        b.product_name.toLowerCase().includes(stockSearch.toLowerCase());
      const matchesWarehouse =
        !stockWarehouseFilter || String(b.warehouse_id) === stockWarehouseFilter;
      const matchesLow = !stockLowOnly || b.is_low_stock;
      return matchesSearch && matchesWarehouse && matchesLow;
    });
  }, [balances, stockSearch, stockWarehouseFilter, stockLowOnly]);

  const totalStockPages = Math.max(1, Math.ceil(filteredBalances.length / ITEMS_PER_PAGE));
  const paginatedBalances = filteredBalances.slice(
    (stockPage - 1) * ITEMS_PER_PAGE,
    stockPage * ITEMS_PER_PAGE
  );

  // CSV Export of displayed (filtered) balances
  const handleExportStockCsv = () => {
    const rows = filteredBalances.map((b) => ({
      SKU: b.sku,
      Product: b.product_name,
      Warehouse: `${b.warehouse_code} - ${b.warehouse_name}`,
      Quantity: b.quantity,
      Unit: b.unit,
      LowStockThreshold: b.low_stock_threshold,
      Status: b.is_low_stock ? 'LOW STOCK' : 'OK',
    }));
    exportToCsv(`stock-balances-${new Date().toISOString().slice(0, 10)}.csv`, rows);
  };

  // Filtered Movements
  const filteredMovements = useMemo(() => {
    return movements.filter((m) => {
      const lines = m.lines || [];
      const matchesProduct =
        !movProductFilter ||
        lines.some((l) => String(l.product_id) === movProductFilter);
      const matchesWarehouse =
        !movWarehouseFilter ||
        lines.some(
          (l) =>
            String(l.from_warehouse_id) === movWarehouseFilter ||
            String(l.to_warehouse_id) === movWarehouseFilter
        );
      const movDate = m.created_at ? m.created_at.slice(0, 10) : '';
      const matchesFrom = !movDateFrom || movDate >= movDateFrom;
      const matchesTo = !movDateTo || movDate <= movDateTo;
      return matchesProduct && matchesWarehouse && matchesFrom && matchesTo;
    });
  }, [movements, movProductFilter, movWarehouseFilter, movDateFrom, movDateTo]);

  const totalMovPages = Math.max(1, Math.ceil(filteredMovements.length / ITEMS_PER_PAGE));
  const paginatedMovements = filteredMovements.slice(
    (movPage - 1) * ITEMS_PER_PAGE,
    movPage * ITEMS_PER_PAGE
  );

  // Login / Register View
  if (!token) {
    return (
      <div className="auth-container">
        <div className="card auth-card">
          <h1>Inventory Ledger</h1>
          <p className="subtitle">{isRegister ? 'Create an account' : 'Sign in to continue'}</p>
          {authError && <div className="alert error">{authError}</div>}
          <form onSubmit={handleAuth}>
            <label>Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <label>Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {isRegister && (
              <>
                <label>Role</label>
                <select value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="staff">Staff (Receive / Issue / Transfer)</option>
                  <option value="manager">Manager (+ Adjustments)</option>
                  <option value="readonly">Read-only (View &amp; Export)</option>
                </select>
              </>
            )}
            <button type="submit" className="btn-primary">
              {isRegister ? 'Register' : 'Login'}
            </button>
          </form>
          <button className="btn-link" onClick={() => setIsRegister(!isRegister)}>
            {isRegister ? 'Already have an account? Login' : 'Need an account? Register'}
          </button>
        </div>
      </div>
    );
  }

  const canMove = user?.role === 'staff' || user?.role === 'manager';
  const availableTabs =
    user?.role === 'manager'
      ? ['RECEIVE', 'ISSUE', 'TRANSFER', 'ADJUST']
      : ['RECEIVE', 'ISSUE', 'TRANSFER'];

  return (
    <div className="app-container">
      {/* Topbar */}
      <div className="topbar">
        <div>
          <h1>SE-05 Inventory &amp; Stock Movement Ledger</h1>
          <div className="user-badge">
            Signed in as <strong>{user?.email}</strong> ({user?.role})
          </div>
        </div>
        <div className="topbar-actions">
          <button className="btn-secondary" onClick={handleReconcile}>
            Verify Reconciliation
          </button>
          <button className="btn-danger" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </div>

      {statusMsg && <div className={`alert ${statusMsg.type}`}>{statusMsg.text}</div>}

      {/* Main Grid: Movement Form (for staff/manager) + Stock Balances */}
      <div className={canMove ? 'grid' : ''}>
        {canMove && (
          <div className="card">
            <h2>Record Stock Movement</h2>

            {/* Separate Tabs */}
            <div className="tabs">
              {availableTabs.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`tab-btn ${form.type === t ? 'active' : ''}`}
                  onClick={() => handleTabChange(t)}
                >
                  {t}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmitMovement}>
              <label>Request ID (Idempotency Key)</label>
              <input
                className="mono"
                value={form.request_id}
                onChange={(e) => setForm({ ...form, request_id: e.target.value })}
                required
              />

              <label>Product (SKU)</label>
              <select
                value={form.product_id}
                onChange={(e) => setForm({ ...form, product_id: e.target.value })}
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name} ({p.unit})
                  </option>
                ))}
              </select>

              <div className="row">
                {(form.type === 'ISSUE' || form.type === 'TRANSFER') && (
                  <div>
                    <label>From Warehouse</label>
                    <select
                      value={form.from_warehouse_id}
                      onChange={(e) =>
                        setForm({ ...form, from_warehouse_id: e.target.value })
                      }
                    >
                      {warehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {form.type !== 'ISSUE' && (
                  <div>
                    <label>
                      {form.type === 'ADJUST' ? 'Target Warehouse' : 'To Warehouse'}
                    </label>
                    <select
                      value={form.to_warehouse_id}
                      onChange={(e) =>
                        setForm({ ...form, to_warehouse_id: e.target.value })
                      }
                    >
                      {warehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="row">
                <div>
                  <label>
                    Quantity {form.type === 'ADJUST' ? '(+/- integer)' : '(positive integer)'}
                  </label>
                  <input
                    type="number"
                    step="1"
                    min={form.type === 'ADJUST' ? undefined : 1}
                    value={form.quantity}
                    onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label>Reference</label>
                  <input
                    placeholder="e.g. PO-1001"
                    value={form.reference}
                    onChange={(e) => setForm({ ...form, reference: e.target.value })}
                    required
                  />
                </div>
              </div>

              <label>Reason</label>
              <input
                placeholder="Reason for movement"
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                required
              />

              <button type="submit" className="btn-primary">
                Submit {form.type}
              </button>
            </form>
          </div>
        )}

        {/* Current Stock Balances with Filters, Pagination & CSV Export */}
        <div className="card">
          <div className="card-header">
            <h2>Current Stock Balances</h2>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={handleExportStockCsv}
              disabled={filteredBalances.length === 0}
            >
              Export CSV
            </button>
          </div>

          <div className="filters-bar">
            <input
              type="text"
              placeholder="Search SKU or product..."
              value={stockSearch}
              onChange={(e) => setStockSearch(e.target.value)}
            />
            <select
              value={stockWarehouseFilter}
              onChange={(e) => setStockWarehouseFilter(e.target.value)}
            >
              <option value="">All Warehouses</option>
              {warehouses.map((w) => (
                <option key={w.id} value={String(w.id)}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>
            <label className="checkbox-inline">
              <input
                type="checkbox"
                checked={stockLowOnly}
                onChange={(e) => setStockLowOnly(e.target.checked)}
              />
              Low stock only
            </label>
          </div>

          <table>
            <thead>
              <tr>
                <th>SKU</th>
                <th>Product</th>
                <th>Warehouse</th>
                <th>Qty</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {paginatedBalances.length === 0 ? (
                <tr>
                  <td colSpan="5">No matching stock balances found.</td>
                </tr>
              ) : (
                paginatedBalances.map((b) => (
                  <tr key={b.id}>
                    <td className="mono">{b.sku}</td>
                    <td>{b.product_name}</td>
                    <td>{b.warehouse_code}</td>
                    <td>
                      <strong>{b.quantity}</strong> {b.unit}
                    </td>
                    <td>
                      <span className={`badge ${b.is_low_stock ? 'low' : 'ok'}`}>
                        {b.is_low_stock ? 'LOW' : 'OK'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          <div className="pagination">
            <button
              type="button"
              disabled={stockPage <= 1}
              onClick={() => setStockPage((p) => p - 1)}
            >
              Previous
            </button>
            <span>
              Page {stockPage} of {totalStockPages} ({filteredBalances.length} items)
            </span>
            <button
              type="button"
              disabled={stockPage >= totalStockPages}
              onClick={() => setStockPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Reconciliation Table */}
      {reconcileData.length > 0 && (
        <div className="card">
          <h2>Ledger Reconciliation Check</h2>
          <table>
            <thead>
              <tr>
                <th>SKU</th>
                <th>Warehouse</th>
                <th>Current Balance</th>
                <th>Ledger Sum</th>
                <th>Difference</th>
              </tr>
            </thead>
            <tbody>
              {reconcileData.map((r) => (
                <tr key={`${r.warehouse_id}-${r.product_id}`}>
                  <td className="mono">{r.sku}</td>
                  <td>{r.warehouse_code}</td>
                  <td>{r.current_balance}</td>
                  <td>{r.ledger_balance}</td>
                  <td className={r.difference === 0 ? 'ok' : 'bad'}>{r.difference}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Movement Ledger History with Filters & Pagination */}
      <div className="card">
        <h2>Movement Ledger History (Append-Only)</h2>

        <div className="filters-bar">
          <select
            value={movProductFilter}
            onChange={(e) => setMovProductFilter(e.target.value)}
          >
            <option value="">All Products</option>
            {products.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.sku} — {p.name}
              </option>
            ))}
          </select>

          <select
            value={movWarehouseFilter}
            onChange={(e) => setMovWarehouseFilter(e.target.value)}
          >
            <option value="">All Warehouses</option>
            {warehouses.map((w) => (
              <option key={w.id} value={String(w.id)}>
                {w.code} — {w.name}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={movDateFrom}
            onChange={(e) => setMovDateFrom(e.target.value)}
            title="From date"
          />
          <input
            type="date"
            value={movDateTo}
            onChange={(e) => setMovDateTo(e.target.value)}
            title="To date"
          />
        </div>

        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Type</th>
              <th>SKU</th>
              <th>From</th>
              <th>To</th>
              <th>Qty</th>
              <th>Reference</th>
              <th>Actor</th>
              <th>Time</th>
            </tr>
          </thead>
          <tbody>
            {paginatedMovements.length === 0 ? (
              <tr>
                <td colSpan="9">No matching movements found.</td>
              </tr>
            ) : (
              paginatedMovements.map((m) => {
                const line = m.lines?.[0] || {};
                return (
                  <tr key={m.id}>
                    <td>#{m.id}</td>
                    <td>
                      <span className="badge type">{m.type}</span>
                    </td>
                    <td className="mono">{line.sku || '-'}</td>
                    <td>{getWarehouseCode(line.from_warehouse_id)}</td>
                    <td>{getWarehouseCode(line.to_warehouse_id)}</td>
                    <td>
                      <strong>{line.quantity_change}</strong>
                    </td>
                    <td>{m.reference}</td>
                    <td>{m.actor}</td>
                    <td className="mono">
                      {m.created_at ? new Date(m.created_at).toLocaleString() : '-'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        <div className="pagination">
          <button
            type="button"
            disabled={movPage <= 1}
            onClick={() => setMovPage((p) => p - 1)}
          >
            Previous
          </button>
          <span>
            Page {movPage} of {totalMovPages} ({filteredMovements.length} records)
          </span>
          <button
            type="button"
            disabled={movPage >= totalMovPages}
            onClick={() => setMovPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

export default App;