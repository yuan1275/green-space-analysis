console.log('🚀 启动城市空间分析服务器...');
const fs = require('fs');
const path = require('path');
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');

const app = express();
const PORT = 3000;

// 数据库连接池
const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD
});

// 中间件
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// ========== 现有API端点（保持不变）==========
// 1. 健康检查
app.get('/health', async (req, res) => {
  try {
    const result = await pool.query('SELECT NOW() as db_time');
    res.json({
      status: 'ok',
      server_time: new Date().toISOString(),
      db_time: result.rows[0].db_time,
      message: '服务器和数据库正常运行'
    });
  } catch (err) {
    res.status(500).json({ error: '数据库连接失败' });
  }
});

// 2. 获取绿地矢量数据
app.get('/api/green-v', async (req, res) => {
  try {
    console.log('📊 查询绿地矢量数据...');
    
    const result = await pool.query(`
      SELECT 
        ogc_fid as id, 
        name, 
        area_v as area,
        ST_AsGeoJSON(wkb_geometry) as geometry 
      FROM green_v
    `);
    
    const geojson = {
      type: 'FeatureCollection',
      features: result.rows.map(row => ({
        type: 'Feature',
        geometry: row.geometry ? JSON.parse(row.geometry) : null,
        properties: {
          id: row.id,
          name: row.name || '未命名',
          area: row.area || 0
        }
      }))
    };
    
    console.log(`✅ 返回 ${geojson.features.length} 个矢量要素`);
    res.json(geojson);
    
  } catch (err) {
    console.error('查询失败:', err);
    res.status(500).json({ 
      error: '数据库查询失败',
      details: err.message 
    });
  }
});

// 3. 获取遥感绿地数据
app.get('/api/green-r', async (req, res) => {
  try {
    console.log('📁 从本地文件读取遥感绿地数据...');
    
    const filePath = path.join(__dirname, 'data', 'green_r.geojson');
    
    if (!fs.existsSync(filePath)) {
      console.error('文件不存在:', filePath);
      return res.status(404).json({ 
        error: 'GeoJSON文件未找到',
        path: filePath 
      });
    }
    
    const fileContent = fs.readFileSync(filePath, 'utf8');
    const geojsonData = JSON.parse(fileContent);
    
    console.log(`✅ 返回全部 ${geojsonData.features ? geojsonData.features.length : 0} 个遥感要素`);
    res.json(geojsonData);
    
  } catch (err) {
    console.error('读取文件失败:', err);
    res.status(500).json({ 
      error: '读取GeoJSON文件失败',
      details: err.message
    });
  }
});

// 4. 计算绿地矢量总面积
app.get('/api/area/v', async (req, res) => {
  try {
    console.log('📐 计算矢量绿地面积...');
    
    const result = await pool.query(`
      WITH unique_geometries AS (
        SELECT DISTINCT ON (ST_AsText(wkb_geometry))
          name,
          area_v,
          wkb_geometry
        FROM green_v
        WHERE wkb_geometry IS NOT NULL
      ),
      area_calc AS (
        SELECT 
          COUNT(*) as unique_count,
          SUM(ST_Area(wkb_geometry::geography)) as total_area_m2,
          (SELECT COUNT(*) FROM green_v) as total_count,
          (SELECT SUM(area_v) FROM green_v) as total_original_area
        FROM unique_geometries
      )
      SELECT 
        unique_count,
        total_count,
        total_original_area,
        total_area_m2,
        total_area_m2 / 10000 as total_area_ha,
        total_area_m2 / 1000000 as total_area_km2
      FROM area_calc
    `);
    
    const row = result.rows[0];
    const uniqueCount = parseInt(row.unique_count || 0);
    const totalCount = parseInt(row.total_count || 0);
    const totalAreaKm2 = parseFloat(row.total_area_km2 || 0);
    const totalAreaHa = parseFloat(row.total_area_ha || 0);
    
    const hasDuplicates = totalCount > uniqueCount;
    
    res.json({
      success: true,
      data: {
        feature_count: totalCount,
        unique_feature_count: uniqueCount,
        stored_total_km2: parseFloat(row.total_original_area || 0).toFixed(6),
        actual_total_m2: parseFloat(row.total_area_m2 || 0).toFixed(2),
        actual_total_ha: totalAreaHa.toFixed(2),
        actual_total_km2: totalAreaKm2.toFixed(4),
        data_quality: {
          has_duplicates: hasDuplicates,
          duplicate_count: totalCount - uniqueCount,
          stored_vs_actual_ratio: (parseFloat(row.total_original_area || 0) / totalAreaKm2).toFixed(6)
        }
      },
      message: `绿地矢量数据：共 ${totalCount} 个要素（${uniqueCount} 个唯一），总面积 ${totalAreaHa.toFixed(2)} 公顷（${totalAreaKm2.toFixed(2)} 平方公里）`
    });
    
  } catch (err) {
    console.error('矢量面积计算失败:', err);
    res.status(500).json({ 
      error: '面积计算失败',
      details: err.message
    });
  }
});

