const pool = require('../db');
const { logActivity } = require('../utils/logger');
const { recomputeItemStatus, isWaitingStock } = require('../utils/status');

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

function isArchivedView(req) {
  return String(req.query.view || 'active').toLowerCase() === 'archived';
}

async function getItems(req, res) {
  const search = req.query.search ? `%${req.query.search}%` : '%';
  const itemStatusFilter = isArchivedView(req) ? 'INACTIVE' : 'ACTIVE';

  try {
    const [rows] = await pool.query(
      `SELECT i.*, b.brand_name,
              SUM(CASE WHEN p.status = 'AVAILABLE' AND p.is_deleted = 0 THEN 1 ELSE 0 END) AS qty_available,
              SUM(CASE WHEN p.status = 'SOLD' AND p.is_deleted = 0 THEN 1 ELSE 0 END) AS qty_sold,
              SUM(CASE WHEN p.is_deleted = 0 THEN 1 ELSE 0 END) AS qty_total
       FROM items i
       JOIN brands b ON i.brand_id = b.brand_id
       LEFT JOIN pairs p ON p.item_id = i.item_id
       WHERE i.is_deleted = 0
         AND i.item_status = ?
         AND (
           i.item_name LIKE ? OR i.sku LIKE ? OR i.colorway LIKE ? OR b.brand_name LIKE ?
         )
       GROUP BY i.item_id
       ORDER BY i.created_at DESC`,
      [itemStatusFilter, search, search, search, search]
    );

    const items = [];
    for (const row of rows) {
      const qtyAvailable = Number(row.qty_available || 0);
      const qtySold = Number(row.qty_sold || 0);
      const qtyTotal = Number(row.qty_total || 0);
      const targetQty = Number(row.target_qty || 1);
      const computedStatus = isWaitingStock(qtyAvailable, targetQty) ? 'WAITING_STOCK' : 'IN_STOCK';
      const status = row.item_status === 'ACTIVE' ? computedStatus : row.status;

      if (row.item_status === 'ACTIVE' && row.status !== computedStatus) {
        await pool.query(
          `UPDATE items SET status = ?, updated_at = NOW() WHERE item_id = ?`,
          [computedStatus, row.item_id]
        );
      }

      items.push({
        ...row,
        target_qty: targetQty,
        qty_available: qtyAvailable,
        qty_sold: qtySold,
        qty_total: qtyTotal,
        status
      });
    }

    return res.json({ items });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Failed to fetch items' });
  }
}

async function createItem(req, res) {
  const { item_name, sku, colorway, brand_id, target_qty, custom_brand_name } = req.body;
  const parsedBrandId = Number(brand_id);
  const parsedTargetQty = Number(target_qty);
  if (!item_name || !sku || !colorway || !Number.isInteger(parsedBrandId) || parsedBrandId < 1 || !Number.isFinite(parsedTargetQty) || parsedTargetQty < 1) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[dup]] = await conn.query('SELECT item_id FROM items WHERE sku = ? AND is_deleted = 0 FOR UPDATE', [sku]);
    if (dup) {
      await conn.rollback();
      return res.status(409).json({ error: 'Item with this SKU already exists' });
    }

    let resolvedBrandId = parsedBrandId;
    const [[selectedBrand]] = await conn.query(
      'SELECT brand_id, brand_name FROM brands WHERE brand_id = ? LIMIT 1',
      [parsedBrandId]
    );
    if (!selectedBrand) {
      await conn.rollback();
      return res.status(400).json({ error: 'Selected brand does not exist.' });
    }

    if (String(selectedBrand.brand_name || '').trim().toLowerCase() === 'others') {
      const normalizedCustomBrand = String(custom_brand_name || '').trim();
      if (!normalizedCustomBrand) {
        await conn.rollback();
        return res.status(400).json({ error: 'Brand name is required when selecting Others' });
      }

      const [[existingBrand]] = await conn.query(
        `SELECT brand_id
         FROM brands
         WHERE LOWER(brand_name) = LOWER(?)
         LIMIT 1`,
        [normalizedCustomBrand]
      );

      if (existingBrand) {
        resolvedBrandId = Number(existingBrand.brand_id);
      } else {
        const [insertBrandResult] = await conn.query(
          `INSERT INTO brands (brand_name) VALUES (?)`,
          [normalizedCustomBrand]
        );
        resolvedBrandId = Number(insertBrandResult.insertId);
      }
    }

    const [result] = await conn.query(
      `INSERT INTO items (item_name, sku, colorway, brand_id, target_qty, status, item_status, last_movement_type, last_movement_at)
       VALUES (?, ?, ?, ?, ?, 'WAITING_STOCK', 'ACTIVE', 'CREATED', NOW())`,
      [item_name, sku, colorway, resolvedBrandId, Math.floor(parsedTargetQty)]
    );

    const itemId = result.insertId;

    await logActivity({
      user_id: req.session.user.user_id,
      action_type: 'ADD_ITEM',
      item_id: itemId,
      description: `Added item ${item_name}`
    }, conn);

    await conn.commit();
    return res.json({ item_id: itemId });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    return res.status(500).json({ error: 'Failed to add item' });
  } finally {
    conn.release();
  }
}

