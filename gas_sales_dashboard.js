const API_BASE = 'http://localhost:3000/api';
const AUTH_BASE = 'http://localhost:3000/auth';
const CYLINDER_KG = 50.00;

let state = {
    stock: 0.00,
    sellPerKg: 1500.00,
    currentCylinder: {
        cost: 65000.00,
        kgSold: 0.00,
        revenue: 0.00
    },
    today: {
        sales: [],
        kgSold: 0.00,
        revenue: 0.00
    },
    history: [],
    cylinders: []
};

// --- AUTHENTICATION ---

function getToken() {
    return localStorage.getItem('gas_auth_token');
}

function setToken(token) {
    localStorage.setItem('gas_auth_token', token);
}

function checkAuth() {
    const token = getToken();
    const overlay = document.getElementById('auth-overlay');
    if (!token) {
        overlay.style.display = 'flex';
        toggleAuth('login');
    } else {
        overlay.style.display = 'none';
        loadState();
    }
}

function toggleAuth(panel) {
    if (panel === 'login') {
        document.getElementById('auth-login-panel').style.display = 'block';
        document.getElementById('auth-register-panel').style.display = 'none';
    } else {
        document.getElementById('auth-login-panel').style.display = 'none';
        document.getElementById('auth-register-panel').style.display = 'block';
    }
}

async function login() {
    const email = document.getElementById('login-email').value;
    const password = document.getElementById('login-password').value;
    const err = document.getElementById('login-error');
    err.style.display = 'none';

    try {
        const res = await fetch(`${AUTH_BASE}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: email, password: password })
        });
        const data = await res.json();
        if (res.ok) {
            setToken(data.token);
            checkAuth();
        } else {
            err.innerText = data.error || 'Login failed';
            err.style.display = 'block';
        }
    } catch (e) {
        err.innerText = 'Network error';
        err.style.display = 'block';
    }
}

async function register() {
    const fname = document.getElementById('reg-fname').value;
    const email = document.getElementById('reg-email').value;
    const password = document.getElementById('reg-password').value;
    const confirm = document.getElementById('reg-confirm').value;
    const err = document.getElementById('reg-error');
    err.style.display = 'none';

    if (password !== confirm) {
        err.innerText = 'Passwords do not match';
        err.style.display = 'block';
        return;
    }

    try {
        const res = await fetch(`${AUTH_BASE}/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ first_name: fname, email: email, password: password, confirm_password: confirm })
        });
        const data = await res.json();
        if (res.ok) {
            const successEl = document.getElementById('reg-success');
            if (successEl) {
                successEl.innerText = 'Registration successful! Logging you in...';
                successEl.style.display = 'block';
            }
            // auto login after brief delay
            setTimeout(() => {
                document.getElementById('login-email').value = email;
                document.getElementById('login-password').value = password;
                login();
            }, 1500);
        } else {
            err.innerText = data.error || 'Registration failed';
            err.style.display = 'block';
        }
    } catch (e) {
        err.innerText = 'Network error';
        err.style.display = 'block';
    }
}

function logout() {
    localStorage.removeItem('gas_auth_token');
    checkAuth();
}

// --- API FETCHERS ---

async function apiFetch(endpoint, options = {}) {
    const token = getToken();
    if (!token) {
        checkAuth();
        return null;
    }
    const res = await fetch(`${API_BASE}${endpoint}`, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
            ...(options.headers || {})
        }
    });
    if (res.status === 401 || res.status === 403) {
        logout();
        return null;
    }
    return res;
}