// 5. 计算遥感绿地面积
app.get('/api/area/r', async (req, res) => {
  try {
    console.log('📐 计算遥感绿地面积...');
    
    const checkQuery = `
      SELECT 
        column_name, 
        data_type 
      FROM information_schema.columns 
      WHERE table_name = 'green_r'
        AND (column_name IN ('area_sq_m', 'area_hecta', 'area_r') 
             OR data_type LIKE '%geometry%')
    `;
    
    const checkResult = await pool.query(checkQuery);
    console.log('green_r表相关字段:', checkResult.rows);
    
    let areaQuery;
    let calculationMethod = '使用area_sq_m字段';
    
    const geomColumns = checkResult.rows.filter(r => r.data_type === 'USER-DEFINED');
    
    if (geomColumns.length > 0) {
      const geomColumn = geomColumns[0].column_name;
      areaQuery = `
        SELECT 
          COUNT(*) as feature_count,
          SUM(ST_Area(${geomColumn}::geography)) as total_area_m2,
          SUM(area_sq_m) as stored_area_sq_m,
          SUM(area_hecta) as stored_area_ha,
          SUM(area_r) as stored_area_r
        FROM green_r
        WHERE ${geomColumn} IS NOT NULL
      `;
      calculationMethod = `PostGIS计算（${geomColumn}字段）`;
    } else if (checkResult.rows.some(r => r.column_name === 'area_sq_m')) {
      areaQuery = `
        SELECT 
          COUNT(*) as feature_count,
          SUM(area_sq_m) as total_area_m2,
          SUM(area_sq_m) / 10000 as total_area_ha,
          SUM(area_hecta) as stored_area_ha,
          SUM(area_r) as stored_area_r
        FROM green_r
      `;
      calculationMethod = '使用area_sq_m字段';
    } else {
      throw new Error('green_r表没有找到面积字段或几何字段');
    }
    
    const result = await pool.query(areaQuery);
    const row = result.rows[0];
    const totalAreaM2 = parseFloat(row.total_area_m2 || 0);
    const totalAreaHa = totalAreaM2 / 10000;
    const totalAreaKm2 = totalAreaM2 / 1000000;
    
    const storedAreaHa = parseFloat(row.stored_area_ha || 0);
    const discrepancy = storedAreaHa > 0 ? Math.abs(totalAreaHa - storedAreaHa) / storedAreaHa : 0;
    
    res.json({
      success: true,
      data: {
        feature_count: parseInt(row.feature_count || 0),
        total_area_m2: totalAreaM2.toFixed(2),
        total_area_ha: totalAreaHa.toFixed(2),
        total_area_km2: totalAreaKm2.toFixed(4),
        stored_area_sq_m: parseFloat(row.stored_area_sq_m || 0).toFixed(2),
        stored_area_ha: storedAreaHa.toFixed(2),
        stored_area_r: parseFloat(row.stored_area_r || 0).toFixed(2),
        calculation_method: calculationMethod,
        data_quality: {
          calculated_vs_stored_ratio: storedAreaHa > 0 ? (totalAreaHa / storedAreaHa).toFixed(3) : 'N/A',
          discrepancy_percentage: (discrepancy * 100).toFixed(1),
          assessment: discrepancy > 0.1 ? '计算值与存储值差异较大' : '计算值与存储值基本一致'
        }
      },
      message: `遥感绿地数据：共 ${row.feature_count || 0} 个要素，总面积 ${totalAreaHa.toFixed(2)} 公顷（${calculationMethod}）`
    });
    
  } catch (err) {
    console.error('遥感面积计算失败:', err);
    res.status(500).json({ 
      error: '遥感面积计算失败',
      details: err.message
    });
  }
});

