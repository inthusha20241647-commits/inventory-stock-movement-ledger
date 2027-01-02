# SE-05: Inventory & Stock Movement Ledger

A full-stack, append-only Inventory & Stock Movement Ledger built with **React (Vite)**, **Node.js (Express)**, and **PostgreSQL**. Supports atomic multi-warehouse transfers, idempotent movement requests, row-level concurrency locking (`SELECT ... FOR UPDATE`), role-based access control (`staff`, `manager`, `readonly`), CSV export, filtering, pagination, and real-time ledger reconciliation.

---

## 1. Tech Stack & Dependency Versions

- **Node.js:** v20.19+ or v22.12+ (recommended v20 LTS; uses built-in `fetch` for automated tests)
- **PostgreSQL:** v14+
- **Backend (`backend/package.json`):**
  - `express` `^5.3.0`
  - `pg` `^8.23.1`
  - `cors` `^2.8.6`
  - `bcryptjs` `^3.0.3`
  - `jsonwebtoken` `^9.0.3`
  - `dotenv` `^18.0.8`
- **Frontend (`frontend/package.json`):**
  - `react` `^19.3.1`
  - `react-dom` `^19.3.1`
  - `axios` `^1.23.0`
  - `vite` `^8.4.5`

---

## 2. Environment Setup & Running Locally

### Step 1: Clone the Repository

```bash
git clone https://github.com/inthusha20241647-commits/inventory-stock-movement-ledger.git
cd inventory-stock-movement-ledger
```

### Step 2: Configure the Database & Environment Variables

Create a PostgreSQL database named `inventory_ledger` and create `backend/.env`:

```env
PORT=5000
DB_HOST=localhost
DB_PORT=5432
DB_NAME=inventory_ledger
DB_USER=postgres
DB_PASSWORD=your_postgres_password
JWT_SECRET=your_super_secret_jwt_key
```

### Step 3: Install Dependencies & Start the Backend

```bash
cd backend
npm install
psql -U postgres -d inventory_ledger -f db/schema.sql
psql -U postgres -d inventory_ledger -f db/seed.sql
node src/server.js
```

Backend runs at **`http://localhost:5000`**.

### Step 4: Install Dependencies & Start the Frontend

Open a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Frontend runs at **`http://localhost:5173`**.

---

## 3. Sample Credentials

Use these seeded accounts to test each role's permissions:

| Role          | Email               | Password      | Permissions                                            |
| :------------ | :------------------ | :------------ | :----------------------------------------------------- |
| **Manager**   | `manager@shop.com`  | `password123` | View, Export CSV, Receive, Issue, Transfer, **Adjust** |
| **Staff**     | `staff@shop.com`    | `password123` | View, Export CSV, Receive, Issue, Transfer             |
| **Read-Only** | `readonly@shop.com` | `password123` | View & Export CSV only                                 |

_(You can also register additional test users via the UI Register toggle or `POST /api/auth/register`.)_

---

## 4. Test & Reset Commands

### Run Automated Specification Tests

Ensure the backend server (`node src/server.js`) is running first, then in another terminal:

```bash
cd backend
node test-api.js
```

This runs checks for JWT Authentication, Idempotency (`request_id`), Negative Stock Prevention, Concurrent `ISSUE` locking, and Reconciliation (`difference === 0`).

### Reset Database to Clean Seeded State

To clear all test movements and restore initial stock balances:

```bash
psql -U postgres -d inventory_ledger -c "TRUNCATE TABLE movement_lines, movements, stock_balances, products, warehouses, users RESTART IDENTITY CASCADE;"
psql -U postgres -d inventory_ledger -f backend/db/seed.sql
```

---

## 5. ER Diagram

