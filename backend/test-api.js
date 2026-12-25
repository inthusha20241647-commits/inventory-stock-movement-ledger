const assert = require('assert');

const BASE_URL = 'http://localhost:5000/api';

async function api(path, options = {}, token = null) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${BASE_URL}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function runTests() {
  console.log('=== Running SE-05 Inventory Ledger Automated Tests ===\n');

  // 1. Authentication Test
  const login = await api('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'manager@shop.com', password: 'password123' }),
  });
  assert.strictEqual(login.status, 200, 'Login should return 200');
  assert.ok(login.data.token, 'Login should return a JWT token');
  const token = login.data.token;
  console.log('PASS [1/5]: Authentication (JWT login)');

  // 2. Idempotency Test (Same request_id sent twice)
  const reqId = `auto-idem-${Date.now()}`;
  const payload = {
    request_id: reqId,
    type: 'RECEIVE',
    product_id: 1,
    from_warehouse_id: null,
    to_warehouse_id: 1,
    quantity: 2,
    reason: 'Automated idempotency test',
    reference: 'TEST-IDEM',
  };
  const first = await api('/movements', { method: 'POST', body: JSON.stringify(payload) }, token);
  const second = await api('/movements', { method: 'POST', body: JSON.stringify(payload) }, token);
  assert.strictEqual(first.status, 201, 'First movement should create (201)');
  assert.strictEqual(second.data.idempotent, true, 'Duplicate request_id should return idempotent: true');
  console.log('PASS [2/5]: Idempotency (no double stock entry)');

  // 3. No Negative Stock Test
  const overIssue = await api(
    '/movements',
    {
      method: 'POST',
      body: JSON.stringify({
        request_id: `auto-neg-${Date.now()}`,
        type: 'ISSUE',
        product_id: 1,
        from_warehouse_id: 1,
        to_warehouse_id: null,
        quantity: 999999,
        reason: 'Automated negative stock test',
        reference: 'TEST-NEG',
      }),
    },
    token
  );
  assert.ok(overIssue.status >= 400, 'Over-issuing stock must be rejected (4xx)');
  console.log('PASS [3/5]: No Negative Stock enforcement');

  // 4. Concurrency Test (Two competing simultaneous ISSUE requests for 3 units at WH-A)
  const concurrentCalls = [1, 2].map((i) =>
    api(
      '/movements',
      {
        method: 'POST',
        body: JSON.stringify({
          request_id: `auto-conc-${Date.now()}-${i}`,
          type: 'ISSUE',
          product_id: 1,
          from_warehouse_id: 1,
          to_warehouse_id: null,
          quantity: 3,
          reason: `Concurrency competing issue #${i}`,
          reference: `TEST-CONC-${i}`,
        }),
      },
      token
    )
  );
  const results = await Promise.all(concurrentCalls);
  console.log('   Concurrency statuses:', results.map((r) => r.status));

  const balancesAfter = await api('/stock-balances?product_id=1', {}, token);
  for (const row of balancesAfter.data) {
    assert.ok(row.quantity >= 0, `Stock went negative for ${row.warehouse_code}: ${row.quantity}`);
  }
  console.log('PASS [4/5]: Concurrency control (no negative balance under parallel load)');

  // 5. Reconciliation Test (Balance === Ledger Sum)
  const reconcile = await api('/reconcile', {}, token);
  assert.strictEqual(reconcile.status, 200, 'Reconcile endpoint should return 200');
  for (const row of reconcile.data) {
    assert.strictEqual(
      row.difference,
      0,
      `Mismatch for ${row.warehouse_code} ${row.sku}: diff=${row.difference}`
    );
  }
  console.log('PASS [5/5]: Reconciliation (all differences === 0)');

  console.log('\nALL 5 SPECIFICATION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('\nTEST FAILED:', err.message);
  process.exit(1);
});