async function updateItem(req, res) {
  const { itemId } = req.params;
  const { item_name, colorway, brand_id, target_qty } = req.body;

  const conn = await pool.getConnection();
  try {
    const parsedTargetQty = Number(target_qty);
    const parsedBrandId = Number(brand_id);
    if (!item_name || !colorway || !Number.isInteger(parsedBrandId) || parsedBrandId < 1 || !Number.isFinite(parsedTargetQty) || parsedTargetQty < 1) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    await conn.beginTransaction();

    const [result] = await conn.query(
      `UPDATE items
       SET item_name = ?, colorway = ?, brand_id = ?, target_qty = ?, updated_at = NOW(), last_movement_type = 'EDITED', last_movement_at = NOW()
       WHERE item_id = ? AND is_deleted = 0 AND item_status = 'ACTIVE'`,
      [item_name, colorway, parsedBrandId, Math.floor(parsedTargetQty), itemId]
    );

    if (!result.affectedRows) {
      await conn.rollback();
      return res.status(404).json({ error: 'Active item not found' });
    }

    await recomputeItemStatus(itemId, conn);

    await logActivity({
      user_id: req.session.user.user_id,
      action_type: 'EDIT_ITEM',
      item_id: itemId,
      description: 'Edited item'
    }, conn);

    await conn.commit();
    return res.json({ message: 'Item updated' });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    return res.status(500).json({ error: 'Failed to edit item' });
  } finally {
    conn.release();
  }
}

async function archiveItem(req, res) {
  const { itemId } = req.params;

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
    if (item.item_status === 'INACTIVE') {
      await conn.rollback();
      return res.status(409).json({ error: 'Item is already archived' });
    }

    await conn.query(
      `UPDATE items SET item_status = 'INACTIVE', updated_at = NOW() WHERE item_id = ?`,
      [itemId]
    );

    await logActivity({
      user_id: req.session.user.user_id,
      action_type: 'ARCHIVE_ITEM',
      item_id: itemId,
      description: `Archived item ${item.item_name}`
    }, conn);

    await conn.commit();
    return res.json({ message: 'Item archived' });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    return res.status(500).json({ error: 'Failed to archive item' });
  } finally {
    conn.release();
  }
}

async function restoreItem(req, res) {
  const { itemId } = req.params;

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
    if (item.item_status === 'ACTIVE') {
      await conn.rollback();
      return res.status(409).json({ error: 'Item is already active' });
    }

    await conn.query(
      `UPDATE items SET item_status = 'ACTIVE', updated_at = NOW() WHERE item_id = ?`,
      [itemId]
    );

    await recomputeItemStatus(itemId, conn);

    await logActivity({
      user_id: req.session.user.user_id,
      action_type: 'RESTORE_ITEM',
      item_id: itemId,
      description: `Restored item ${item.item_name}`
    }, conn);

    await conn.commit();
    return res.json({ message: 'Item restored' });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    return res.status(500).json({ error: 'Failed to restore item' });
  } finally {
    conn.release();
  }
}