```mermaid
erDiagram
    USERS {
        int id PK
        string email UK
        string password_hash
        string role "staff, manager, readonly"
        datetime created_at
    }
    PRODUCT {
        int id PK
        string sku UK "Unique product code"
        string name
        string unit "pcs, kg, box"
        int low_stock_threshold
        datetime created_at
    }
    WAREHOUSE {
        int id PK
        string code UK "WH-A, WH-B"
        string name
        string location
    }
    STOCK_BALANCE {
        int id PK
        int warehouse_id FK "Unique with product_id"
        int product_id FK
        int quantity "CHECK >= 0"
        datetime updated_at
    }
    MOVEMENT {
        int id PK
        string request_id UK "Idempotency key"
        string payload_hash "Detects payload reuse"
        string type "OPENING, RECEIVE, ISSUE, TRANSFER, ADJUST"
        string reason
        string reference "Invoice or PO"
        string actor "User email/id"
        datetime created_at
    }
    MOVEMENT_LINE {
        int id PK
        int movement_id FK
        int product_id FK
        int from_warehouse_id FK "Nullable for RECEIVE/ADJUST"
        int to_warehouse_id FK "Nullable for ISSUE"
        int quantity_change "Signed int (+/-)"
    }

    PRODUCT ||--o{ STOCK_BALANCE : "tracked in"
    PRODUCT ||--o{ MOVEMENT_LINE : "referenced in"
    WAREHOUSE ||--o{ STOCK_BALANCE : "holds"
    WAREHOUSE ||--o{ MOVEMENT_LINE : "source (from)"
    WAREHOUSE ||--o{ MOVEMENT_LINE : "destination (to)"
    MOVEMENT ||--|{ MOVEMENT_LINE : "contains"
```

---

## 6. Permission Matrix

| Action / Endpoint                                                                       | `readonly` | `staff` | `manager` | Notes                                            |
| :-------------------------------------------------------------------------------------- | :--------: | :-----: | :-------: | :----------------------------------------------- |
| **View stock balances & low-stock flags** (`GET /api/stock`, `GET /api/stock-balances`) |     ✅     |   ✅    |    ✅     | Available to all authenticated users             |
| **Export displayed stock to CSV** (UI)                                                  |     ✅     |   ✅    |    ✅     | Client-side export from filtered view            |
| **View movement ledger history** (`GET /api/movements`)                                 |     ✅     |   ✅    |    ✅     | Append-only audit log                            |
| **Verify reconciliation** (`GET /api/reconcile`)                                        |     ✅     |   ✅    |    ✅     | Checks `current_balance === ledger_sum`          |
| **Receive stock** (`POST /api/movements/receive`)                                       |     ❌     |   ✅    |    ✅     | Positive integer qty; `from_warehouse_id = null` |
| **Issue stock** (`POST /api/movements/issue`)                                           |     ❌     |   ✅    |    ✅     | Positive integer qty; prevents negative stock    |
| **Transfer stock** (`POST /api/movements/transfer`)                                     |     ❌     |   ✅    |    ✅     | Atomic update across two distinct warehouses     |
| **Adjust stock** (`POST /api/movements/adjust`)                                         |     ❌     |   ❌    |    ✅     | Manager only; requires reason; `403` for others  |
| **Edit or delete committed ledger entries**                                             |     ❌     |   ❌    |    ❌     | Strictly forbidden (append-only ledger)          |

---

## 7. API Documentation

**Base URL:** `http://localhost:5000/api`  
**Authentication:** All endpoints except `/auth/register`, `/auth/login`, and `/health` require the header:  
`Authorization: Bearer <JWT_TOKEN>`

### 7.1 Endpoint Mapping Summary

| Spec Contract Endpoint       | Backend Route                                              | Allowed Roles      |
| :--------------------------- | :--------------------------------------------------------- | :----------------- |
| `POST /movements/receive`    | `POST /api/movements/receive` (forces `type: 'RECEIVE'`)   | `staff`, `manager` |
| `POST /movements/issue`      | `POST /api/movements/issue` (forces `type: 'ISSUE'`)       | `staff`, `manager` |
| `POST /movements/transfer`   | `POST /api/movements/transfer` (forces `type: 'TRANSFER'`) | `staff`, `manager` |
| `POST /movements/adjust`     | `POST /api/movements/adjust` (forces `type: 'ADJUST'`)     | `manager` only     |
| `GET /stock?warehouse=&sku=` | `GET /api/stock` (filters by `w.code` & `p.sku`)           | All authenticated  |
| `GET /movements`             | `GET /api/movements`                                       | All authenticated  |
| _(Unified bonus)_            | `POST /api/movements` & `GET /api/stock-balances`          | Same as above      |

### 7.2 Authentication

#### `POST /api/auth/login`

