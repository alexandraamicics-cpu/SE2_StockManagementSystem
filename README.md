# 1800Soles: Stock Management System

[Protected preview](https://soles-stock-management-rgup5ujw9-alexandraamicics-cpu.vercel.app/) · [Vercel project](https://vercel.com/alexandraamicics-cpu/soles-stock-management)

This branch adapts [the original 1800Soles project](https://github.com/gianerapisura-pn/SE2_StockManagementSystem) for Vercel. The static build copies the frontend and images to public. The Express function serves /api routes. Set DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD and SESSION_SECRET in the preview environment. Initialize the MySQL-compatible database before deploying. The first registration creates the administrator. Keep the deployment protected. Configure SMTP separately for password recovery.

A full-stack stock management system for 1800Soles built with Node.js, Express, MySQL, and vanilla HTML/CSS/JavaScript.

## Tech

- Frontend: Vanilla HTML/CSS/JS, Chart.js (CDN), Font Awesome, Google Fonts (Poppins)
- Backend: Node.js, Express.js, express-session with MySQL store, bcrypt, Nodemailer
- Database: MySQL. The database name is read from `DB_NAME` in `.env`.

## Setup

1. Install the runtime requirements:

   - Node.js 24 LTS or newer
   - MySQL 8.x

2. Create a local `.env` file from the template:

   ```bash
   cp .env.example .env
   ```

   Set your own `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_PORT`, `DB_NAME`, `SESSION_SECRET`, `APP_BASE_URL`, `FRONTEND_ORIGIN`, and SMTP values. Do not commit `.env`.

   `DB_NAME` may contain only letters, numbers, and underscores. This avoids unsafe database-name interpolation during setup.

3. Install dependencies:

   ```bash
   npm install
   ```

4. Create or update the database schema:

   ```bash
   npm run db:init
   ```

   This creates the configured database if needed and applies `database/schema.sql`. It does not delete existing data and does not seed demo inventory automatically.

5. Optional: load demo inventory data for local testing:

   ```bash
   npm run db:seed-demo
   ```

   The demo seed is non-destructive. It inserts missing sample brands, items, and pairs without resetting users, sessions, passwords, or activity logs.

6. Run the server:

   ```bash
   npm start
   ```

   The server runs on `http://localhost:4000` by default.

7. For development with auto-restart:

   ```bash
   npm run dev
   ```

## Scripts

- `npm start` - start Express.
- `npm run dev` - start Express with nodemon.
- `npm run db:init` - create or update the configured database schema.
- `npm run db:migrate` - same migration command used by `db:init`.
- `npm run db:seed-demo` - insert demo stock data without deleting existing data.
- `npm run db:reset-demo` - reset and reseed only a database whose name clearly contains `demo`, `test`, `sample`, or `sandbox`; requires `DEMO_RESET_CONFIRM=RESET_DEMO`.
- `npm test` - run Node test suite.

## Notes

- Auth uses server-side sessions stored in MySQL.
- Passwords are hashed with bcrypt.
- `SESSION_SECRET` is required in `.env`; the server will not start with a missing session secret.
- CORS is restricted to `FRONTEND_ORIGIN` or `APP_BASE_URL`.
- Inventory status auto-updates based on target quantity. Items at or below 25% of target quantity are classified as Waiting Stock.
- The system uses a simplified stock model: active items are shown as either In Stock or Waiting Stock. Zero available stock is also shown as Waiting Stock because it requires restocking.
- All inventory actions log into `activity_log` for activity and analytics views.
- Password reset emails require SMTP settings in `.env`.