// 6. 叠加分析
app.post('/api/overlap', async (req, res) => {
  try {
    console.log('🔍 执行叠加分析...');
    const { bufferDistance = 0 } = req.body;
    
    const countQuery = `
      SELECT 
        (SELECT COUNT(*) FROM green_v) as v_count,
        (SELECT COUNT(*) FROM green_r) as r_count
    `;
    const countResult = await pool.query(countQuery);
    console.log('数据统计:', countResult.rows[0]);
    
    if (countResult.rows[0].v_count === 0 || countResult.rows[0].r_count === 0) {
      return res.json({
        success: false,
        error: '数据为空',
        v_count: countResult.rows[0].v_count,
        r_count: countResult.rows[0].r_count
      });
    }
    
    const simpleTestQuery = `
      SELECT COUNT(*) as intersect_count
      FROM green_v v, green_r r 
      WHERE ST_Intersects(v.wkb_geometry, r.wkb_geometry)
      LIMIT 1
    `;
    
    const simpleResult = await pool.query(simpleTestQuery);
    console.log('简单相交测试结果:', simpleResult.rows[0]);
    
    if (parseInt(simpleResult.rows[0].intersect_count) === 0) {
      console.log('警告：两个数据集没有直接交集');
      
      if (bufferDistance > 0) {
        const query = `
          SELECT COUNT(*) as buffer_intersect_count
          FROM green_v v, green_r r 
          WHERE ST_Intersects(
            ST_Buffer(v.wkb_geometry::geography, ${bufferDistance})::geometry,
            ST_Buffer(r.wkb_geometry::geography, ${bufferDistance})::geometry
          )
          LIMIT 1
        `;
        
        const bufferResult = await pool.query(query);
        console.log('缓冲相交测试结果:', bufferResult.rows[0]);
        
        return res.json({
          success: true,
          data: {
            total_overlap_sqm: '0.00',
            total_overlap_ha: '0.00',
            overlap_count: 0,
            buffer_distance_m: bufferDistance,
            direct_intersect_count: simpleResult.rows[0].intersect_count,
            buffer_intersect_count: bufferResult.rows[0].buffer_intersect_count
          },
          message: `两个数据集没有直接重叠。缓冲${bufferDistance}米后测试: ${bufferResult.rows[0].buffer_intersect_count}个可能重叠`
        });
      }
    }
    
    const result = await pool.query(`
      WITH intersection AS (
        SELECT 
          ST_Intersection(v.wkb_geometry, r.wkb_geometry) as overlap_geom,
          ST_Area(ST_Intersection(v.wkb_geometry, r.wkb_geometry)::geography) as overlap_area,
          v.name
        FROM green_v v
        INNER JOIN green_r r ON ST_Intersects(v.wkb_geometry, r.wkb_geometry)
        WHERE ST_Area(ST_Intersection(v.wkb_geometry, r.wkb_geometry)::geography) > 0
      )
      SELECT 
        SUM(overlap_area) as total_overlap_sqm,
        SUM(overlap_area) / 10000 as total_overlap_ha,
        COUNT(*) as overlap_count
      FROM intersection
    `);
    
    const row = result.rows[0];
    res.json({
      success: true,
      data: {
        total_overlap_sqm: parseFloat(row.total_overlap_sqm || 0).toFixed(2),
        total_overlap_ha: parseFloat(row.total_overlap_ha || 0).toFixed(2),
        overlap_count: parseInt(row.overlap_count || 0)
      },
      message: `叠加分析：找到 ${row.overlap_count || 0} 个重叠区域，重叠总面积 ${parseFloat(row.total_overlap_ha || 0).toFixed(2)} 公顷`
    });
    
  } catch (err) {
    console.error('叠加分析失败:', err);
    res.status(500).json({ 
      error: '叠加分析失败',
      details: err.message 
    });
  }
});