- **Access:** Public
- **Request:**
  ```json
  {
    "email": "manager@shop.com",
    "password": "password123"
  }
  ```
- **Response (`200 OK`):**
  ```json
  {
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "user": { "id": 1, "email": "manager@shop.com", "role": "manager" }
  }
  ```

### 7.3 Stock & Read Endpoints

#### `GET /api/stock?warehouse=WH-A&sku=PHONE-A55-BLK`

- **Access:** All authenticated roles (`readonly`, `staff`, `manager`)
- **Response (`200 OK`):**
  ```json
  [
    {
      "id": 1,
      "warehouse_id": 1,
      "warehouse_code": "WH-A",
      "warehouse_name": "Main Warehouse",
      "product_id": 1,
      "sku": "PHONE-A55-BLK",
      "product_name": "Wireless Mouse",
      "unit": "pcs",
      "low_stock_threshold": 5,
      "quantity": 10,
      "updated_at": "2026-12-28T03:00:00.000Z",
      "is_low_stock": false
    }
  ]
  ```

#### `GET /api/movements`

- **Access:** All authenticated roles
- **Response (`200 OK`):**
  ```json
  [
    {
      "id": 12,
      "request_id": "req-1735350000-ab12cd",
      "type": "TRANSFER",
      "reason": "Restock branch B",
      "reference": "TRF-1004",
      "actor": "staff@shop.com",
      "created_at": "2026-12-28T03:15:00.000Z",
      "lines": [
        {
          "product_id": 1,
          "sku": "PHONE-A55-BLK",
          "from_warehouse_id": 1,
          "to_warehouse_id": 2,
          "quantity_change": 4
        }
      ]
    }
  ]
  ```

#### `GET /api/reconcile`

- **Access:** All authenticated roles
- **Response (`200 OK`):**
  ```json
  [
    {
      "warehouse_id": 1,
      "warehouse_code": "WH-A",
      "product_id": 1,
      "sku": "PHONE-A55-BLK",
      "current_balance": 10,
      "ledger_balance": 10,
      "difference": 0
    }
  ]
  ```

### 7.4 Ledger Movement Endpoints (Atomic & Idempotent)

#### `POST /api/movements/receive`

- **Access:** `staff`, `manager`
- **Request:**
  ```json
  {
    "request_id": "req-recv-001",
    "product_id": 1,
    "to_warehouse_id": 1,
    "quantity": 5,
    "reason": "Supplier delivery",
    "reference": "PO-1001"
  }
  ```

#### `POST /api/movements/issue`

- **Access:** `staff`, `manager`
- **Request:**
  ```json
  {
    "request_id": "req-issue-001",
    "product_id": 1,
    "from_warehouse_id": 1,
    "quantity": 2,
    "reason": "Customer order",
    "reference": "SO-2001"
  }
  ```

#### `POST /api/movements/transfer`

- **Access:** `staff`, `manager`
- **Request:**
  ```json
  {
    "request_id": "req-trf-001",
    "product_id": 1,
    "from_warehouse_id": 1,
    "to_warehouse_id": 2,
    "quantity": 4,
    "reason": "Rebalance inventory",
    "reference": "TRF-3001"
  }
  ```

#### `POST /api/movements/adjust`

- **Access:** `manager` only (`403 Forbidden` for `staff` / `readonly`)
- **Request:**
  ```json
  {
    "request_id": "req-adj-001",
    "product_id": 1,
    "to_warehouse_id": 1,
    "quantity": -1,
    "reason": "Damaged unit write-off",
    "reference": "ADJ-4001"
  }
  ```

#### Common Movement Responses

- **Created (`201 Created`):**
  ```json
  {
    "movement": {
      "id": 15,
      "request_id": "req-recv-001",
      "type": "RECEIVE",
      "reason": "Supplier delivery",
      "reference": "PO-1001",
      "actor": "staff@shop.com",
      "created_at": "2026-12-28T03:20:00.000Z"
    }
  }
  ```
- **Idempotent Retry (`200 OK`):**
  ```json
  {
    "idempotent": true,
    "message": "Duplicate request ignored; returning original movement",
    "movement": { "id": 15, "request_id": "req-recv-001", "type": "RECEIVE" }
  }
  ```