async function markItemSold(req, res) {
  const { itemId } = req.params;
  const { sold_price } = req.body || {};
  const parsedSoldPrice = sold_price === undefined || sold_price === null || sold_price === ''
    ? null
    : Number(sold_price);

  if (parsedSoldPrice !== null && (!Number.isFinite(parsedSoldPrice) || parsedSoldPrice <= 0)) {
    return res.status(400).json({ error: 'Sold price must be a valid amount.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[item]] = await conn.query(
      `SELECT item_id, item_name, status, target_qty, item_status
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
      return res.status(400).json({ error: 'Archived item cannot be sold.' });
    }

    await conn.query(
      `SELECT pair_id
       FROM pairs
       WHERE item_id = ? AND is_deleted = 0
       FOR UPDATE`,
      [itemId]
    );

    const [[countRow]] = await conn.query(
      `SELECT
         SUM(CASE WHEN status = 'AVAILABLE' AND is_deleted = 0 THEN 1 ELSE 0 END) AS available_count,
         SUM(CASE WHEN is_deleted = 0 THEN 1 ELSE 0 END) AS total_count
       FROM pairs
       WHERE item_id = ?`,
      [itemId]
    );

    const availableCount = Number(countRow.available_count || 0);
    const waiting = isWaitingStock(availableCount, item.target_qty);

    if (waiting) {
      await conn.rollback();
      return res.status(400).json({ error: 'This item is in Waiting Stock and cannot be sold yet until restocked.' });
    }

    const [[pair]] = await conn.query(
      `SELECT pair_id, selling_price
       FROM pairs
       WHERE item_id = ? AND status = 'AVAILABLE' AND is_deleted = 0
       ORDER BY created_at ASC, pair_id ASC
       LIMIT 1
       FOR UPDATE`,
      [itemId]
    );

    if (!pair) {
      await conn.rollback();
      return res.status(400).json({ error: 'This item is in Waiting Stock and cannot be sold yet until restocked.' });
    }

    const priceToUse = parsedSoldPrice || pair.selling_price;

    const [saleResult] = await conn.query(
      `UPDATE pairs SET status = 'SOLD', sold_at = NOW(), sold_price = ? WHERE pair_id = ? AND status = 'AVAILABLE'`,
      [priceToUse, pair.pair_id]
    );
    if (!saleResult.affectedRows) {
      await conn.rollback();
      return res.status(409).json({ error: 'Pair is already marked as sold.' });
    }

    await conn.query(
      `UPDATE items SET last_movement_type = 'SOLD', last_movement_at = NOW() WHERE item_id = ?`,
      [itemId]
    );

    const statusInfo = await recomputeItemStatus(itemId, conn);

    await logActivity({
      user_id: req.session.user.user_id,
      action_type: 'MARK_SOLD',
      item_id: itemId,
      pair_id: pair.pair_id,
      quantity: 1,
      sold_price: priceToUse,
      description: 'Pair marked sold via item endpoint'
    }, conn);

    await logWaitingStockIfNeeded(req.session.user.user_id, itemId, item.item_name, statusInfo, conn);

    await conn.commit();
    return res.json({ message: 'Item marked as sold successfully.' });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    return res.status(500).json({ error: 'Failed to mark item as sold' });
  } finally {
    conn.release();
  }
}

async function permanentDeleteItem(req, res) {
  const { itemId } = req.params;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[admin]] = await conn.query(
      `SELECT user_id
       FROM users
       WHERE user_id = ? AND role = 'Admin' AND is_active = 1
       LIMIT 1`,
      [req.session.user.user_id]
    );

    if (!admin) {
      await conn.rollback();
      return res.status(403).json({ error: 'Only active Admin accounts can permanently delete items.' });
    }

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
    if (item.item_status !== 'INACTIVE') {
      await conn.rollback();
      return res.status(400).json({ error: 'Archive this item first before permanently deleting it.' });
    }

    await conn.query('UPDATE items SET is_deleted = 1 WHERE item_id = ?', [itemId]);
    await conn.query('UPDATE pairs SET is_deleted = 1 WHERE item_id = ?', [itemId]);

    await logActivity({
      user_id: req.session.user.user_id,
      action_type: 'DELETE_ITEM',
      item_id: itemId,
      description: `Deleted item permanently (${item.item_name})`
    }, conn);

    await conn.commit();
    return res.json({ message: 'Item permanently deleted' });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    return res.status(500).json({ error: 'Failed to delete item' });
  } finally {
    conn.release();
  }
}

module.exports = {
  getItems,
  createItem,
  updateItem,
  archiveItem,
  restoreItem,
  markItemSold,
  permanentDeleteItem
};



