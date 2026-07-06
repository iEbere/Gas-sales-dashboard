const express = require('express');
const db = require('../db');

const router = express.Router();

// GET /inventory
router.get('/inventory', (req, res) => {
    const userId = req.user.userId;
    
    const query = `
        SELECT 
            (SELECT COALESCE(SUM(kg_added), 0) FROM stock_refills WHERE user_id = ?) -
            (SELECT COALESCE(SUM(kg_sold), 0) FROM sales WHERE user_id = ?) AS remaining_stock
    `;
    
    db.get(query, [userId, userId], (err, row) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        res.json({ remaining_stock: row.remaining_stock || 0 });
    });
});

// GET /refills
router.get('/refills', (req, res) => {
    db.all('SELECT * FROM stock_refills WHERE user_id = ? ORDER BY created_at DESC', [req.user.userId], (err, rows) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        res.json(rows);
    });
});

// POST /refills
router.post('/refills', (req, res) => {
    const { cost, kg_added } = req.body;
    if (!cost || !kg_added) return res.status(400).json({ error: 'cost and kg_added are required' });

    db.run('INSERT INTO stock_refills (user_id, cost, kg_added) VALUES (?, ?, ?)', 
        [req.user.userId, cost, kg_added], 
        function(err) {
            if (err) return res.status(500).json({ error: 'Database error' });
            res.status(201).json({ message: 'Refill logged', id: this.lastID });
        }
    );
});

// GET /sales
router.get('/sales', (req, res) => {
    db.all('SELECT * FROM sales WHERE user_id = ? ORDER BY created_at DESC', [req.user.userId], (err, rows) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        res.json(rows);
    });
});

// POST /sales
router.post('/sales', (req, res) => {
    const { kg_sold, price_charged, cylinder_size } = req.body;
    if (!kg_sold || !price_charged) return res.status(400).json({ error: 'kg_sold and price_charged are required' });

    db.run('INSERT INTO sales (user_id, kg_sold, price_charged, cylinder_size) VALUES (?, ?, ?, ?)', 
        [req.user.userId, kg_sold, price_charged, cylinder_size || 50], 
        function(err) {
            if (err) return res.status(500).json({ error: 'Database error' });
            res.status(201).json({ message: 'Sale logged', id: this.lastID });
        }
    );
});

// GET /reports/summary
router.get('/reports/summary', (req, res) => {
    // Optionally filter by date range if provided in query ?startDate=...&endDate=...
    const { startDate, endDate } = req.query;
    let queryParams = [req.user.userId];
    let dateFilter = '';
    
    if (startDate && endDate) {
        dateFilter = ' AND date(created_at) BETWEEN date(?) AND date(?)';
        queryParams.push(startDate, endDate);
    }

    const revenueQuery = `SELECT COALESCE(SUM(price_charged), 0) AS total_revenue, COALESCE(SUM(kg_sold), 0) AS total_kg_sold FROM sales WHERE user_id = ?${dateFilter}`;
    
    db.get(revenueQuery, queryParams, (err, salesData) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        
        let costQueryParams = [req.user.userId];
        if (startDate && endDate) costQueryParams.push(startDate, endDate);
        const costQuery = `SELECT COALESCE(SUM(cost), 0) AS total_cost, COALESCE(SUM(kg_added), 0) AS total_kg_added FROM stock_refills WHERE user_id = ?${dateFilter}`;
        
        db.get(costQuery, costQueryParams, (err, refillData) => {
            if (err) return res.status(500).json({ error: 'Database error' });
            
            // Note: cost might need to be calculated proportionally if we only want COGS (Cost of Goods Sold).
            // A simple approach for total cost vs total revenue:
            // average cost per kg = total_cost / total_kg_added
            let avgCostPerKg = refillData.total_kg_added > 0 ? refillData.total_cost / refillData.total_kg_added : 0;
            let cogs = avgCostPerKg * salesData.total_kg_sold; // Cost of Goods Sold
            
            let profit = salesData.total_revenue - cogs;
            
            res.json({
                total_revenue: salesData.total_revenue,
                total_kg_sold: salesData.total_kg_sold,
                total_cost_of_goods_sold: cogs,
                total_refill_cost: refillData.total_cost,
                profit: profit
            });
        });
    });
});

// GET /prices
router.get('/prices', (req, res) => {
    db.all('SELECT * FROM cylinder_prices WHERE user_id = ?', [req.user.userId], (err, rows) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        res.json(rows);
    });
});

// POST /prices
router.post('/prices', (req, res) => {
    const { size_name, price_per_kg } = req.body;
    if (!size_name || !price_per_kg) return res.status(400).json({ error: 'size_name and price_per_kg are required' });

    db.run(`
        INSERT INTO cylinder_prices (user_id, size_name, price_per_kg, updated_at) 
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id, size_name) DO UPDATE SET price_per_kg = excluded.price_per_kg, updated_at = CURRENT_TIMESTAMP
    `, [req.user.userId, size_name, price_per_kg], function(err) {
        if (err) return res.status(500).json({ error: 'Database error' });
        res.status(200).json({ message: 'Price updated' });
    });
});

module.exports = router;