- **Validation / Conflict / Auth Errors (`400`, `403`, `409`):**
  ```json
  { "error": "Insufficient stock at source warehouse" }
  ```
  ```json
  { "error": "request_id already used with a different payload" }
  ```
  ```json
  { "error": "Forbidden: requires one of roles [manager]" }
  ```

---

## 8. Transaction Strategy & Ledger Reconciliation Example

### Transaction Strategy & Concurrency Control

All stock movements (`RECEIVE`, `ISSUE`, `TRANSFER`, `ADJUST`) execute inside a single PostgreSQL transaction in `server.js`:

1. **`BEGIN`:** Starts an isolated database transaction on a dedicated client connection (`pool.connect()`).
2. **Idempotency Check:** Queries `movements` by `request_id`:
   - Matching `payload_hash` → `ROLLBACK`, returns `200 OK` (`idempotent: true`) with the original movement.
   - Different `payload_hash` → `ROLLBACK`, returns `409 Conflict`.
3. **Row-Level Locking (`SELECT ... FOR UPDATE`):**
   - Locks affected row(s) in `stock_balances` before reading/updating so concurrent requests cannot read a stale balance.
   - For `TRANSFER`, locks both warehouses in sorted numeric order (`sort((a, b) => a - b)`) to prevent deadlocks.
   - Insufficient stock (or adjustment resulting in `< 0`) throws `409 Conflict`.
4. **Atomic Update & Append-Only Insert:** Updates `stock_balances` and inserts immutable records into `movements` and `movement_lines`.
5. **`COMMIT` / `ROLLBACK`:** Commits all changes together on success, or rolls back completely on any error so no partial ledger entry remains. `client.release()` runs in `finally`.

### Ledger Reconciliation Example

For `PHONE-A55-BLK` (initial stock: **10** at `WH-A`, **3** at `WH-B`):

| Step   | Action                                               |  `WH-A` Delta  | `WH-B` Delta | `WH-A` Balance | `WH-B` Balance |
| :----- | :--------------------------------------------------- | :------------: | :----------: | :------------: | :------------: |
| **1**  | Opening balance (`OPENING`)                          |      +10       |      +3      |       10       |       3        |
| **2**  | Transfer `4` (`WH-A` → `WH-B`)                       |       -4       |      +4      |       6        |       7        |
| **3**  | Issue `2` from `WH-A`                                |       -2       |      0       |       4        |       7        |
| **4a** | Competing Issue #1: `3` from `WH-A` (`201 Created`)  |       -3       |      0       |     **1**      |     **7**      |
| **4b** | Competing Issue #2: `3` from `WH-A` (`409 Conflict`) | 0 _(rejected)_ |      0       |     **1**      |     **7**      |

**Sample `GET /api/reconcile` output:**

```json
[
  {
    "warehouse_id": 1,
    "warehouse_code": "WH-A",
    "product_id": 1,
    "sku": "PHONE-A55-BLK",
    "current_balance": 1,
    "ledger_balance": 1,
    "difference": 0
  },
  {
    "warehouse_id": 2,
    "warehouse_code": "WH-B",
    "product_id": 1,
    "sku": "PHONE-A55-BLK",
    "current_balance": 7,
    "ledger_balance": 7,
    "difference": 0
  }
]
```

---

## 9. Requirement-to-Test Mapping & Test Evidence

