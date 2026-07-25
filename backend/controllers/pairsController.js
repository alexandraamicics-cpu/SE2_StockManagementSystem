const pool = require('../db');
const { logActivity } = require('../utils/logger');
const { recomputeItemStatus, isWaitingStock } = require('../utils/status');

function normalizeGender(gender) {
  const value = String(gender || '').trim().toUpperCase();
  if (value === 'MALE' || value === 'M') return 'Male';
  if (value === 'FEMALE' || value === 'F') return 'Female';
  return null;
}

function formatSizeGender(usSize, gender) {
  const size = String(usSize || '').trim();
  const g = String(gender || '').trim();
  return [size, g].filter(Boolean).join(' ');
}

async function nextPairCode(db = pool) {
  const [[row]] = await db.query(
    `SELECT pair_code
     FROM pairs
     WHERE pair_code REGEXP '^P-[0-9]+$'
     ORDER BY CAST(SUBSTRING(pair_code, 3) AS UNSIGNED) DESC
     LIMIT 1`
  );

  if (!row || !row.pair_code) return 'P-001';

  const current = Number.parseInt(String(row.pair_code).slice(2), 10);
  const next = Number.isFinite(current) ? current + 1 : 1;
  return `P-${String(next).padStart(3, '0')}`;
}

function parseMoney(value, { allowZero = false } = {}) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  if (!allowZero && num === 0) return null;
  return num;
}

async function ensureActiveItem(itemId) {
  const [[item]] = await pool.query(
    `SELECT item_id, item_name, item_status
     FROM items
     WHERE item_id = ? AND is_deleted = 0`,
    [itemId]
  );

  if (!item) {
    return { ok: false, status: 404, error: 'Item not found' };
  }

  if (item.item_status !== 'ACTIVE') {
    return { ok: false, status: 400, error: 'Archived item cannot be modified.' };
  }

  return { ok: true, item };
}

async function logWaitingStockIfNeeded(userId, itemId, itemName, statusInfo, db = pool) {
  if (!statusInfo || !statusInfo.changed || statusInfo.status !== 'WAITING_STOCK') return;

  await logActivity({
    user_id: userId,
    action_type: 'WAITING_STOCK',
    item_id: itemId,
    quantity: Number.isFinite(Number(statusInfo.available)) ? Math.floor(Number(statusInfo.available)) : null,
    description: `Item moved to waiting stock (${itemName || `Item #${itemId}`})`
  }, db);
}

async function getPairsByItem(req, res) {
  const { itemId } = req.params;
  try {
    const [pairs] = await pool.query(
      `SELECT pair_id, pair_code, us_size, gender, pair_condition, cost_price, selling_price, remarks, status, sold_at, sold_price
       FROM pairs
       WHERE item_id = ? AND is_deleted = 0`,
      [itemId]
    );
    return res.json({ pairs });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Failed to fetch pairs' });
  }
}

