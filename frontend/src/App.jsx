import { useState, useEffect, useCallback } from 'react';
import api from './api';
import './App.css';

function generateRequestId() {
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function App() {
  const [token, setToken] = useState(localStorage.getItem('token') || '');
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('user');
    return saved ? JSON.parse(saved) : null;
  });

  // Auth form state
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState('manager@shop.com');
  const [password, setPassword] = useState('password123');
  const [role, setRole] = useState('manager');
  const [authError, setAuthError] = useState('');

  // App data state
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [balances, setBalances] = useState([]);
  const [movements, setMovements] = useState([]);
  const [reconcileData, setReconcileData] = useState([]);
  const [statusMsg, setStatusMsg] = useState(null);

  // Movement form state
  const [form, setForm] = useState({
    request_id: generateRequestId(),
    type: 'TRANSFER',
    product_id: '1',
    from_warehouse_id: '1',
    to_warehouse_id: '2',
    quantity: '1',
    reason: 'Restocking branch',
    reference: 'MOV-001',
  });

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
  }, [token]);

  useEffect(() => {
    loadData();
  }, [loadData]);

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

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setToken('');
    setUser(null);
    setReconcileData([]);
  };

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
        setStatusMsg({
          type: 'warning',
          text: `Idempotent: ${res.data.message}`,
        });
      } else {
        setStatusMsg({
          type: 'success',
          text: `Movement #${res.data.movement.id} (${form.type}) recorded successfully!`,
        });
        // Generate a fresh request_id for the next movement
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

  // ==================== LOGIN SCREEN ====================
  if (!token) {
    return (
      <div className="auth-container">
        <div className="card auth-card">
          <h1>Inventory Ledger</h1>
          <p className="subtitle">
            {isRegister ? 'Create a new account' : 'Sign in to manage stock'}
          </p>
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
                  <option value="manager">Manager</option>
                  <option value="staff">Staff</option>
                  <option value="readonly">Read Only</option>
                </select>
              </>
            )}
            <button type="submit" className="btn-primary">
              {isRegister ? 'Register' : 'Login'}
            </button>
          </form>
          <button
            className="btn-link"
            onClick={() => {
              setIsRegister(!isRegister);
              setAuthError('');
            }}
          >
            {isRegister
              ? 'Already have an account? Login'
              : 'Need an account? Register'}
          </button>
        </div>
      </div>
    );
  }

  // ==================== MAIN DASHBOARD ====================
  return (
    <div className="app-container">
      <header className="topbar">
        <div>
          <h1>Inventory & Stock Movement Ledger</h1>
          <span className="user-badge">
            {user?.email} ({user?.role})
          </span>
        </div>
        <div className="topbar-actions">
          <button onClick={handleReconcile} className="btn-secondary">
            Verify Reconciliation
          </button>
          <button onClick={handleLogout} className="btn-danger">
            Logout
          </button>
        </div>
      </header>

      {statusMsg && (
        <div className={`alert ${statusMsg.type}`}>{statusMsg.text}</div>
      )}

      {/* Reconciliation Results */}
      {reconcileData.length > 0 && (
        <section className="card">
          <h2>Reconciliation Check (Balance vs. Ledger Sum)</h2>
          <table>
            <thead>
              <tr>
                <th>Warehouse</th>
                <th>SKU</th>
                <th>Current Balance</th>
                <th>Ledger Sum</th>
                <th>Difference</th>
              </tr>
            </thead>
            <tbody>
              {reconcileData.map((r) => (
                <tr key={`${r.warehouse_id}-${r.product_id}`}>
                  <td>{r.warehouse_code}</td>
                  <td>{r.sku}</td>
                  <td>{r.current_balance}</td>
                  <td>{r.ledger_balance}</td>
                  <td className={r.difference === 0 ? 'ok' : 'bad'}>
                    {r.difference}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <div className="grid">
        {/* Movement Form */}
        <section className="card">
          <h2>Record Stock Movement</h2>
          <form onSubmit={handleSubmitMovement}>
            <div className="row">
              <div>
                <label>Type</label>
                <select
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value })}
                >
                  <option value="TRANSFER">TRANSFER</option>
                  <option value="RECEIVE">RECEIVE</option>
                  <option value="ISSUE">ISSUE</option>
                  <option value="ADJUST">ADJUST (Manager)</option>
                </select>
              </div>
              <div>
                <label>Product</label>
                <select
                  value={form.product_id}
                  onChange={(e) =>
                    setForm({ ...form, product_id: e.target.value })
                  }
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="row">
              {(form.type === 'TRANSFER' || form.type === 'ISSUE') && (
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
                    {form.type === 'ADJUST' ? 'Warehouse' : 'To Warehouse'}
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
                <label>Quantity</label>
                <input
                  type="number"
                  value={form.quantity}
                  onChange={(e) =>
                    setForm({ ...form, quantity: e.target.value })
                  }
                  required
                />
              </div>
              <div>
                <label>Reference</label>
                <input
                  type="text"
                  value={form.reference}
                  onChange={(e) =>
                    setForm({ ...form, reference: e.target.value })
                  }
                  required
                />
              </div>
            </div>

            <label>Reason</label>
            <input
              type="text"
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              required
            />

            <label>Idempotency Key (request_id)</label>
            <input
              type="text"
              value={form.request_id}
              onChange={(e) => setForm({ ...form, request_id: e.target.value })}
              required
            />

            <button type="submit" className="btn-primary">
              Submit Movement
            </button>
          </form>
        </section>

        {/* Current Stock Balances */}
        <section className="card">
          <h2>Current Stock Balances</h2>
          <table>
            <thead>
              <tr>
                <th>Warehouse</th>
                <th>SKU</th>
                <th>Qty</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {balances.map((b) => (
                <tr key={b.id}>
                  <td>{b.warehouse_code}</td>
                  <td>{b.sku}</td>
                  <td>
                    <strong>{b.quantity}</strong> {b.unit}
                  </td>
                  <td>
                    {b.is_low_stock ? (
                      <span className="badge low">LOW STOCK</span>
                    ) : (
                      <span className="badge ok">OK</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      {/* Append-Only Ledger History */}
      <section className="card">
        <h2>Append-Only Movement Ledger</h2>
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Type</th>
              <th>Request ID</th>
              <th>Reference</th>
              <th>Reason</th>
              <th>Actor</th>
              <th>Lines</th>
            </tr>
          </thead>
          <tbody>
            {movements.map((m) => (
              <tr key={m.id}>
                <td>#{m.id}</td>
                <td>
                  <span className="badge type">{m.type}</span>
                </td>
                <td className="mono">{m.request_id}</td>
                <td>{m.reference}</td>
                <td>{m.reason}</td>
                <td>{m.actor}</td>
                <td>
                  {m.lines?.map((l, idx) => (
                    <div key={idx}>
                      {l.sku}: {l.quantity_change} (
                      {l.from_warehouse_id ? `WH-${l.from_warehouse_id}` : '—'}{' '}
                      → {l.to_warehouse_id ? `WH-${l.to_warehouse_id}` : '—'})
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}