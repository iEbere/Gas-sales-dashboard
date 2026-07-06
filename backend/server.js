const express = require('express');
const cors = require('cors');
const authRoutes = require('./routes/auth');
const apiRoutes = require('./routes/api');
const authenticateToken = require('./middleware/authMiddleware');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Routes
app.use('/auth', authRoutes);
app.use('/api', authenticateToken, apiRoutes);

app.get('/', (req, res) => {
    res.send('Gas Sales Dashboard API is running.');
});

app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});
