const { Pool } = require('pg');
require('dotenv').config();

// 数据库连接池配置
const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  max: 20, // 最大连接数
  idleTimeoutMillis: 30000, // 空闲连接超时时间
  connectionTimeoutMillis: 2000, // 连接超时时间
});

// 连接池事件监听
pool.on('connect', () => {
  console.log('数据库连接已建立');
});

pool.on('error', (err) => {
  console.error('数据库连接池错误:', err);
});

pool.on('remove', () => {
  console.log('数据库连接已移除');
});

// 测试数据库连接
const testConnection = async () => {
  try {
    const client = await pool.connect();
    const result = await client.query('SELECT NOW() as current_time');
    console.log('数据库连接测试成功，当前时间:', result.rows[0].current_time);
    client.release();
    return true;
  } catch (error) {
    console.error('数据库连接测试失败:', error.message);
    return false;
  }
};

// 安全查询函数（带错误处理和参数化查询）
const safeQuery = async (text, params = []) => {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    const duration = Date.now() - start;
    console.log(`SQL查询执行: ${text}, 耗时: ${duration}ms`);
    return result;
  } catch (error) {
    console.error('SQL查询错误:', {
      query: text,
      params: params,
      error: error.message
    });
    throw error;
  }
};

module.exports = {
  pool,
  testConnection,
  safeQuery,
  query: (text, params) => pool.query(text, params),
};