async function createPair(req, res) {
  const { itemId } = req.params;
  const { us_size, gender, pair_condition, cost_price, selling_price, remarks } = req.body;
  const normalizedGender = normalizeGender(gender);
  const normalizedRemarks = String(remarks || '').trim() || null;
  const parsedCost = parseMoney(cost_price, { allowZero: true });
  const parsedSelling = parseMoney(selling_price);

  if (!us_size || !normalizedGender || !pair_condition || parsedCost === null || parsedSelling === null) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[item]] = await conn.query(
      `SELECT item_id, item_name, item_status
       FROM items
       WHERE item_id = ? AND is_deleted = 0
       FOR UPDATE`,
      [itemId]
    );

    if (!item) {
      await conn.rollback();
      return res.status(404).json({ error: 'Item not found' });
    }
    if (item.item_status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(400).json({ error: 'Archived item cannot be modified.' });
    }

    let code;
    let result;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      code = await nextPairCode(conn);
      try {
        [result] = await conn.query(
          `INSERT INTO pairs (pair_code, item_id, us_size, gender, pair_condition, cost_price, selling_price, remarks)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [code, itemId, String(us_size).trim(), normalizedGender, pair_condition, parsedCost, parsedSelling, normalizedRemarks]
        );
        break;
      } catch (err) {
        if (err.code !== 'ER_DUP_ENTRY' || attempt === 2) throw err;
      }
    }

    await conn.query(
      `UPDATE items SET last_movement_type = 'STOCK_IN', last_movement_at = NOW() WHERE item_id = ?`,
      [itemId]
    );

    const statusInfo = await recomputeItemStatus(itemId, conn);

    await logActivity({
      user_id: req.session.user.user_id,
      action_type: 'STOCK_IN',
      item_id: itemId,
      pair_id: result.insertId,
      quantity: 1,
      description: `Stocked in new pair (${formatSizeGender(us_size, normalizedGender)})`
    }, conn);

    await conn.commit();
    return res.json({ pair_id: result.insertId, pair_code: code, status: statusInfo?.status });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    return res.status(500).json({ error: 'Failed to add pair' });
  } finally {
    conn.release();
  }
}

async function updatePair(req, res) {
  const { pairId } = req.params;
  const { us_size, gender, pair_condition, cost_price, selling_price, remarks } = req.body;
  const normalizedGender = normalizeGender(gender);
  const normalizedRemarks = String(remarks || '').trim() || null;
  const parsedCost = parseMoney(cost_price, { allowZero: true });
  const parsedSelling = parseMoney(selling_price);

  if (!us_size || !normalizedGender || !pair_condition || parsedCost === null || parsedSelling === null) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[pair]] = await conn.query(
      `SELECT p.item_id, i.item_status
       FROM pairs p
       JOIN items i ON p.item_id = i.item_id
       WHERE p.pair_id = ? AND p.is_deleted = 0 AND i.is_deleted = 0
       FOR UPDATE`,
      [pairId]
    );

    if (!pair) {
      await conn.rollback();
      return res.status(404).json({ error: 'Pair not found' });
    }
    if (pair.item_status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(400).json({ error: 'Archived item cannot be modified.' });
    }

    await conn.query(
      `UPDATE pairs
       SET us_size = ?, gender = ?, pair_condition = ?, cost_price = ?, selling_price = ?, remarks = ?, updated_at = NOW()
       WHERE pair_id = ? AND is_deleted = 0`,
      [String(us_size).trim(), normalizedGender, pair_condition, parsedCost, parsedSelling, normalizedRemarks, pairId]
    );

    await conn.query(
      `UPDATE items SET last_movement_type = 'EDITED', last_movement_at = NOW() WHERE item_id = ?`,
      [pair.item_id]
    );
    await recomputeItemStatus(pair.item_id, conn);

    await logActivity({
      user_id: req.session.user.user_id,
      action_type: 'EDIT_PAIR',
      pair_id: pairId,
      item_id: pair.item_id,
      description: `Edited pair details (${formatSizeGender(us_size, normalizedGender)})`
    }, conn);

    await conn.commit();
    return res.json({ message: 'Pair updated' });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    return res.status(500).json({ error: 'Failed to edit pair' });
  } finally {
    conn.release();
  }
}

async function markPairSold(req, res) {
  const { pairId } = req.params;
  const { sold_price } = req.body;
  const parsedSoldPrice = sold_price === undefined || sold_price === null || sold_price === ''
    ? null
    : parseMoney(sold_price);

  if (sold_price !== undefined && sold_price !== null && sold_price !== '' && parsedSoldPrice === null) {
    return res.status(400).json({ error: 'Sold price must be a valid amount.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[pair]] = await conn.query(
      `SELECT p.*, i.item_id, i.status AS item_status_label, i.item_name, i.target_qty, i.item_status
       FROM pairs p
       JOIN items i ON p.item_id = i.item_id
       WHERE p.pair_id = ? AND p.is_deleted = 0 AND i.is_deleted = 0
       FOR UPDATE`,
      [pairId]
    );

    if (!pair) {
      await conn.rollback();
      return res.status(404).json({ error: 'Pair not found' });
    }
    if (pair.item_status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(400).json({ error: 'Archived item cannot be sold.' });
    }
    if (pair.status === 'SOLD') {
      await conn.rollback();
      return res.status(409).json({ error: 'Pair is already marked as sold.' });
    }

    await conn.query(
      `SELECT pair_id
       FROM pairs
       WHERE item_id = ? AND is_deleted = 0
       FOR UPDATE`,
      [pair.item_id]
    );

    const [[countRow]] = await conn.query(
      `SELECT
         SUM(CASE WHEN status = 'AVAILABLE' AND is_deleted = 0 THEN 1 ELSE 0 END) AS available_count,
         SUM(CASE WHEN is_deleted = 0 THEN 1 ELSE 0 END) AS total_count
       FROM pairs
       WHERE item_id = ?
       FOR UPDATE`,
      [pair.item_id]
    );

    const availableCount = Number(countRow.available_count || 0);
    const waiting = isWaitingStock(availableCount, pair.target_qty);

    if (waiting) {
      await conn.rollback();
      return res.status(400).json({ error: 'This item is in Waiting Stock and cannot be sold yet until restocked.' });
    }

    const priceToUse = parsedSoldPrice || pair.selling_price;

    const [saleResult] = await conn.query(
      `UPDATE pairs
       SET status = 'SOLD', sold_at = NOW(), sold_price = ?
       WHERE pair_id = ? AND status = 'AVAILABLE' AND is_deleted = 0`,
      [priceToUse, pairId]
    );
    if (!saleResult.affectedRows) {
      await conn.rollback();
      return res.status(409).json({ error: 'Pair is already marked as sold.' });
    }

    await conn.query(
      `UPDATE items SET last_movement_type = 'SOLD', last_movement_at = NOW() WHERE item_id = ?`,
      [pair.item_id]
    );

    const statusInfo = await recomputeItemStatus(pair.item_id, conn);

    await logActivity({
      user_id: req.session.user.user_id,
      action_type: 'MARK_SOLD',
      item_id: pair.item_id,
      pair_id: pairId,
      quantity: 1,
      sold_price: priceToUse,
      description: `Pair marked sold (${formatSizeGender(pair.us_size, pair.gender)})`
    }, conn);

    await logWaitingStockIfNeeded(req.session.user.user_id, pair.item_id, pair.item_name, statusInfo, conn);

    await conn.commit();
    return res.json({ message: 'Pair marked as sold' });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    return res.status(500).json({ error: 'Failed to mark sold' });
  } finally {
    conn.release();
  }
}

async function deletePair(req, res) {
  const { pairId } = req.params;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[pair]] = await conn.query(
      `SELECT p.item_id, p.us_size, p.gender, i.item_name, i.item_status
       FROM pairs p
       LEFT JOIN items i ON p.item_id = i.item_id
       WHERE p.pair_id = ?
       FOR UPDATE`,
      [pairId]
    );

    if (!pair) {
      await conn.rollback();
      return res.status(404).json({ error: 'Pair not found' });
    }
    if (pair.item_status !== 'ACTIVE') {
      await conn.rollback();
      return res.status(400).json({ error: 'Archived item cannot be modified.' });
    }

    await conn.query('UPDATE pairs SET is_deleted = 1 WHERE pair_id = ?', [pairId]);

    if (pair.item_id) {
      const statusInfo = await recomputeItemStatus(pair.item_id, conn);
      await logWaitingStockIfNeeded(req.session.user.user_id, pair.item_id, pair.item_name, statusInfo, conn);
    }

    await logActivity({
      user_id: req.session.user.user_id,
      action_type: 'DELETE_PAIR',
      pair_id: pairId,
      item_id: pair.item_id || null,
      description: `Deleted pair (${formatSizeGender(pair.us_size, pair.gender)})`
    }, conn);

    await conn.commit();
    return res.json({ message: 'Pair deleted' });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    return res.status(500).json({ error: 'Failed to delete pair' });
  } finally {
    conn.release();
  }
}

module.exports = {
  getPairsByItem,
  createPair,
  updatePair,
  markPairSold,
  deletePair
};