// 7. 搜索功能
app.get('/api/search', async (req, res) => {
  try {
    const { name } = req.query;
    
    if (!name) {
      return res.json({
        success: true,
        count: 0,
        data: [],
        message: '请输入搜索关键词'
      });
    }
    
    console.log(`🔎 搜索: ${name}`);
    
    const result = await pool.query(`
      SELECT 
        ogc_fid as id, 
        name, 
        area_v as area,
        ST_AsGeoJSON(wkb_geometry) as geometry 
      FROM green_v 
      WHERE name ILIKE $1
      LIMIT 50
    `, [`%${name}%`]);
    
    const geojson = {
      type: 'FeatureCollection',
      features: result.rows.map(row => ({
        type: 'Feature',
        geometry: row.geometry ? JSON.parse(row.geometry) : null,
        properties: {
          id: row.id,
          name: row.name || '未命名',
          area: row.area || 0
        }
      }))
    };
    
    res.json({
      success: true,
      count: result.rowCount,
      data: geojson.features,
      message: `找到 ${result.rowCount} 个匹配结果`
    });
    
  } catch (err) {
    console.error('搜索失败:', err);
    res.status(500).json({ error: err.message });
  }
});

// ========== 新增API端点 ==========

// 8. 测试所有API端点
app.get('/api/test-all', (req, res) => {
  res.json({
    success: true,
    message: '城市数据API运行正常',
    server_time: new Date().toISOString(),
    available_endpoints: [
      'GET  /health',
      'GET  /api/green-v',
      'GET  /api/green-r', 
      'GET  /api/area/v',
      'GET  /api/area/r',
      'GET  /api/search?name=xxx',
      'POST /api/overlap',
      'GET  /api/all-city-data',
      'GET  /api/search-all?keyword=xxx',
      'GET  /api/data-by-category?category=xxx',
      'GET  /api/database-info',
      'GET  /api/green-space-v'
    ]
  });
});