async function loadState() {
    try {
        // 1. Inventory
        let res = await apiFetch('/inventory');
        if (res) {
            let data = await res.json();
            state.stock = data.remaining_stock;
        }

        // 2. Prices
        res = await apiFetch('/prices');
        if (res) {
            let data = await res.json();
            const priceObj = data.find(p => p.size_name === '50kg');
            if (priceObj) state.sellPerKg = priceObj.price_per_kg;
        }

        // 3. Today's Summary (Using Reports)
        const todayStr = new Date().toISOString().split('T')[0];
        res = await apiFetch(`/reports/summary?startDate=${todayStr}&endDate=${todayStr}`);
        if (res) {
            let data = await res.json();
            state.today.kgSold = data.total_kg_sold || 0;
            state.today.revenue = data.total_revenue || 0;
        }

        // 4. All Sales (for lists)
        res = await apiFetch('/sales');
        if (res) {
            let data = await res.json();
            
            // Filter today's sales
            state.today.sales = data.filter(s => s.created_at.startsWith(todayStr)).map(s => {
                // SQLite returns YYYY-MM-DD HH:MM:SS (UTC). Append 'Z' to parse as UTC and convert to local timezone.
                const utcDateStr = s.created_at.includes('Z') ? s.created_at : s.created_at.replace(' ', 'T') + 'Z';
                return {
                    id: s.id,
                    kg: s.kg_sold,
                    naira: s.price_charged,
                    time: new Date(utcDateStr).toLocaleTimeString('en-US', { hour: '2-digit', minute:'2-digit' })
                };
            });

            // Group by day for history
            const grouped = {};
            data.forEach(s => {
                const dateKey = s.created_at.split('T')[0];
                if (!grouped[dateKey]) grouped[dateKey] = { kgSold: 0, revenue: 0, count: 0, date: dateKey };
                grouped[dateKey].kgSold += s.kg_sold;
                grouped[dateKey].revenue += s.price_charged;
                grouped[dateKey].count++;
            });
            state.history = Object.values(grouped).sort((a,b) => b.date.localeCompare(a.date)).map(g => ({
                label: new Date(g.date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
                dayOfWeek: new Date(g.date).getDay(),
                kgSold: g.kgSold,
                revenue: g.revenue,
                transactions: g.count
            }));
        }

        // 5. Refills (for cylinder history)
        res = await apiFetch('/refills');
        if (res) {
            let data = await res.json();
            if (data.length > 0) {
                state.currentCylinder.cost = data[0].cost;
                state.cylinders = data.slice(1).map(r => ({
                    date: new Date(r.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
                    cost: r.cost,
                    kgSold: r.kg_added,
                    days: 'N/A' // Requires more complex query to track exactly when it finished
                }));
            }
        }

        updateUI();
    } catch (e) {
        console.error("Error loading state from API", e);
    }
}

// --- CORE LOGIC ---

function calcKg() {
    const naira = parseFloat(document.getElementById('inp-naira').value);
    if(naira > 0) {
        const kg = naira / state.sellPerKg;
        document.getElementById('inp-kg').value = kg.toFixed(2);
        showPreview(kg, naira);
    } else {
        document.getElementById('inp-kg').value = '';
        document.getElementById('sale-preview').style.display = 'none';
    }
}

function calcNaira() {
    const kg = parseFloat(document.getElementById('inp-kg').value);
    if(kg > 0) {
        const naira = kg * state.sellPerKg;
        document.getElementById('inp-naira').value = naira.toFixed(2);
        showPreview(kg, naira);
    } else {
        document.getElementById('inp-naira').value = '';
        document.getElementById('sale-preview').style.display = 'none';
    }
}

function showPreview(kg, naira) {
    const p = document.getElementById('sale-preview');
    const profit = (state.sellPerKg - (state.currentCylinder.cost / CYLINDER_KG)) * kg;
    p.innerHTML = `Est. Profit on this sale: ₦${profit.toFixed(2)}`;
    p.style.display = 'block';
}

async function recordSale() {
    const kg = parseFloat(document.getElementById('inp-kg').value);
    const naira = parseFloat(document.getElementById('inp-naira').value);

    if(!kg || kg <= 0) return alert("Enter a valid amount.");
    if(kg > state.stock) return alert(`Not enough stock! Only ${state.stock.toFixed(2)}kg remaining.`);

    const res = await apiFetch('/sales', {
        method: 'POST',
        body: JSON.stringify({ kg_sold: kg, price_charged: naira, cylinder_size: 50 })
    });

    if (res && res.ok) {
        // Clean form
        document.getElementById('inp-naira').value = '';
        document.getElementById('inp-kg').value = '';
        document.getElementById('sale-preview').style.display = 'none';
        loadState(); // reload to reflect changes
    } else {
        alert("Failed to record sale.");
    }
}

function closeDay() {
    if(state.today.sales.length === 0) return alert("No sales to close today.");
    alert("Day closed successfully! (Data is auto-saved to backend)");
    switchTab('history');
}

async function restock() {
    const cost = parseFloat(document.getElementById('inp-restock').value);
    if(!cost || cost <= 0) return alert("Enter a valid cost.");
    
    if(confirm(`Add a new 50kg cylinder for ₦${cost.toLocaleString()}?`)) {
        const res = await apiFetch('/refills', {
            method: 'POST',
            body: JSON.stringify({ cost: cost, kg_added: 50 })
        });

        if (res && res.ok) {
            document.getElementById('inp-restock').value = '';
            alert("Restocked successfully!");
            loadState();
        } else {
            alert("Failed to restock.");
        }
    }
}

async function saveSettings() {
    const price = parseFloat(document.getElementById('inp-sellprice').value);
    if(price > 0) {
        const res = await apiFetch('/prices', {
            method: 'POST',
            body: JSON.stringify({ size_name: '50kg', price_per_kg: price })
        });
        
        if (res && res.ok) {
            alert("Price updated!");
            loadState();
        } else {
            alert("Failed to update price.");
        }
    }
}

function factoryReset() {
    if(confirm("WARNING: Database reset is currently not implemented on the client. Please reset the SQLite database manually on the server.")) {
        // N/A
    }
}

// --- PREDICTIONS & INSIGHTS ---

function calculatePredictions() {
    // 1. Breakeven (Approximate logic, using current cylinder cost)
    const cyl = state.currentCylinder;
    const profitSoFar = state.today.revenue - cyl.cost; // Over-simplified for frontend
    const txtBreakeven = document.getElementById('txt-breakeven');
    
    // Simplification for the backend-driven logic
    txtBreakeven.innerHTML = `Data syncing with backend...`;

    // 2. Depletion Forecast
    const txtDepletion = document.getElementById('txt-depletion');
    if(state.stock <= 0) {
        txtDepletion.innerHTML = `<span style="color:var(--danger); font-weight:600">Stock is empty!</span>`;
    } else {
        let avgDailyBurn = 0;
        if(state.history.length > 0) {
            const totalKg = state.history.slice(0, 7).reduce((sum, day) => sum + day.kgSold, 0);
            avgDailyBurn = totalKg / Math.min(state.history.length, 7);
        } else if(state.today.kgSold > 0) {
            avgDailyBurn = state.today.kgSold;
        }

        if(avgDailyBurn > 0) {
            const daysLeft = state.stock / avgDailyBurn;
            if(daysLeft < 1) {
                txtDepletion.innerHTML = `At current speed, gas will finish <span style="color:var(--danger); font-weight:600">Today</span>.`;
            } else {
                txtDepletion.innerHTML = `Estimated to run out in <strong>${daysLeft.toFixed(1)} days</strong>.`;
            }
        } else {
            txtDepletion.innerHTML = `Not enough sales data to forecast depletion.`;
        }
    }

    // 3. Pattern Intelligence
    const txtPattern = document.getElementById('txt-pattern');
    if(state.history.length >= 3) {
        const dayTotals = {0:0,1:0,2:0,3:0,4:0,5:0,6:0};
        const dayCounts = {0:0,1:0,2:0,3:0,4:0,5:0,6:0};
        const dayNames = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
        
        state.history.forEach(h => {
            dayTotals[h.dayOfWeek] += h.kgSold;
            dayCounts[h.dayOfWeek] += 1;
        });

        let bestDay = -1;
        let maxAvg = -1;
        
        for(let i=0; i<7; i++) {
            if(dayCounts[i] > 0) {
                const avg = dayTotals[i] / dayCounts[i];
                if(avg > maxAvg) { maxAvg = avg; bestDay = i; }
            }
        }

        const todayIndex = new Date().getDay();
        
        if(bestDay !== -1) {
            let msg = `Your historically busiest day is <strong>${dayNames[bestDay]}</strong> (avg ${maxAvg.toFixed(2)} kg). `;
            if(bestDay === todayIndex) {
                msg += `<br><span class="badge" style="background:rgba(245, 158, 11, 0.15); color:#FBBF24; margin-top:6px; display:inline-block">Brace for influx today!</span>`;
            }
            txtPattern.innerHTML = msg;
        }
    }
}

// --- UI RENDERING ---

let chartInstance = null;

function updateUI() {
    // Header
    const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    document.getElementById('header-date').innerText = new Date().toLocaleDateString('en-US', options);

    // Register Panel
    document.getElementById('reg-stock').innerText = state.stock.toFixed(2) + ' kg';
    document.getElementById('reg-sold').innerText = state.today.kgSold.toFixed(2) + ' kg';
    document.getElementById('reg-rev').innerText = '₦' + state.today.revenue.toLocaleString(undefined, {minimumFractionDigits:2});
    
    // Progress Bar
    const pct = Math.max(0, Math.min(100, (state.stock / CYLINDER_KG) * 100));
    const bar = document.getElementById('reg-stock-bar');
    bar.style.width = pct + '%';
    bar.className = 'progress-fill ' + (pct <= 10 ? 'danger' : pct <= 30 ? 'warning' : '');

    // Warnings
    const warnArea = document.getElementById('smart-warning-area');
    if(state.stock <= 5) {
        warnArea.innerHTML = `<div class="insight-card" style="border-left-color: var(--danger); background: rgba(239, 68, 68, 0.1)"><i class="ti ti-alert-triangle insight-icon" style="color: var(--danger)"></i><div class="insight-text"><h4 style="color:var(--danger)">Critical Stock Level</h4><p>Less than 5kg remaining. Restock immediately.</p></div></div>`;
    } else if (state.stock <= 15) {
        warnArea.innerHTML = `<div class="insight-card" style="border-left-color: var(--warning); background: rgba(245, 158, 11, 0.1)"><i class="ti ti-alert-circle insight-icon" style="color: var(--warning)"></i><div class="insight-text"><h4 style="color:var(--warning)">Low Stock Warning</h4><p>Consider preparing for a restock soon.</p></div></div>`;
    } else {
        warnArea.innerHTML = '';
    }

    // Sales List
    const slist = document.getElementById('today-sales-list');
    if(state.today.sales.length === 0) {
        slist.innerHTML = `<div style="color:var(--text-muted); font-size: 0.9rem; text-align: center; padding: 1rem;">No sales recorded today.</div>`;
    } else {
        slist.innerHTML = state.today.sales.map(s => `
            <div class="list-item">
                <div>
                    <div style="font-weight: 500; margin-bottom: 4px;">${s.kg.toFixed(2)} kg</div>
                    <div style="font-size: 0.8rem; color: var(--text-muted)"><i class="ti ti-clock"></i> ${s.time}</div>
                </div>
                <div class="badge badge-blue">₦${s.naira.toLocaleString(undefined, {minimumFractionDigits:2})}</div>
            </div>
        `).join('');
    }

    // Settings & Economics
    document.getElementById('inp-sellprice').value = state.sellPerKg.toFixed(2);
    document.getElementById('stat-cyl-cost').innerText = state.currentCylinder.cost.toLocaleString(undefined, {minimumFractionDigits:2});
    
    const costPerKg = state.currentCylinder.cost / CYLINDER_KG;
    const expectedProfit = (state.sellPerKg * CYLINDER_KG) - state.currentCylinder.cost;
    
    document.getElementById('stat-cpkg').innerText = costPerKg.toFixed(2);
    document.getElementById('stat-ppkg').innerText = (state.sellPerKg - costPerKg).toFixed(2);
    document.getElementById('stat-cyl-profit').innerText = expectedProfit.toLocaleString(undefined, {minimumFractionDigits:2});

    // History Lists
    renderHistoryLists();
    
    // Predictions
    calculatePredictions();
    
    // Chart
    if (document.getElementById('panel-history').classList.contains('active')) {
        renderChart();
    }
}

function renderHistoryLists() {
    // Daily History
    const dList = document.getElementById('daily-history-list');
    if(state.history.length === 0) {
        dList.innerHTML = `<div style="color:var(--text-muted); font-size: 0.9rem; text-align: center; padding: 1rem;">No past days saved.</div>`;
    } else {
        dList.innerHTML = state.history.slice(0, 10).map(h => `
            <div class="list-item">
                <div>
                    <div style="font-weight: 500; margin-bottom: 4px;">${h.label}</div>
                    <div style="font-size: 0.8rem; color: var(--text-muted)">${h.transactions} sales</div>
                </div>
                <div style="text-align: right">
                    <div style="font-weight: 600; color: var(--text-main)">${h.kgSold.toFixed(2)} kg</div>
                    <div style="font-size: 0.8rem; color: var(--success)">₦${h.revenue.toLocaleString(undefined, {minimumFractionDigits:2})}</div>
                </div>
            </div>
        `).join('');
    }

    // Cylinder History
    const cList = document.getElementById('cyl-history-list');
    if(state.cylinders.length === 0) {
        cList.innerHTML = `<div style="color:var(--text-muted); font-size: 0.9rem; text-align: center; padding: 1rem;">No cylinders completed yet.</div>`;
    } else {
        cList.innerHTML = state.cylinders.slice(0, 5).map(c => `
            <div class="list-item">
                <div>
                    <div style="font-weight: 500; margin-bottom: 4px;">${c.date}</div>
                    <div style="font-size: 0.8rem; color: var(--text-muted)">Lasted ${c.days} days</div>
                </div>
                <div style="text-align: right">
                    <div style="font-weight: 600; color: var(--text-main)">Sold ${c.kgSold.toFixed(2)} kg</div>
                    <div style="font-size: 0.8rem; color: var(--text-muted)">Cost ₦${c.cost.toLocaleString(undefined, {minimumFractionDigits:2})}</div>
                </div>
            </div>
        `).join('');
    }
}

function renderChart() {
    if(state.history.length === 0) return;

    const ctx = document.getElementById('salesChart').getContext('2d');
    const dataSlice = state.history.slice(0, 14).reverse();
    
    const labels = dataSlice.map(h => h.label);
    const data = dataSlice.map(h => h.revenue);

    if(chartInstance) {
        chartInstance.destroy();
    }

    chartInstance = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: 'Revenue (₦)',
                data: data,
                borderColor: '#3B82F6',
                backgroundColor: 'rgba(59, 130, 246, 0.1)',
                borderWidth: 2,
                tension: 0.4,
                fill: true,
                pointBackgroundColor: '#0f172a',
                pointBorderColor: '#3B82F6',
                pointBorderWidth: 2,
                pointRadius: 4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                y: { 
                    beginAtZero: true,
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: '#94A3B8' }
                },
                x: { 
                    grid: { display: false },
                    ticks: { color: '#94A3B8' }
                }
            }
        }
    });
}

function switchTab(tabId, event) {
    document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    
    document.getElementById('panel-' + tabId).classList.add('active');
    if (event) {
        event.currentTarget.classList.add('active');
    } else {
        // Initial load fallback
        document.querySelector('.tab-btn').classList.add('active');
    }
    
    if(tabId === 'history') {
        setTimeout(renderChart, 50); // Ensure panel is visible before rendering chart
    }
}

// Initialize Auth Flow
checkAuth();
