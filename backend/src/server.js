const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
require("dotenv").config();

const pool = require("./db");
const { authenticate, requireRole } = require("./middleware/auth");

const app = express();
app.use(cors());
app.use(express.json());

// Helper: deterministic hash for idempotency payload comparison
function hashPayload(payload) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");
}

// Health Check
app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

// ==================== AUTH ====================

app.post("/api/auth/register", async (req, res) => {
  const { email, password, role = "staff" } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required" });
  }
  if (!["staff", "manager", "readonly"].includes(role)) {
    return res.status(400).json({ error: "Invalid role" });
  }

  try {
    const hash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ($1, $2, $3)
       RETURNING id, email, role, created_at`,
      [email.toLowerCase(), hash, role],
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "Email already exists" });
    }
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required" });
  }

  try {
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [
      email.toLowerCase(),
    ]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "24h" },
    );
    res.json({
      token,
      user: { id: user.id, email: user.email, role: user.role },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== READ ENDPOINTS ====================

app.get("/api/warehouses", authenticate, async (req, res) => {
  const result = await pool.query("SELECT * FROM warehouses ORDER BY id");
  res.json(result.rows);
});

app.get("/api/products", authenticate, async (req, res) => {
  const result = await pool.query("SELECT * FROM products ORDER BY id");
  res.json(result.rows);
});

app.get("/api/stock-balances", authenticate, async (req, res) => {
  const { warehouse_id, product_id } = req.query;
  const conditions = [];
  const params = [];

  if (warehouse_id) {
    params.push(warehouse_id);
    conditions.push(`sb.warehouse_id = $${params.length}`);
  }
  if (product_id) {
    params.push(product_id);
    conditions.push(`sb.product_id = $${params.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await pool.query(
    `SELECT sb.id, sb.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
            sb.product_id, p.sku, p.name AS product_name, p.unit, p.low_stock_threshold,
            sb.quantity, sb.updated_at,
            (sb.quantity <= p.low_stock_threshold) AS is_low_stock
     FROM stock_balances sb
     JOIN warehouses w ON w.id = sb.warehouse_id
     JOIN products p ON p.id = sb.product_id
     ${where}
     ORDER BY p.id, w.id`,
    params,
  );
  res.json(result.rows);
});

// Spec contract alias: GET /api/stock?warehouse=WH-A&sku=PHONE-A55-BLK
app.get("/api/stock", authenticate, async (req, res) => {
  const { warehouse, sku } = req.query;
  const conditions = [];
  const params = [];

  if (warehouse) {
    params.push(warehouse);
    conditions.push(`w.code = $${params.length}`);
  }
  if (sku) {
    params.push(sku);
    conditions.push(`p.sku = $${params.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await pool.query(
    `SELECT sb.id, sb.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
            sb.product_id, p.sku, p.name AS product_name, p.unit, p.low_stock_threshold,
            sb.quantity, sb.updated_at,
            (sb.quantity <= p.low_stock_threshold) AS is_low_stock
     FROM stock_balances sb
     JOIN warehouses w ON w.id = sb.warehouse_id
     JOIN products p ON p.id = sb.product_id
     ${where}
     ORDER BY p.id, w.id`,
    params,
  );
  res.json(result.rows);
});

app.get("/api/movements", authenticate, async (req, res) => {
  const result = await pool.query(
    `SELECT m.id, m.request_id, m.type, m.reason, m.reference, m.actor, m.created_at,
            json_agg(json_build_object(
              'product_id', ml.product_id,
              'sku', p.sku,
              'from_warehouse_id', ml.from_warehouse_id,
              'to_warehouse_id', ml.to_warehouse_id,
              'quantity_change', ml.quantity_change
            )) AS lines
     FROM movements m
     LEFT JOIN movement_lines ml ON ml.movement_id = m.id
     LEFT JOIN products p ON p.id = ml.product_id
     GROUP BY m.id
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT 100`,
  );
  res.json(result.rows);
});

// ==================== RECONCILIATION ====================

app.get("/api/reconcile", authenticate, async (req, res) => {
  const result = await pool.query(`
    SELECT
      sb.warehouse_id,
      w.code AS warehouse_code,
      sb.product_id,
      p.sku,
      sb.quantity AS current_balance,
      COALESCE(ledger.ledger_sum, 0)::int AS ledger_balance,
      (sb.quantity - COALESCE(ledger.ledger_sum, 0))::int AS difference
    FROM stock_balances sb
    JOIN warehouses w ON w.id = sb.warehouse_id
    JOIN products p ON p.id = sb.product_id
    LEFT JOIN (
      SELECT warehouse_id, product_id, SUM(qty_delta) AS ledger_sum
      FROM (
        SELECT to_warehouse_id AS warehouse_id, product_id, quantity_change AS qty_delta
        FROM movement_lines WHERE to_warehouse_id IS NOT NULL
        UNION ALL
        SELECT from_warehouse_id AS warehouse_id, product_id, -ABS(quantity_change) AS qty_delta
        FROM movement_lines WHERE from_warehouse_id IS NOT NULL
      ) t
      GROUP BY warehouse_id, product_id
    ) ledger
      ON ledger.warehouse_id = sb.warehouse_id
     AND ledger.product_id = sb.product_id
    ORDER BY sb.product_id, sb.warehouse_id
  `);
  res.json(result.rows);
});

// ==================== CORE LEDGER MOVEMENT (ATOMIC) ====================

async function handleMovement(req, res) {
  const {
    request_id,
    type,
    product_id,
    from_warehouse_id = null,
    to_warehouse_id = null,
    quantity,
    reason,
    reference,
  } = req.body;

  // Basic validation
  if (
    !request_id ||
    !type ||
    !product_id ||
    quantity === undefined ||
    !reason ||
    !reference
  ) {
    return res.status(400).json({ error: "Missing required movement fields" });
  }
  if (!["RECEIVE", "ISSUE", "TRANSFER", "ADJUST"].includes(type)) {
    return res.status(400).json({ error: "Invalid movement type" });
  }
  if (type === "ADJUST" && req.user.role !== "manager") {
    return res
      .status(403)
      .json({ error: "Only managers can perform ADJUST movements" });
  }

  const qty = Number(quantity);
  if (!Number.isInteger(qty) || (type !== "ADJUST" && qty <= 0) || qty === 0) {
    return res.status(400).json({
      error:
        "Quantity must be a non-zero integer (positive for RECEIVE/ISSUE/TRANSFER)",
    });
  }

  const payloadHash = hashPayload({
    type,
    product_id: Number(product_id),
    from_warehouse_id: from_warehouse_id ? Number(from_warehouse_id) : null,
    to_warehouse_id: to_warehouse_id ? Number(to_warehouse_id) : null,
    quantity: qty,
    reason,
    reference,
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // 1. Idempotency Check
    const existing = await client.query(
      "SELECT id, request_id, payload_hash, type, created_at FROM movements WHERE request_id = $1",
      [request_id],
    );
    if (existing.rows.length > 0) {
      await client.query("ROLLBACK");
      const prev = existing.rows[0];
      if (prev.payload_hash !== payloadHash) {
        return res.status(409).json({
          error: "request_id already used with a different payload",
        });
      }
      return res.status(200).json({
        idempotent: true,
        message: "Duplicate request ignored; returning original movement",
        movement: prev,
      });
    }

    // 2. Lock & Update Stock Balances using SELECT ... FOR UPDATE
    if (type === "RECEIVE") {
      if (!to_warehouse_id)
        throw {
          status: 400,
          message: "to_warehouse_id is required for RECEIVE",
        };
      await client.query(
        `INSERT INTO stock_balances (warehouse_id, product_id, quantity)
         VALUES ($1, $2, 0)
         ON CONFLICT (warehouse_id, product_id) DO NOTHING`,
        [to_warehouse_id, product_id],
      );
      await client.query(
        `SELECT quantity FROM stock_balances WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE`,
        [to_warehouse_id, product_id],
      );
      await client.query(
        `UPDATE stock_balances SET quantity = quantity + $1, updated_at = NOW()
         WHERE warehouse_id = $2 AND product_id = $3`,
        [qty, to_warehouse_id, product_id],
      );
    } else if (type === "ISSUE") {
      if (!from_warehouse_id)
        throw {
          status: 400,
          message: "from_warehouse_id is required for ISSUE",
        };
      const lock = await client.query(
        `SELECT quantity FROM stock_balances WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE`,
        [from_warehouse_id, product_id],
      );
      if (lock.rows.length === 0 || lock.rows[0].quantity < qty) {
        throw {
          status: 409,
          message: "Insufficient stock at source warehouse",
        };
      }
      await client.query(
        `UPDATE stock_balances SET quantity = quantity - $1, updated_at = NOW()
         WHERE warehouse_id = $2 AND product_id = $3`,
        [qty, from_warehouse_id, product_id],
      );
    } else if (type === "TRANSFER") {
      if (!from_warehouse_id || !to_warehouse_id) {
        throw {
          status: 400,
          message:
            "Both from_warehouse_id and to_warehouse_id are required for TRANSFER",
        };
      }
      if (Number(from_warehouse_id) === Number(to_warehouse_id)) {
        throw {
          status: 400,
          message: "Source and destination warehouses must be different",
        };
      }
      await client.query(
        `INSERT INTO stock_balances (warehouse_id, product_id, quantity)
         VALUES ($1, $2, 0)
         ON CONFLICT (warehouse_id, product_id) DO NOTHING`,
        [to_warehouse_id, product_id],
      );
      // Lock both rows in consistent order to prevent deadlocks
      const lockIds = [Number(from_warehouse_id), Number(to_warehouse_id)].sort(
        (a, b) => a - b,
      );
      for (const wid of lockIds) {
        await client.query(
          `SELECT quantity FROM stock_balances WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE`,
          [wid, product_id],
        );
      }
      const source = await client.query(
        `SELECT quantity FROM stock_balances WHERE warehouse_id = $1 AND product_id = $2`,
        [from_warehouse_id, product_id],
      );
      if (source.rows.length === 0 || source.rows[0].quantity < qty) {
        throw { status: 409, message: "Insufficient stock for transfer" };
      }
      await client.query(
        `UPDATE stock_balances SET quantity = quantity - $1, updated_at = NOW()
         WHERE warehouse_id = $2 AND product_id = $3`,
        [qty, from_warehouse_id, product_id],
      );
      await client.query(
        `UPDATE stock_balances SET quantity = quantity + $1, updated_at = NOW()
         WHERE warehouse_id = $2 AND product_id = $3`,
        [qty, to_warehouse_id, product_id],
      );
    } else if (type === "ADJUST") {
      const targetWarehouse = to_warehouse_id || from_warehouse_id;
      if (!targetWarehouse)
        throw {
          status: 400,
          message: "to_warehouse_id is required for ADJUST",
        };
      const lock = await client.query(
        `SELECT quantity FROM stock_balances WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE`,
        [targetWarehouse, product_id],
      );
      const currentQty = lock.rows.length ? lock.rows[0].quantity : 0;
      if (currentQty + qty < 0) {
        throw {
          status: 409,
          message: "Adjustment would result in negative stock",
        };
      }
      await client.query(
        `INSERT INTO stock_balances (warehouse_id, product_id, quantity)
         VALUES ($1, $2, 0)
         ON CONFLICT (warehouse_id, product_id) DO NOTHING`,
        [targetWarehouse, product_id],
      );
      await client.query(
        `UPDATE stock_balances SET quantity = quantity + $1, updated_at = NOW()
         WHERE warehouse_id = $2 AND product_id = $3`,
        [qty, targetWarehouse, product_id],
      );
    }

    // 3. Append to Movements Ledger
    const mov = await client.query(
      `INSERT INTO movements (request_id, payload_hash, type, reason, reference, actor)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, request_id, type, reason, reference, actor, created_at`,
      [request_id, payloadHash, type, reason, reference, req.user.email],
    );

    await client.query(
      `INSERT INTO movement_lines (movement_id, product_id, from_warehouse_id, to_warehouse_id, quantity_change)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        mov.rows[0].id,
        product_id,
        type === "RECEIVE" ? null : from_warehouse_id,
        type === "ISSUE" ? null : to_warehouse_id,
        qty,
      ],
    );

    await client.query("COMMIT");
    res.status(201).json({ movement: mov.rows[0] });
  } catch (err) {
    await client.query("ROLLBACK");
    const status = err.status || 500;
    res.status(status).json({ error: err.message || "Internal server error" });
  } finally {
    client.release();
  }
}

// Unified movement endpoint (used by App.jsx & test.js)
app.post(
  "/api/movements",
  authenticate,
  requireRole("staff", "manager"),
  handleMovement,
);

// Spec contract alias routes
app.post(
  "/api/movements/receive",
  authenticate,
  requireRole("staff", "manager"),
  (req, res) => {
    req.body = { ...req.body, type: "RECEIVE", from_warehouse_id: null };
    return handleMovement(req, res);
  },
);

app.post(
  "/api/movements/issue",
  authenticate,
  requireRole("staff", "manager"),
  (req, res) => {
    req.body = { ...req.body, type: "ISSUE", to_warehouse_id: null };
    return handleMovement(req, res);
  },
);

app.post(
  "/api/movements/transfer",
  authenticate,
  requireRole("staff", "manager"),
  (req, res) => {
    req.body = { ...req.body, type: "TRANSFER" };
    return handleMovement(req, res);
  },
);

app.post(
  "/api/movements/adjust",
  authenticate,
  requireRole("manager"),
  (req, res) => {
    req.body = { ...req.body, type: "ADJUST" };
    return handleMovement(req, res);
  },
);

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Inventory Ledger API running on http://localhost:${PORT}`);
});
