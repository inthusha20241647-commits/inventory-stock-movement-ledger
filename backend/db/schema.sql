-- Drop tables in reverse order if resetting
DROP TABLE IF EXISTS movement_lines;
DROP TABLE IF EXISTS movements;
DROP TABLE IF EXISTS stock_balances;
DROP TABLE IF EXISTS warehouses;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS users;

-- 1. Users (for Auth & RBAC)
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    email VARCHAR(150) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL CHECK (role IN ('staff', 'manager', 'readonly')),
    created_at TIMESTAMP DEFAULT NOW()
);

-- 2. Products
CREATE TABLE products (
    id SERIAL PRIMARY KEY,
    sku VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(150) NOT NULL,
    unit VARCHAR(20) NOT NULL,
    low_stock_threshold INT NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
    created_at TIMESTAMP DEFAULT NOW()
);

-- 3. Warehouses
CREATE TABLE warehouses (
    id SERIAL PRIMARY KEY,
    code VARCHAR(20) UNIQUE NOT NULL,
    name VARCHAR(100) NOT NULL,
    location VARCHAR(255) NOT NULL
);

-- 4. Current Stock Balances
CREATE TABLE stock_balances (
    id SERIAL PRIMARY KEY,
    warehouse_id INT NOT NULL REFERENCES warehouses(id),
    product_id INT NOT NULL REFERENCES products(id),
    quantity INT NOT NULL CHECK (quantity >= 0),
    updated_at TIMESTAMP DEFAULT NOW(),
    UNIQUE (warehouse_id, product_id)
);

-- 5. Movements (Append-Only Ledger Header)
CREATE TABLE movements (
    id SERIAL PRIMARY KEY,
    request_id VARCHAR(64) UNIQUE NOT NULL,
    payload_hash VARCHAR(64) NOT NULL,
    type VARCHAR(20) NOT NULL CHECK (type IN ('OPENING', 'RECEIVE', 'ISSUE', 'TRANSFER', 'ADJUST')),
    reason TEXT NOT NULL,
    reference VARCHAR(100) NOT NULL,
    actor VARCHAR(150) NOT NULL,
    created_at TIMESTAMP DEFAULT NOW()
);

-- 6. Movement Lines (Signed quantities)
CREATE TABLE movement_lines (
    id SERIAL PRIMARY KEY,
    movement_id INT NOT NULL REFERENCES movements(id),
    product_id INT NOT NULL REFERENCES products(id),
    from_warehouse_id INT REFERENCES warehouses(id),
    to_warehouse_id INT REFERENCES warehouses(id),
    quantity_change INT NOT NULL
);

-- Helpful indexes for fast filtering
CREATE INDEX idx_movements_created_at ON movements(created_at DESC);
CREATE INDEX idx_movement_lines_product ON movement_lines(product_id);