// 9. 获取所有城市数据
app.get('/api/all-city-data', async (req, res) => {
  try {
    console.log('🌆 查询所有城市数据...');
    
    // 首先尝试查询green_space_v表（有659条数据）
    let features = [];
    let tableStats = {};
    
    try {
      const result = await pool.query(`
        SELECT 
          gid as id, 
          name, 
          shape_area as area,
          fclass as type,
          ST_AsGeoJSON(wkb_geometry) as geometry 
        FROM green_space_v
        WHERE wkb_geometry IS NOT NULL
        ORDER BY gid
        LIMIT 1000
      `);
      
      features = result.rows.map(row => {
        const name = row.name || '';
        let category = '绿地';
        
        // 根据名称自动分类
        if (name.includes('路') || name.includes('道') || name.includes('街')) {
          category = '道路';
        } else if (name.includes('楼') || name.includes('房') || name.includes('筑')) {
          category = '建筑';
        } else if (name.includes('河') || name.includes('湖') || name.includes('水')) {
          category = '水体';
        } else if (name.includes('地') || name.includes('田') || name.includes('场')) {
          category = '土地利用';
        }
        
        return {
          type: 'Feature',
          geometry: row.geometry ? JSON.parse(row.geometry) : null,
          properties: {
            id: row.id,
            name: row.name || `未命名_${row.id}`,
            area: row.area || 0,
            type: row.type || category,
            source_table: 'green_space_v',
            data_category: category
          }
        };
      });
      
      tableStats['green_space_v'] = features.length;
      console.log(`  green_space_v: ${features.length} 条记录`);
      
    } catch (tableErr) {
      console.log('green_space_v查询失败:', tableErr.message);
    }
    
    // 如果green_space_v没有数据，尝试green_v
    if (features.length === 0) {
      try {
        const result = await pool.query(`
          SELECT 
            ogc_fid as id, 
            name, 
            area_v as area,
            ST_AsGeoJSON(wkb_geometry) as geometry 
          FROM green_v
          WHERE wkb_geometry IS NOT NULL
          LIMIT 100
        `);
        
        features = result.rows.map(row => ({
          type: 'Feature',
          geometry: row.geometry ? JSON.parse(row.geometry) : null,
          properties: {
            id: row.id,
            name: row.name || '未命名',
            area: row.area || 0,
            type: '绿地',
            source_table: 'green_v',
            data_category: '绿地'
          }
        }));
        
        tableStats['green_v'] = features.length;
        console.log(`  green_v: ${features.length} 条记录`);
        
      } catch (tableErr) {
        console.log('green_v查询失败:', tableErr.message);
      }
    }
    
    const geojson = {
      type: 'FeatureCollection',
      features: features,
      metadata: {
        total_features: features.length,
        table_stats: tableStats,
        timestamp: new Date().toISOString(),
        note: features.length > 0 ? '数据加载成功' : '数据库中暂无数据'
      }
    };
    
    console.log(`✅ 返回总计 ${features.length} 个城市要素`);
    res.json(geojson);
    
  } catch (err) {
    console.error('查询所有城市数据失败:', err);
    res.status(500).json({ 
      success: false,
      error: '数据查询失败',
      details: err.message,
      message: '请检查数据库连接'
    });
  }
});

// 10. 增强版搜索功能
app.get('/api/search-all', async (req, res) => {
  try {
    const { keyword, category } = req.query;
    
    if (!keyword) {
      return res.json({
        success: true,
        count: 0,
        data: [],
        message: '请输入搜索关键词'
      });
    }
    
    console.log(`🔍 全库搜索: "${keyword}"`);
    
    const searchResults = [];
    let totalCount = 0;
    
    // 搜索green_space_v表
    try {
      const result = await pool.query(`
        SELECT 
          gid as id, 
          name, 
          shape_area as area,
          fclass as type,
          ST_AsGeoJSON(wkb_geometry) as geometry 
        FROM green_space_v 
        WHERE name ILIKE $1 OR fclass ILIKE $1
        ORDER BY name
        LIMIT 100
      `, [`%${keyword}%`]);
      
      const features = result.rows.map(row => {
        const name = row.name || '';
        let dataCategory = '绿地';
        
        if (name.includes('路') || name.includes('道')) dataCategory = '道路';
        if (name.includes('楼') || name.includes('房')) dataCategory = '建筑';
        if (name.includes('河') || name.includes('湖')) dataCategory = '水体';
        
        return {
          type: 'Feature',
          geometry: row.geometry ? JSON.parse(row.geometry) : null,
          properties: {
            id: row.id,
            name: row.name || `未命名_${row.id}`,
            area: row.area || 0,
            type: row.type || dataCategory,
            source_table: 'green_space_v',
            data_category: dataCategory
          }
        };
      });
      
      searchResults.push(...features);
      totalCount += features.length;
      console.log(`  green_space_v: 找到 ${features.length} 个匹配项`);
      
    } catch (err) {
      console.log('搜索green_space_v失败:', err.message);
    }
    
    // 搜索green_v表
    try {
      const result = await pool.query(`
        SELECT 
          ogc_fid as id, 
          name, 
          area_v as area,
          ST_AsGeoJSON(wkb_geometry) as geometry 
        FROM green_v 
        WHERE name ILIKE $1
        LIMIT 50
      `, [`%${keyword}%`]);
      
      const features = result.rows.map(row => ({
        type: 'Feature',
        geometry: row.geometry ? JSON.parse(row.geometry) : null,
        properties: {
          id: row.id,
          name: row.name || '未命名',
          area: row.area || 0,
          type: '绿地',
          source_table: 'green_v',
          data_category: '绿地'
        }
      }));
      
      searchResults.push(...features);
      totalCount += features.length;
      console.log(`  green_v: 找到 ${features.length} 个匹配项`);
      
    } catch (err) {
      console.log('搜索green_v失败:', err.message);
    }
    
    // 统计分类
    const categories = {};
    searchResults.forEach(f => {
      const cat = f.properties.data_category;
      categories[cat] = (categories[cat] || 0) + 1;
    });
    
    res.json({
      success: true,
      count: totalCount,
      data: searchResults,
      categories: categories,
      message: `找到 ${totalCount} 个匹配"${keyword}"的结果`
    });
    
  } catch (err) {
    console.error('全库搜索失败:', err);
    res.status(500).json({ 
      success: false,
      error: '搜索失败',
      details: err.message
    });
  }
});