| Test ID  | Requirement / Acceptance Criterion                                   | Preconditions                                         | Action / Input                                                                 | Expected Result                                                                        | Actual Result                                                                                                                                    | Pass / Fail |
| :------- | :------------------------------------------------------------------- | :---------------------------------------------------- | :----------------------------------------------------------------------------- | :------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------- | :---------- |
| **T-01** | Authentication (JWT Login)                                           | Seeded user `manager@shop.com` / `password123` exists | `POST /api/auth/login` with valid credentials                                  | Returns `200 OK` with JWT `token` and user object                                      | _[Run `node test-api.js` → PASS [1/5]: Authentication (JWT login)]_                                                                              | **PASS**    |
| **T-02** | Repeated movement ID returns original result without double-counting | Valid JWT token; product `1`, warehouse `1` exists    | Send `POST /api/movements` (`RECEIVE`, qty `2`) twice with same `request_id`   | 1st call `201 Created`; 2nd `200 OK` with `idempotent: true` and no duplicate stock    | _[Run `node test-api.js` → PASS [2/5]: Idempotency (no double stock entry)]_                                                                     | **PASS**    |
| **T-03** | Prevent negative stock on issue                                      | Valid JWT token; current stock < `999999`             | `POST /api/movements` (`ISSUE`, qty `999999`)                                  | Rejected with `409 Conflict` (`Insufficient stock`); no ledger entry or balance change | _[Run `node test-api.js` → PASS [3/5]: No Negative Stock enforcement]_                                                                           | **PASS**    |
| **T-04** | Concurrent issues exceeding stock cannot both succeed                | Valid JWT token; warehouse `1`, product `1`           | Send 2 simultaneous `POST /api/movements` (`ISSUE`, qty `3`) via `Promise.all` | Stock balance never goes below `0`; rejected request leaves no partial ledger change   | _[Concurrency statuses: [201, 409]; PASS [4/5]]_                                                                                                 | **PASS**    |
| **T-05** | Reconciliation: balance equals opening + signed ledger movements     | Valid JWT token; movements recorded                   | `GET /api/reconcile`                                                           | Every row returns `difference === 0`                                                   | _[PASS [5/5]: Reconciliation (all differences === 0)]_                                                                                           | **PASS**    |
| **T-06** | Transfer decreases source & increases destination by same amount     | Valid JWT token; sufficient stock at `WH-A`           | `POST /api/movements/transfer` (`WH-A` → `WH-B`, qty `4`)                      | `WH-A` decreases by `4`, `WH-B` increases by `4`; total stock unchanged                | [WH-A 21 → 17, WH-B 8 → 12; total stock unchanged (29)]\*                                                                                        | **PASS**    |
| **T-07** | Unauthorized adjustment refused (`staff` / `readonly`)               | Logged in as `staff` or `readonly` user               | `POST /api/movements/adjust`                                                   | Rejected with `403 Forbidden`; `ADJUST` tab hidden in UI                               | _[Logged in as a staff user: RECEIVE, ISSUE and TRANSFER tabs are visible and the ADJUST tab is hidden.]_                                        | **PASS**    |
| **T-08** | CSV export balances reconcile to movement history                    | Logged in; stock balances displayed                   | Click **Export CSV** on Current Stock Balances table                           | Downloaded CSV quantities match displayed balances and `GET /api/reconcile`            | _[Exported CSV (10 rows) matches the on-screen balances: PHONE-A55-BLK WH-A 9, WH-B 20. Verify Reconciliation shows difference 0 for all rows.]_ | **PASS**    |

---

## 10. Assumptions

- **Integer quantities only:** All SKUs are tracked as whole integer units (`pcs`, `kg`, `box`); fractional quantities are rejected.
- **Append-only ledger:** Committed rows in `movements` and `movement_lines` are never updated or deleted. Corrections are made exclusively via a manager-only `ADJUST` movement.
- **Client-side filtering/pagination/CSV:** Stock balance and movement ledger filtering, pagination (5 rows/page), and CSV export are performed client-side over the records returned by the API.
- **Single-line movements via UI:** The backend schema supports multi-line movements (`movement_lines`), while the web form submits one product line per movement transaction.

---

## 11. Known Limitations

- **Ledger fetch cap:** `GET /api/movements` currently returns the most recent `100` movements (`LIMIT 100`). For large production histories, server-side pagination/date filtering should be added.
- **No refresh tokens:** JWT tokens expire after `24h`; users must log in again after expiry.
- **Local CORS & HTTP:** Configured for local development (`http://localhost:5000` / `5173`) without HTTPS or production rate limiting.

---

## 12. AI Usage Disclosure

AI assistance (Gemini) was used during development to:

- Help structure the updated React frontend components (`App.jsx`, `App.css`) for movement tabs, filters, pagination, and client-side CSV export.
- Add the SE-05 specification alias routes (`POST /api/movements/receive`, `/issue`, `/transfer`, `/adjust`, and `GET /api/stock`) to `server.js` alongside the existing unified handler.
- Review and format documentation (`README.md`, API documentation, Permission Matrix, Transaction Strategy, and Requirement-to-Test Mapping table).

All code, database transactions, and automated tests were reviewed, executed, and verified locally.
