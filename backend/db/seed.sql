-- Warehouses
INSERT INTO warehouses (code, name, location) VALUES
  ('WH-A', 'Warehouse A', 'Colombo'),
  ('WH-B', 'Warehouse B', 'Kandy');

-- 5 SKUs
INSERT INTO products (sku, name, unit, low_stock_threshold) VALUES
  ('PHONE-A55-BLK', 'Samsung Galaxy A55 Black', 'pcs', 5),
  ('LAPTOP-PRO-14', 'ProBook Laptop 14"', 'pcs', 3),
  ('MOUSE-WL-01',   'Wireless Optical Mouse', 'pcs', 10),
  ('KB-MECH-87',    'Mechanical Keyboard TKL', 'pcs', 5),
  ('CABLE-USBC-2M', 'USB-C Fast Cable 2m', 'pcs', 15);

-- Opening Stock Movements (Primary test SKU: 10 at A, 3 at B)
INSERT INTO movements (request_id, payload_hash, type, reason, reference, actor) VALUES
  ('seed-open-wh-a-phone', 'seed-hash-1', 'OPENING', 'Initial seeded stock', 'INIT-001', 'system@shop.com'),
  ('seed-open-wh-b-phone', 'seed-hash-2', 'OPENING', 'Initial seeded stock', 'INIT-002', 'system@shop.com');

INSERT INTO movement_lines (movement_id, product_id, from_warehouse_id, to_warehouse_id, quantity_change) VALUES
  (1, 1, NULL, 1, 10),
  (2, 1, NULL, 2, 3);

-- Matching Stock Balances
INSERT INTO stock_balances (warehouse_id, product_id, quantity) VALUES
  (1, 1, 10),
  (2, 1, 3),
  (1, 2, 0), (2, 2, 0),
  (1, 3, 0), (2, 3, 0),
  (1, 4, 0), (2, 4, 0),
  (1, 5, 0), (2, 5, 0);


-- Users (password for all: password123)
INSERT INTO users (email, password_hash, role) VALUES
  ('manager@shop.com', '$2b$10$PINUtyg86tl1QeOXW10Qw.90rRPg07BIKoVKBgTVIRAvuAAXdxRGG', 'manager'),
  ('staff@shop.com', '$2b$10$PINUtyg86tl1QeOXW10Qw.90rRPg07BIKoVKBgTVIRAvuAAXdxRGG', 'staff'),
  ('readonly@shop.com', '$2b$10$PINUtyg86tl1QeOXW10Qw.90rRPg07BIKoVKBgTVIRAvuAAXdxRGG', 'readonly');