// 11. 按类别获取数据（增强版）
app.get('/api/data-by-category', async (req, res) => {
  try {
    const { category } = req.query;
    
    if (!category) {
      return res.status(400).json({ 
        success: false,
        error: '请指定类别参数' 
      });
    }
    
    console.log(`📋 查询 ${category} 数据...`);
    
    let features = [];
    let sourceTable = '';
    let query = '';
    
    // 根据类别选择查询的表和字段
    switch(category) {
      case '绿地':
        // 查询 green_space_v 表
        query = `
          SELECT 
            gid as id, 
            name, 
            shape_area as area,
            fclass as type,
            ST_AsGeoJSON(wkb_geometry) as geometry 
          FROM green_space_v
          WHERE wkb_geometry IS NOT NULL
            AND (fclass ILIKE '%green%' OR fclass ILIKE '%park%' OR name ILIKE '%绿%' OR name ILIKE '%园%')
          ORDER BY gid
          LIMIT 500
        `;
        sourceTable = 'green_space_v';
        break;
        
      case '道路':
        // 查询 roads 表
        query = `
          SELECT 
            ogc_fid as id, 
            name, 
            ST_Length(wkb_geometry::geography) as length,
            'road' as type,
            ST_AsGeoJSON(wkb_geometry) as geometry 
          FROM roads
          WHERE wkb_geometry IS NOT NULL
          ORDER BY ogc_fid
          LIMIT 500
        `;
        sourceTable = 'roads';
        break;
        
      case '土地利用':
        // 查询 landuse 表
        query = `
          SELECT 
            ogc_fid as id, 
            name, 
            ST_Area(wkb_geometry::geography) as area,
            fclass as type,
            ST_AsGeoJSON(wkb_geometry) as geometry 
          FROM landuse
          WHERE wkb_geometry IS NOT NULL
          ORDER BY ogc_fid
          LIMIT 500
        `;
        sourceTable = 'landuse';
        break;
        
      case '建筑':
        // 如果没有 buildings 表，从 green_space_v 中筛选建筑类
        query = `
          SELECT 
            gid as id, 
            name, 
            shape_area as area,
            fclass as type,
            ST_AsGeoJSON(wkb_geometry) as geometry 
          FROM green_space_v
          WHERE wkb_geometry IS NOT NULL
            AND (fclass ILIKE '%building%' OR name ILIKE '%楼%' OR name ILIKE '%房%')
          ORDER BY gid
          LIMIT 500
        `;
        sourceTable = 'green_space_v';
        break;
        
      case '水体':
        // 从 green_space_v 中筛选水体类
        query = `
          SELECT 
            gid as id, 
            name, 
            shape_area as area,
            fclass as type,
            ST_AsGeoJSON(wkb_geometry) as geometry 
          FROM green_space_v
          WHERE wkb_geometry IS NOT NULL
            AND (fclass ILIKE '%water%' OR name ILIKE '%河%' OR name ILIKE '%湖%' OR name ILIKE '%水%')
          ORDER BY gid
          LIMIT 500
        `;
        sourceTable = 'green_space_v';
        break;
        
      default:
        return res.json({
          type: 'FeatureCollection',
          features: [],
          metadata: {
            category: category,
            total_features: 0,
            timestamp: new Date().toISOString(),
            note: `不支持的类别: ${category}`
          }
        });
    }
    
    try {
      const result = await pool.query(query);
      
      features = result.rows.map(row => ({
        type: 'Feature',
        geometry: row.geometry ? JSON.parse(row.geometry) : null,
        properties: {
          id: row.id,
          name: row.name || `${category}_${row.id}`,
          area: row.area || row.length || 0,
          type: row.type || category,
          source_table: sourceTable,
          data_category: category
        }
      }));
      
      console.log(`  ${sourceTable}: 找到 ${features.length} 条记录`);
      
    } catch (queryError) {
      console.log(`查询 ${sourceTable} 表失败:`, queryError.message);
      
      // 如果查询失败，尝试备选方案
      if (category === '道路' || category === '土地利用') {
        console.log(`尝试从 green_space_v 表中筛选 ${category} 数据...`);
        
        const fallbackQuery = `
          SELECT 
            gid as id, 
            name, 
            shape_area as area,
            fclass as type,
            ST_AsGeoJSON(wkb_geometry) as geometry 
          FROM green_space_v
          WHERE wkb_geometry IS NOT NULL
            AND (
              ${category === '道路' ? "fclass ILIKE '%road%' OR name ILIKE '%路%' OR name ILIKE '%道%'" : ""}
              ${category === '土地利用' ? "fclass ILIKE '%land%' OR name ILIKE '%地%' OR name ILIKE '%田%'" : ""}
            )
          ORDER BY gid
          LIMIT 200
        `;
        
        try {
          const fallbackResult = await pool.query(fallbackQuery);
          features = fallbackResult.rows.map(row => ({
            type: 'Feature',
            geometry: row.geometry ? JSON.parse(row.geometry) : null,
            properties: {
              id: row.id,
              name: row.name || `${category}_${row.id}`,
              area: row.area || 0,
              type: row.type || category,
              source_table: 'green_space_v',
              data_category: category,
              note: '从green_space_v表中筛选'
            }
          }));
          
          sourceTable = 'green_space_v';
          console.log(`  备选方案: 找到 ${features.length} 条记录`);
        } catch (fallbackError) {
          console.log('备选方案也失败:', fallbackError.message);
        }
      }
    }
    
    res.json({
      type: 'FeatureCollection',
      features: features,
      metadata: {
        category: category,
        total_features: features.length,
        source_table: sourceTable,
        timestamp: new Date().toISOString(),
        note: features.length === 0 ? 
              `数据库中暂无${category}数据，请检查相关表结构` : 
              `数据来自 ${sourceTable} 表`
      }
    });
    
  } catch (err) {
    console.error('按类别查询失败:', err);
    res.status(500).json({ 
      success: false,
      error: '查询失败',
      details: err.message
    });
  }
});

// 12. 数据库信息API
app.get('/api/database-info', async (req, res) => {
  try {
    console.log('🔍 查询数据库信息...');
    
    // 查询所有表
    const tablesResult = await pool.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
        AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);
    
    const tables = [];
    
    for (const row of tablesResult.rows) {
      const tableName = row.table_name;
      
      try {
        // 获取记录数
        const countResult = await pool.query(`SELECT COUNT(*) as count FROM ${tableName}`);
        const rowCount = parseInt(countResult.rows[0].count);
        
        // 获取前5个列的信息
        const columnsResult = await pool.query(`
          SELECT column_name, data_type
          FROM information_schema.columns
          WHERE table_name = $1
          ORDER BY ordinal_position
          LIMIT 5
        `, [tableName]);
        
        // 检查是否有几何字段
        const geomQuery = `
          SELECT f_geometry_column
          FROM geometry_columns
          WHERE f_table_name = $1
        `;
        
        const geomResult = await pool.query(geomQuery, [tableName]);
        const hasGeometry = geomResult.rowCount > 0;
        
        tables.push({
          table_name: tableName,
          row_count: rowCount,
          columns: columnsResult.rows,
          has_geometry: hasGeometry,
          geometry_column: hasGeometry ? geomResult.rows[0].f_geometry_column : null
        });
        
      } catch (tableErr) {
        console.log(`查询表 ${tableName} 信息失败:`, tableErr.message);
        tables.push({
          table_name: tableName,
          row_count: 0,
          columns: [],
          has_geometry: false,
          error: tableErr.message
        });
      }
    }
    
    res.json({
      success: true,
      database: process.env.DB_NAME,
      total_tables: tables.length,
      tables: tables,
      spatial_tables: tables.filter(t => t.has_geometry).length,
      message: `发现 ${tables.length} 个表，其中 ${tables.filter(t => t.has_geometry).length} 个包含空间数据`
    });
    
  } catch (err) {
    console.error('数据库信息查询失败:', err);
    res.status(500).json({ 
      success: false,
      error: '数据库信息查询失败',
      details: err.message
    });
  }
});

// 13. 专门获取green_space_v数据
app.get('/api/green-space-v', async (req, res) => {
  try {
    console.log('📊 查询green_space_v表数据...');
    
    const result = await pool.query(`
      SELECT 
        gid as id, 
        name, 
        shape_area as area,
        fclass as type,
        ST_AsGeoJSON(wkb_geometry) as geometry 
      FROM green_space_v
      WHERE wkb_geometry IS NOT NULL
      ORDER BY gid
      LIMIT 1000
    `);
    
    const geojson = {
      type: 'FeatureCollection',
      features: result.rows.map(row => ({
        type: 'Feature',
        geometry: row.geometry ? JSON.parse(row.geometry) : null,
        properties: {
          id: row.id,
          name: row.name || '未命名',
          area: row.area || 0,
          type: row.type || '绿地'
        }
      }))
    };
    
    console.log(`✅ 返回 ${geojson.features.length} 个要素`);
    res.json(geojson);
    
  } catch (err) {
    console.error('查询失败:', err);
    res.status(500).json({ 
      error: '数据库查询失败',
      details: err.message 
    });
  }
});

// 启动服务器
app.listen(PORT, () => {
  console.log(`
============================================
🏙️  城市空间分析系统启动成功！
📍  地址: http://localhost:${PORT}
📊  数据库: ${process.env.DB_NAME}
============================================
📡  可用API端点:
  GET  /health              - 健康检查
  GET  /api/test-all        - 测试所有端点
  GET  /api/green-v         - 绿地矢量数据
  GET  /api/green-r         - 遥感绿地数据
  GET  /api/green-space-v   - green_space_v数据
  GET  /api/area/v          - 计算矢量面积
  GET  /api/area/r          - 计算遥感面积
  GET  /api/search          - 搜索绿地
  GET  /api/search-all      - 增强搜索
  POST /api/overlap         - 叠加分析
  GET  /api/all-city-data   - 所有城市数据
  GET  /api/data-by-category- 按类别数据
  GET  /api/database-info   - 数据库信息
============================================
  `);
});

// 错误处理
process.on('SIGINT', async () => {
  console.log('\n正在关闭数据库连接...');
  await pool.end();
  process.exit(0);
});