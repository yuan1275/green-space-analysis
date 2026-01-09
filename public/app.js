// app.js - 绿地空间分析系统（简化版）
// 面积计算调用后端API，叠加分析使用Turf.js

// 全局变量
let map;
let vectorLayer = null;
let rasterLayer = null;
let overlapLayer = null;
let vectorGeoJSON = null;
let rasterGeoJSON = null;
let cityDataLayer = null;
let searchResultsLayer = null;
let allCityData = null;
// ========== 初始化地图 ==========
function initMap() {
    console.log('初始化地图...');
    
    map = L.map('map').setView([30.81, 103.88], 12);
    
    L.tileLayer('https://{s}.tile.osm.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
        subdomains: ['a', 'b', 'c'],
        maxZoom: 19
    }).addTo(map);
    
    console.log('✅ 地图初始化完成');
    updateStatus('地图已加载，请加载数据');
    
    initLayerControls();
}
async function loadAllCityData() {
    try {
        updateStatus('正在加载所有城市数据...');
        
        const response = await fetch('/api/all-city-data');
        if (!response.ok) throw new Error(`API错误: ${response.status}`);
        const result = await response.json();
        
        console.log(`✅ 所有城市数据: ${result.features?.length || 0} 个要素`);
        
        // 🟢 关键修复：先清除旧的 cityDataLayer
        if (cityDataLayer) {
            map.removeLayer(cityDataLayer);
            cityDataLayer = null;
        }
        
        // 🟢 关键修复：确保赋值给变量
        cityDataLayer = L.geoJSON(result, {
            style: function(feature) {
                return getStyleByCategory(feature.properties.data_category);
            },
            onEachFeature: function(feature, layer) {
                if (feature.properties) {
                    const props = feature.properties;
                    const popupContent = createPopupContent(props);
                    
                    layer.bindTooltip(`
                        <div style="max-width:200px">
                            <b>${props.name}</b><br>
                            <small>${props.data_category} • ${props.source_table}</small>
                        </div>
                    `);
                    
                    layer.bindPopup(popupContent);
                }
            }
        }).addTo(map);  // 🟢 这里赋值给了 cityDataLayer
        
        // 自动调整视图
        if (cityDataLayer.getBounds().isValid()) {
            map.fitBounds(cityDataLayer.getBounds());
        }
        
        // 显示统计信息
        showCityDataStats(result);
        
        updateStatus(`所有城市数据加载完成: ${result.features?.length || 0} 个要素`);
        
    } catch (error) {
        console.error('❌ 城市数据加载失败:', error);
        updateStatus(`数据加载失败: ${error.message}`);
        showError(`数据加载失败: ${error.message}`);
    }
}

// ========== 2. 增强版搜索功能 ==========
async function searchAllCityData() {
    const searchInput = document.getElementById('searchName');
    const searchTerm = searchInput.value.trim();
    const categorySelect = document.getElementById('searchCategory');
    const category = categorySelect ? categorySelect.value : '';
    
    if (!searchTerm) {
        showError('请输入搜索关键词');
        return;
    }
    
    updateStatus(`正在搜索: "${searchTerm}"...`);
    
    // 清除之前的搜索结果
    if (searchResultsLayer) {
        map.removeLayer(searchResultsLayer);
        searchResultsLayer = null;
    }
    
    // 构建查询URL
    let url = `/api/search-all?keyword=${encodeURIComponent(searchTerm)}`;
    if (category) {
        url += `&category=${encodeURIComponent(category)}`;
    }
    
    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`搜索API错误: ${response.status}`);
        const result = await response.json();
        
        console.log('搜索结果:', result);
        
        if (result.success && result.count > 0) {
            // 显示搜索结果统计
            displaySearchResults(result, searchTerm);
            
            // 在地图上高亮显示搜索结果
            displaySearchResultsOnMap(result.data);
            
            updateStatus(`搜索完成: 找到 ${result.count} 个匹配项`);
        } else {
            document.getElementById('searchResult').innerHTML = `
                <div style="color:#f39c12">
                    <strong>🔍 搜索结果</strong><br>
                    未找到匹配"${searchTerm}"的数据<br>
                    <small>尝试其他关键词或检查拼写</small>
                </div>
            `;
            updateStatus(`搜索完成: 未找到匹配"${searchTerm}"的数据`);
        }
        
    } catch (error) {
        console.error('搜索失败:', error);
        document.getElementById('searchResult').innerHTML = `
            <div style="color:#e74c3c">
                <strong>🔍 搜索失败</strong><br>
                ${error.message}<br>
                <small>请检查网络连接</small>
            </div>
        `;
        updateStatus(`搜索失败: ${error.message}`);
    }
}

// ========== 3. 按类别加载数据 ==========
async function loadDataByCategory(category) {
    try {
        updateStatus(`正在加载${category}数据...`);
        
        const response = await fetch(`/api/data-by-category?category=${encodeURIComponent(category)}`);
        if (!response.ok) throw new Error(`API错误: ${response.status}`);
        const result = await response.json();
        
        console.log(`${category}数据:`, result.features?.length || 0, '个要素');
        
        // 创建类别图层
        const categoryLayer = L.geoJSON(result, {
            style: getStyleByCategory(category),
            onEachFeature: function(feature, layer) {
                if (feature.properties) {
                    const props = feature.properties;
                    layer.bindTooltip(`<b>${props.name}</b><br><small>${category}</small>`);
                }
            }
        }).addTo(map);
        
        // 添加到图层控制
        addLayerToControls(category, categoryLayer);
        
        // 调整视图
        if (categoryLayer.getBounds().isValid()) {
            map.fitBounds(categoryLayer.getBounds());
        }
        
        updateStatus(`${category}数据加载完成: ${result.features?.length || 0} 个要素`);
        
    } catch (error) {
        console.error(`❌ ${category}数据加载失败:`, error);
        showError(`${category}数据加载失败: ${error.message}`);
    }
}

// ========== 工具函数 ==========
// 终极清理函数 - 强制清除所有非底图图层
function forceClearAllLayers() {
    console.log('⚡ 执行强制清理...');
    
    // 记录开始状态
    const startLayers = Object.keys(map._layers).length;
    console.log(`开始时有 ${startLayers} 个图层`);
    
    // 清理所有已知变量
    const layerVariables = [
        'vectorLayer', 'rasterLayer', 'overlapLayer',
        'allGreenLayer', 'cityDataLayer', 'searchLayer',
        'searchResultsLayer', 'mockCityLayer'
    ];
    
    layerVariables.forEach(varName => {
        if (window[varName]) {
            console.log(`清理变量: ${varName}`);
            try {
                map.removeLayer(window[varName]);
                window[varName] = null;
            } catch (e) {
                // 忽略错误
            }
        }
    });
    
    // 强制清理所有非底图图层
    const layerIds = Object.keys(map._layers);
    let removedCount = 0;
    
    layerIds.forEach(id => {
        const layer = map._layers[id];
        
        // 检查是否是底图（应该保留）
        const isTileLayer = layer._url && (
            layer._url.includes('tile') || 
            layer._url.includes('osm') ||
            layer._url.includes('openstreetmap')
        );
        
        if (!isTileLayer) {
            try {
                map.removeLayer(layer);
                removedCount++;
                console.log(`  移除图层 ${id}`);
            } catch (error) {
                console.log(`  移除图层 ${id} 失败:`, error.message);
            }
        }
    });
    
    // 清除所有弹出窗口和工具提示
    map.eachLayer(function(layer) {
        try {
            if (layer.closePopup) layer.closePopup();
            if (layer.closeTooltip) layer.closeTooltip();
            if (layer.unbindPopup) layer.unbindPopup();
            if (layer.unbindTooltip) layer.unbindTooltip();
        } catch (e) {
            // 忽略错误
        }
    });
    
    // 清除地图事件
    map.off('click popupopen popupclose');
    
    // 重置状态
    const endLayers = Object.keys(map._layers).length;
    console.log(`清理完成: 移除了 ${removedCount} 个图层`);
    console.log(`剩余 ${endLayers} 个图层（应该是1-2个底图）`);
    
    // 更新界面
    updateStatus(`强制清理完成: 移除了 ${removedCount} 个图层`);
    
    // 显示结果
    if (endLayers <= 2) {
        showNotification('✅ 清理成功！', 'success');
    } else {
        showNotification(`⚠️ 清理不完全，还有 ${endLayers} 个图层`, 'warning');
    }
    
    return removedCount;
}

// 辅助函数：显示通知
function showNotification(message, type = 'info') {
    const colors = {
        'success': '#27ae60',
        'warning': '#f39c12',
        'error': '#e74c3c',
        'info': '#3498db'
    };
    
    // 创建通知元素
    const notification = document.createElement('div');
    notification.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        padding: 12px 20px;
        background: ${colors[type] || '#3498db'};
        color: white;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.2);
        z-index: 10000;
        font-size: 14px;
        max-width: 300px;
        animation: slideIn 0.3s ease;
    `;
    
    // 添加动画样式
    const style = document.createElement('style');
    style.textContent = `
        @keyframes slideIn {
            from { transform: translateX(100%); opacity: 0; }
            to { transform: translateX(0); opacity: 1; }
        }
    `;
    document.head.appendChild(style);
    
    notification.textContent = message;
    document.body.appendChild(notification);
    
    // 3秒后移除
    setTimeout(() => {
        notification.style.animation = 'slideOut 0.3s ease';
        setTimeout(() => {
            document.body.removeChild(notification);
        }, 300);
    }, 3000);
}
function getStyleByCategory(category) {
    const styles = {
        '绿地': { color: '#27ae60', weight: 2, fillColor: '#2ecc71', fillOpacity: 0.4 },
        '建筑': { color: '#e74c3c', weight: 1, fillColor: '#c0392b', fillOpacity: 0.3 },
        '道路': { color: '#7f8c8d', weight: 3, fillColor: '#95a5a6', fillOpacity: 0.6 },
        '水体': { color: '#3498db', weight: 1, fillColor: '#2980b9', fillOpacity: 0.3 },
        '土地利用': { color: '#9b59b6', weight: 1, fillColor: '#8e44ad', fillOpacity: 0.2 },
        '其他': { color: '#f39c12', weight: 1, fillColor: '#f1c40f', fillOpacity: 0.2 }
    };
    
    return styles[category] || styles['其他'];
}

function createPopupContent(properties) {
    return `
        <div style="min-width:250px">
            <h4 style="margin:0 0 10px 0;color:#2c3e50">${properties.name}</h4>
            <table style="width:100%;font-size:14px;border-collapse:collapse">
                <tr>
                    <td style="padding:4px;border-bottom:1px solid #eee"><strong>类别:</strong></td>
                    <td style="padding:4px;border-bottom:1px solid #eee">${properties.data_category}</td>
                </tr>
                <tr>
                    <td style="padding:4px;border-bottom:1px solid #eee"><strong>数据源:</strong></td>
                    <td style="padding:4px;border-bottom:1px solid #eee">${properties.source_table}</td>
                </tr>
                <tr>
                    <td style="padding:4px;border-bottom:1px solid #eee"><strong>类型:</strong></td>
                    <td style="padding:4px;border-bottom:1px solid #eee">${properties.type}</td>
                </tr>
                <tr>
                    <td style="padding:4px"><strong>ID:</strong></td>
                    <td style="padding:4px">${properties.id}</td>
                </tr>
            </table>
            <hr style="margin:10px 0">
            <div style="font-size:12px;color:#666">
                <i>点击地图其他位置关闭此窗口</i>
            </div>
        </div>
    `;
}

function displaySearchResultsOnMap(features) {
    if (!features || features.length === 0) return;
    
    // 创建搜索结果图层
    searchResultsLayer = L.geoJSON(features, {
        style: {
            color: '#e74c3c',  // 红色边框，高亮显示
            weight: 3,
            opacity: 0.9,
            fillColor: '#e74c3c',
            fillOpacity: 0.2
        },
        onEachFeature: function(feature, layer) {
            if (feature.properties) {
                const props = feature.properties;
                layer.bindTooltip(`
                    <div style="max-width:200px">
                        <b style="color:#e74c3c">🔍 ${props.name}</b><br>
                        <small>${props.data_category} • 搜索结果</small>
                    </div>
                `);
                
                layer.bindPopup(createPopupContent(props));
            }
        }
    }).addTo(map);
    
    // 自动调整视图到搜索结果
    if (searchResultsLayer.getBounds().isValid()) {
        map.fitBounds(searchResultsLayer.getBounds(), {
            padding: [50, 50],
            maxZoom: 15
        });
    }
    
    console.log(`✅ 在地图上高亮显示 ${features.length} 个搜索结果`);
}

function displaySearchResults(result, searchTerm) {
    let categoriesHTML = '';
    if (result.categories) {
        categoriesHTML = Object.entries(result.categories)
            .map(([cat, count]) => `<span style="margin-right:10px;background:#ecf0f1;padding:2px 6px;border-radius:3px;">${cat}: ${count}</span>`)
            .join('');
    }
    
    document.getElementById('searchResult').innerHTML = `
        <div style="color:#2c3e50">
            <strong>🔍 搜索结果</strong><br>
            找到 <span style="color:#e74c3c;font-weight:bold">${result.count}</span> 个匹配"${searchTerm}"的要素<br>
            <div style="margin-top:5px;font-size:13px">
                ${categoriesHTML}
            </div>
            <hr style="margin:8px 0;border-color:#ddd">
            <div style="font-size:12px;color:#666">
                ✅ 搜索结果已用红色高亮显示在地图上<br>
                <small>点击要素查看详细信息</small>
            </div>
        </div>
    `;
}

function showCityDataStats(data) {
    const stats = data.metadata?.table_stats || {};
    const total = data.features?.length || 0;
    
    let statsHTML = `
        <div style="color:#2c3e50">
            <strong>📊 城市数据总览</strong><br>
            总要素数: ${total} 个<br>
            <hr style="margin:5px 0;border-color:#ddd">
            <strong>数据表统计:</strong><br>
    `;
    
    Object.entries(stats).forEach(([table, count]) => {
        const category = getCategoryByTable(table);
        const color = getCategoryColor(category);
        statsHTML += `<div style="margin:2px 0;padding-left:10px;border-left:3px solid ${color}">
            ${table}: ${count} 个</div>`;
    });
    
    statsHTML += `
            <hr style="margin:5px 0;border-color:#ddd">
            <small style="color:#666">
                💡 颜色说明:<br>
                <span style="color:#27ae60">■</span> 绿地 
                <span style="color:#e74c3c">■</span> 建筑 
                <span style="color:#7f8c8d">■</span> 道路<br>
                <span style="color:#3498db">■</span> 水体 
                <span style="color:#9b59b6">■</span> 土地利用
            </small>
        </div>
    `;
    
    document.getElementById('areaResult').innerHTML = statsHTML;
}

function getCategoryByTable(tableName) {
    const tableLower = tableName.toLowerCase();
    if (tableLower.includes('green')) return '绿地';
    if (tableLower.includes('build')) return '建筑';
    if (tableLower.includes('road')) return '道路';
    if (tableLower.includes('water')) return '水体';
    if (tableLower.includes('land')) return '土地利用';
    return '其他';
}
// 图层控制函数
function initLayerControls() {
    // 所有城市数据图层控制
    const showAllCityData = document.getElementById('showAllCityData');
    if (showAllCityData && cityDataLayer) {
        showAllCityData.onchange = function(e) {
            if (cityDataLayer) {
                e.target.checked ? map.addLayer(cityDataLayer) : map.removeLayer(cityDataLayer);
            }
        };
    }
    
    // 搜索结果图层控制
    const showSearchResults = document.getElementById('showSearchResults');
    if (showSearchResults && searchResultsLayer) {
        showSearchResults.onchange = function(e) {
            if (searchResultsLayer) {
                e.target.checked ? map.addLayer(searchResultsLayer) : map.removeLayer(searchResultsLayer);
            }
        };
    }
}

// 清除搜索图层
function clearSearchLayer() {
    if (searchResultsLayer) {
        map.removeLayer(searchResultsLayer);
        searchResultsLayer = null;
    }
    
    // 更新复选框
    const showSearchResults = document.getElementById('showSearchResults');
    if (showSearchResults) {
        showSearchResults.checked = false;
    }
    
    document.getElementById('searchResult').innerHTML = `
        <em>搜索结果已清除</em>
    `;
    
    updateStatus('搜索结果已清除');
}
function getCategoryColor(category) {
    const colors = {
        '绿地': '#27ae60',
        '建筑': '#e74c3c',
        '道路': '#7f8c8d',
        '水体': '#3498db',
        '土地利用': '#9b59b6',
        '其他': '#f39c12'
    };
    return colors[category] || '#95a5a6';
}

function addLayerToControls(layerName, layer) {
    // 实现图层控制功能
    // 这里可以添加代码来创建图层控制复选框
}
// ========== 数据加载函数 ==========
async function loadVectorData() {
    try {
        updateStatus('正在加载矢量数据...');
        
        const response = await fetch('/api/green-v');
        if (!response.ok) throw new Error(`API错误: ${response.status}`);
        vectorGeoJSON = await response.json();
        
        console.log(`✅ 矢量数据: ${vectorGeoJSON.features?.length || 0} 个要素`);
        
        // 清空旧图层
        if (vectorLayer) {
            map.removeLayer(vectorLayer);
        }
        
        // 创建新图层
        vectorLayer = L.geoJSON(vectorGeoJSON, {
            style: {
                color: '#27ae60',
                weight: 2,
                opacity: 0.8,
                fillColor: '#2ecc71',
                fillOpacity: 0.4
            },
            onEachFeature: function(feature, layer) {
                if (feature.properties) {
                    const info = `<b>${feature.properties.name || '未命名绿地'}</b>`;
                    layer.bindTooltip(info);
                }
            }
        }).addTo(map);
        
        // 自动调整视图
        if (vectorLayer.getBounds().isValid()) {
            map.fitBounds(vectorLayer.getBounds());
        }
        
        updateStatus(`矢量数据加载完成: ${vectorGeoJSON.features?.length || 0} 个要素`);
        
    } catch (error) {
        console.error('❌ 矢量数据加载失败:', error);
        updateStatus(`矢量数据加载失败: ${error.message}`);
        showError(`矢量数据加载失败: ${error.message}`);
    }
}

async function loadRasterData() {
    try {
        updateStatus('正在加载遥感数据...');
        
        const response = await fetch('/api/green-r');
        if (!response.ok) throw new Error(`API错误: ${response.status}`);
        rasterGeoJSON = await response.json();
        
        console.log(`✅ 遥感数据: ${rasterGeoJSON.features?.length || 0} 个要素`);
        
        // 清空旧图层
        if (rasterLayer) {
            map.removeLayer(rasterLayer);
        }
        
        // 创建新图层
        rasterLayer = L.geoJSON(rasterGeoJSON, {
            style: {
                color: '#3498db',
                weight: 1,
                opacity: 0.6,
                fillColor: '#2980b9',
                fillOpacity: 0.3
            },
            onEachFeature: function(feature, layer) {
                if (feature.properties) {
                    const info = `<b>遥感绿地</b><br>${feature.properties.class || '未分类'}`;
                    layer.bindTooltip(info);
                }
            }
        }).addTo(map);
        
        updateStatus(`遥感数据加载完成: ${rasterGeoJSON.features?.length || 0} 个要素`);
        
    } catch (error) {
        console.error('❌ 遥感数据加载失败:', error);
        updateStatus(`遥感数据加载失败: ${error.message}`);
        showError(`遥感数据加载失败: ${error.message}`);
    }
}

// ========== 面积计算函数（调用后端API）==========
async function calculateVectorArea() {
    try {
        updateStatus('正在计算矢量面积...');
        
        // 调用后端API
        const response = await fetch('/api/area/v');
        if (!response.ok) throw new Error(`API错误: ${response.status}`);
        const result = await response.json();
        
        console.log('矢量面积计算结果:', result);
        
        // 显示结果
        displayAreaResult('矢量', result);
        updateStatus(`矢量面积计算完成`);
        
    } catch (error) {
        console.error('❌ 矢量面积计算失败:', error);
        updateStatus(`面积计算失败: ${error.message}`);
        showError(`面积计算失败: ${error.message}`);
    }
}

async function calculateRasterArea() {
    try {
        updateStatus('正在计算遥感面积...');
        
        // 调用后端API
        const response = await fetch('/api/area/r');
        if (!response.ok) throw new Error(`API错误: ${response.status}`);
        const result = await response.json();
        
        console.log('遥感面积计算结果:', result);
        
        // 显示结果
        displayAreaResult('遥感', result);
        updateStatus(`遥感面积计算完成`);
        
    } catch (error) {
        console.error('❌ 遥感面积计算失败:', error);
        updateStatus(`面积计算失败: ${error.message}`);
        showError(`面积计算失败: ${error.message}`);
    }
}

// ========== 显示面积结果 ==========
function displayAreaResult(type, result) {
    console.log(`${type}面积返回结果:`, result);
    
    const title = `${type}绿地面积统计`;
    const color = type === '矢量' ? '#27ae60' : '#3498db';
    
    if (result.success && result.data) {
        const data = result.data;
        
        // 调试：显示所有可用的面积字段
        console.log('所有数据字段:', Object.keys(data));
        
        // 查找面积值 - 根据后端返回的字段名
        let areaHa = 0;
        
        if (type === '矢量') {
            // 矢量数据的字段名
            if (data.actual_total_ha !== undefined) {
                areaHa = parseFloat(data.actual_total_ha);
            } else if (data.total_area_ha !== undefined) {
                areaHa = parseFloat(data.total_area_ha);
            }
        } else if (type === '遥感') {
            // 遥感数据的字段名
            if (data.total_area_ha !== undefined) {
                areaHa = parseFloat(data.total_area_ha);
            } else if (data.calculated_total_ha !== undefined) {
                areaHa = parseFloat(data.calculated_total_ha);
            }
        }
        
        const areaKm2 = areaHa / 100;
        const count = data.feature_count || 0;
        
        console.log(`最终显示: ${areaHa} 公顷, ${areaKm2} 平方公里, ${count} 个要素`);
        
        // 验证面积合理性
        const expectedAreaKm2 = 438; // 郫都区总面积
        let warningHTML = '';
        
        if (areaKm2 > expectedAreaKm2 * 0.9) {
            warningHTML = `
                <div style="margin-top:10px;padding:8px;background:#fff3cd;border-left:4px solid #ffc107;color:#856404;">
                    <strong>⚠️ 面积较大</strong><br>
                    遥感绿地面积(${areaKm2.toFixed(1)} km²)接近郫都区总面积(438 km²)<br>
                    <small>这可能包含非绿地或计算重叠</small>
                </div>
            `;
        } else if (areaKm2 < expectedAreaKm2 * 0.1) {
            warningHTML = `
                <div style="margin-top:10px;padding:8px;background:#e8f4fd;border-left:4px solid #3498db;color:#2980b9;">
                    <strong>ℹ️ 面积说明</strong><br>
                    遥感检测的绿地面积(${areaKm2.toFixed(1)} km²)占郫都区总面积(${expectedAreaKm2} km²)的 ${(areaKm2/expectedAreaKm2*100).toFixed(1)}%<br>
                    <small>这是合理的遥感检测结果</small>
                </div>
            `;
        }
        
        const resultHTML = `
            <div style="color:${color}">
                <strong>📊 ${title}</strong><br>
                要素数量: ${count} 个<br>
                <small>计算方式: ${data.calculation_method || '后端数据库'}</small>
                <hr style="margin:5px 0;border-color:#ddd">
                <strong>总面积:</strong><br>
                <span style="font-size:1.2em">${areaHa.toFixed(2)}</span> 公顷<br>
                <small>(${areaKm2.toFixed(2)} 平方公里)</small>
                <hr style="margin:5px 0;border-color:#ddd">
                <small style="color:#666">
                    💡 郫都区参考总面积: 438 km²<br>
                    ${data.data_quality?.assessment || ''}
                </small>
            </div>
            ${warningHTML}
        `;
        
        document.getElementById('areaResult').innerHTML = resultHTML;
        
    } else {
        document.getElementById('areaResult').innerHTML = `
            <div style="color:#e74c3c">
                <strong>❌ ${title}失败</strong><br>
                ${result.error || '未知错误'}<br>
                <small>原始响应: ${JSON.stringify(result).substring(0, 200)}...</small>
            </div>
        `;
        console.error(`${type}面积显示错误:`, result);
    }
}

// ========== 叠加分析函数（使用Turf.js）==========
function performOverlapAnalysis() {
    if (!vectorGeoJSON || !rasterGeoJSON) {
        showError('请先加载矢量和遥感数据');
        return;
    }
    
    if (typeof turf === 'undefined') {
        showError('Turf.js未加载，无法进行叠加分析');
        return;
    }
    
    // 获取缓冲距离
    const bufferInput = document.getElementById('bufferDistance');
    const bufferDistance = parseInt(bufferInput.value) || 500;
    
    if (bufferDistance < 0) {
        showError('缓冲距离不能为负数');
        return;
    }
    
    updateStatus(`正在执行叠加分析，缓冲距离: ${bufferDistance}米...`);
    
    // 清空之前的重叠图层
    if (overlapLayer) {
        map.removeLayer(overlapLayer);
        overlapLayer = null;
    }
    
    // 缓冲距离转换为公里（Turf.js需要）
    const bufferKm = bufferDistance / 1000;
    let overlapCount = 0;
    let totalArea = 0;
    const overlaps = [];
    
    // 限制处理数量以提高性能
    const maxVectorFeatures = Math.min(10, vectorGeoJSON.features.length);
    const maxRasterFeatures = Math.min(100, rasterGeoJSON.features.length);
    
    for (let i = 0; i < maxVectorFeatures; i++) {
        const vectorFeature = vectorGeoJSON.features[i];
        
        try {
            // 创建缓冲区
            const buffered = turf.buffer(vectorFeature, bufferKm, { units: 'kilometers' });
            
            for (let j = 0; j < maxRasterFeatures; j++) {
                const rasterFeature = rasterGeoJSON.features[j];
                
                try {
                    const intersection = turf.intersect(buffered, rasterFeature);
                    
                    if (intersection) {
                        overlapCount++;
                        const area = turf.area(intersection);
                        totalArea += area;
                        
                        overlaps.push({
                            area: area,
                            geometry: intersection.geometry
                        });
                    }
                } catch (error) {
                    // 忽略相交计算错误
                }
            }
        } catch (error) {
            console.warn(`处理矢量要素 ${i} 时出错:`, error.message);
        }
    }
    
    // 显示结果
    const areaHectares = (totalArea / 10000).toFixed(2);
    
    let resultHTML = '';
    if (overlapCount === 0) {
        resultHTML = `
            <div style="color:#e74c3c">
                <strong>🔍 叠加分析结果</strong><br>
                缓冲距离: ${bufferDistance} 米<br>
                检查要素: ${maxVectorFeatures}个矢量 × ${maxRasterFeatures}个遥感<br>
                重叠区域数量: 0<br>
                <br>
                <em>未发现重叠区域</em>
            </div>
        `;
    } else {
        resultHTML = `
            <div style="color:#9b59b6">
                <strong>🔍 叠加分析结果</strong><br>
                缓冲距离: ${bufferDistance} 米<br>
                检查要素: ${maxVectorFeatures}个矢量 × ${maxRasterFeatures}个遥感<br>
                重叠区域数量: ${overlapCount}个<br>
                重叠总面积: ${areaHectares} 公顷<br>
                <br>
                <em>✅ 分析成功！</em>
            </div>
        `;
        
        // 可视化重叠区域
        visualizeOverlapAreas(overlaps);
    }
    
    document.getElementById('overlapResult').innerHTML = resultHTML;
    updateStatus(`叠加分析完成: ${overlapCount} 个重叠区域`);
}

function visualizeOverlapAreas(overlaps) {
    if (!overlaps || overlaps.length === 0) return;
    
    const overlapFeatures = overlaps.map(overlap => ({
        type: 'Feature',
        geometry: overlap.geometry,
        properties: { area: overlap.area }
    }));
    
    overlapLayer = L.geoJSON({
        type: 'FeatureCollection',
        features: overlapFeatures
    }, {
        style: {
            color: '#ff0000',
            weight: 2,
            opacity: 0.8,
            fillColor: '#ff3333',
            fillOpacity: 0.4
        },
        onEachFeature: function(feature, layer) {
            if (feature.properties) {
                const areaHectares = (feature.properties.area / 10000).toFixed(4);
                layer.bindTooltip(`<b>重叠区域</b><br>面积: ${areaHectares} 公顷`);
            }
        }
    }).addTo(map);
    
    console.log(`已在地图上显示 ${overlaps.length} 个重叠区域`);
}

// ========== 其他功能函数 ==========
// ========== 修复图层控制函数 ==========
function initLayerControls() {
    console.log('初始化图层控制...');
    
    // 获取复选框元素
    const showVector = document.getElementById('showVector');
    const showRaster = document.getElementById('showRaster');
    const showOverlap = document.getElementById('showOverlap');
    const showSearch = document.getElementById('showSearch');
    
    // 移除旧的事件监听器（避免重复绑定）
    if (showVector) {
        showVector.onchange = null;
        showVector.addEventListener('change', function(e) {
            console.log('矢量图层复选框状态:', e.target.checked, 'vectorLayer:', vectorLayer);
            if (vectorLayer) {
                if (e.target.checked) {
                    console.log('添加矢量图层到地图');
                    map.addLayer(vectorLayer);
                } else {
                    console.log('从地图移除矢量图层');
                    map.removeLayer(vectorLayer);
                }
            } else {
                console.warn('矢量图层不存在，无法切换');
                e.target.checked = false; // 重置复选框状态
                showError('矢量图层尚未加载，请先加载矢量数据');
            }
        });
    }
    
    if (showRaster) {
        showRaster.onchange = null;
        showRaster.addEventListener('change', function(e) {
            console.log('遥感图层复选框状态:', e.target.checked, 'rasterLayer:', rasterLayer);
            if (rasterLayer) {
                if (e.target.checked) {
                    map.addLayer(rasterLayer);
                } else {
                    map.removeLayer(rasterLayer);
                }
            } else {
                console.warn('遥感图层不存在，无法切换');
                e.target.checked = false;
                showError('遥感图层尚未加载，请先加载遥感数据');
            }
        });
    }
    
    if (showOverlap) {
        showOverlap.onchange = null;
        showOverlap.addEventListener('change', function(e) {
            console.log('叠加图层复选框状态:', e.target.checked, 'overlapLayer:', overlapLayer);
            if (overlapLayer) {
                if (e.target.checked) {
                    map.addLayer(overlapLayer);
                } else {
                    map.removeLayer(overlapLayer);
                }
            } else {
                console.warn('叠加图层不存在，无法切换');
                e.target.checked = false;
                showError('叠加图层不存在，请先执行叠加分析');
            }
        });
    }
    
    if (showSearch) {
        showSearch.onchange = null;
        showSearch.addEventListener('change', function(e) {
            console.log('搜索图层复选框状态:', e.target.checked, 'searchLayer:', searchLayer);
            if (searchLayer) {
                if (e.target.checked) {
                    map.addLayer(searchLayer);
                } else {
                    map.removeLayer(searchLayer);
                }
            } else {
                console.warn('搜索图层不存在，无法切换');
                e.target.checked = false;
            }
        });
    }
    
    console.log('✅ 图层控制初始化完成');
}

// ========== 修复数据加载函数，在加载后重新绑定图层控制 ==========
async function loadVectorData() {
    try {
        updateStatus('正在加载矢量数据...');
        
        const response = await fetch('/api/green-v');
        if (!response.ok) throw new Error(`API错误: ${response.status}`);
        vectorGeoJSON = await response.json();
        
        console.log(`✅ 矢量数据: ${vectorGeoJSON.features?.length || 0} 个要素`);
        
        // 清空旧图层
        if (vectorLayer) {
            map.removeLayer(vectorLayer);
        }
        
        // 创建新图层
        vectorLayer = L.geoJSON(vectorGeoJSON, {
            style: {
                color: '#27ae60',
                weight: 2,
                opacity: 0.8,
                fillColor: '#2ecc71',
                fillOpacity: 0.4
            },
            onEachFeature: function(feature, layer) {
                if (feature.properties) {
                    const info = `<b>${feature.properties.name || '未命名绿地'}</b>`;
                    layer.bindTooltip(info);
                }
            }
        }).addTo(map);
        
        // 更新复选框状态
        const showVectorCheckbox = document.getElementById('showVector');
        if (showVectorCheckbox) {
            showVectorCheckbox.checked = true;
            showVectorCheckbox.disabled = false;
        }
        
        // 自动调整视图
        if (vectorLayer.getBounds().isValid()) {
            map.fitBounds(vectorLayer.getBounds());
        }
        
        // 重新绑定图层控制事件
        initLayerControls();
        
        updateStatus(`矢量数据加载完成: ${vectorGeoJSON.features?.length || 0} 个要素`);
        
    } catch (error) {
        console.error('❌ 矢量数据加载失败:', error);
        updateStatus(`矢量数据加载失败: ${error.message}`);
        showError(`矢量数据加载失败: ${error.message}`);
        
        // 禁用复选框
        const showVectorCheckbox = document.getElementById('showVector');
        if (showVectorCheckbox) {
            showVectorCheckbox.checked = false;
            showVectorCheckbox.disabled = true;
        }
    }
}

async function loadRasterData() {
    try {
        updateStatus('正在加载遥感数据...');
        
        const response = await fetch('/api/green-r');
        if (!response.ok) throw new Error(`API错误: ${response.status}`);
        rasterGeoJSON = await response.json();
        
        console.log(`✅ 遥感数据: ${rasterGeoJSON.features?.length || 0} 个要素`);
        
        // 清空旧图层
        if (rasterLayer) {
            map.removeLayer(rasterLayer);
        }
        
        // 创建新图层
        rasterLayer = L.geoJSON(rasterGeoJSON, {
            style: {
                color: '#3498db',
                weight: 1,
                opacity: 0.6,
                fillColor: '#2980b9',
                fillOpacity: 0.3
            },
            onEachFeature: function(feature, layer) {
                if (feature.properties) {
                    const info = `<b>遥感绿地</b><br>${feature.properties.class || '未分类'}`;
                    layer.bindTooltip(info);
                }
            }
        }).addTo(map);
        
        // 更新复选框状态
        const showRasterCheckbox = document.getElementById('showRaster');
        if (showRasterCheckbox) {
            showRasterCheckbox.checked = true;
            showRasterCheckbox.disabled = false;
        }
        
        // 重新绑定图层控制事件
        initLayerControls();
        
        updateStatus(`遥感数据加载完成: ${rasterGeoJSON.features?.length || 0} 个要素`);
        
    } catch (error) {
        console.error('❌ 遥感数据加载失败:', error);
        updateStatus(`遥感数据加载失败: ${error.message}`);
        showError(`遥感数据加载失败: ${error.message}`);
        
        // 禁用复选框
        const showRasterCheckbox = document.getElementById('showRaster');
        if (showRasterCheckbox) {
            showRasterCheckbox.checked = false;
            showRasterCheckbox.disabled = true;
        }
    }
}

// ========== 修复叠加分析函数 ==========
function visualizeOverlapAreas(overlaps) {
    if (!overlaps || overlaps.length === 0) return;
    
    const overlapFeatures = overlaps.map(overlap => ({
        type: 'Feature',
        geometry: overlap.geometry,
        properties: { area: overlap.area }
    }));
    
    // 清空旧图层
    if (overlapLayer) {
        map.removeLayer(overlapLayer);
    }
    
    // 创建新图层
    overlapLayer = L.geoJSON({
        type: 'FeatureCollection',
        features: overlapFeatures
    }, {
        style: {
            color: '#ff0000',
            weight: 2,
            opacity: 0.8,
            fillColor: '#ff3333',
            fillOpacity: 0.4
        },
        onEachFeature: function(feature, layer) {
            if (feature.properties) {
                const areaHectares = (feature.properties.area / 10000).toFixed(4);
                layer.bindTooltip(`<b>重叠区域</b><br>面积: ${areaHectares} 公顷`);
            }
        }
    }).addTo(map);
    
    // 更新复选框状态
    const showOverlapCheckbox = document.getElementById('showOverlap');
    if (showOverlapCheckbox) {
        showOverlapCheckbox.checked = true;
        showOverlapCheckbox.disabled = false;
    } else {
        // 如果没有复选框，创建一个
        createOverlapLayerControl();
    }
    
    // 重新绑定图层控制事件
    initLayerControls();
    
    console.log(`✅ 已在地图上显示 ${overlaps.length} 个重叠区域`);
}

// 创建叠加图层控制项（如果不存在）
function createOverlapLayerControl() {
    const layerControlsDiv = document.querySelector('.layer-control:last-child');
    if (layerControlsDiv) {
        const overlapControlHTML = `
            <div class="layer-control">
                <input type="checkbox" id="showOverlap" checked>
                <label for="showOverlap">显示重叠区域</label>
            </div>
        `;
        layerControlsDiv.insertAdjacentHTML('afterend', overlapControlHTML);
    }
}

// ========== 修复清除所有图层函数 ==========
function clearAllLayers() {
    console.log('清除所有图层...');
    
    // 清除矢量图层
    if (vectorLayer) {
        map.removeLayer(vectorLayer);
        vectorLayer = null;
    }
    
    // 清除遥感图层
    if (rasterLayer) {
        map.removeLayer(rasterLayer);
        rasterLayer = null;
    }
    
    // 清除叠加图层
    if (overlapLayer) {
        map.removeLayer(overlapLayer);
        overlapLayer = null;
    }
    
    // 清除搜索图层（如果存在）
    if (searchLayer) {
        map.removeLayer(searchLayer);
        searchLayer = null;
    }
    
    // 清除数据变量
    vectorGeoJSON = null;
    rasterGeoJSON = null;
    
    // 重置所有复选框
    const checkboxes = ['showVector', 'showRaster', 'showOverlap', 'showSearch'];
    checkboxes.forEach(id => {
        const checkbox = document.getElementById(id);
        if (checkbox) {
            checkbox.checked = false;
            checkbox.disabled = false;
        }
    });
    
    // 清空结果显示
    document.getElementById('areaResult').innerHTML = `<em>所有图层已清空</em>`;
    document.getElementById('overlapResult').innerHTML = `<em>先加载数据，再设置缓冲距离进行叠加分析</em>`;
    document.getElementById('searchResult').innerHTML = `<em>输入绿地名称进行搜索</em>`;
    
    updateStatus('所有图层已清空');
    
    // 重新初始化图层控制
    setTimeout(() => {
        initLayerControls();
    }, 100);
}

// ========== 修复初始化函数 ==========
function initApp() {
    console.log('初始化绿地空间分析系统...');
    
    // 检查Turf.js是否加载（用于叠加分析）
    if (typeof turf === 'undefined') {
        console.warn('⚠️ Turf.js未加载，叠加分析功能将无法使用');
    }
    
    // 初始化地图
    initMap();
    
    // 初始化图层控制（但此时图层还未加载，所以只是绑定事件）
    initLayerControls();
    
    console.log('✅ 系统初始化完成');
    updateStatus('系统就绪，请加载数据');
}

// 如果搜索功能还没有添加，也修复它
// 首先确保全局变量定义在最顶部
let searchLayer = null; // 添加到文件顶部的全局变量声明部分

// 然后修改搜索结果显示函数
function displaySearchResultsOnMap(geojsonData) {
    // 清除旧的搜索结果图层
    if (searchLayer) {
        map.removeLayer(searchLayer);
        searchLayer = null;
    }
    
    // 创建搜索结果图层
    searchLayer = L.geoJSON(geojsonData, {
        style: {
            color: '#e74c3c',
            weight: 3,
            opacity: 0.9,
            fillColor: '#e74c3c',
            fillOpacity: 0.3
        },
        onEachFeature: function(feature, layer) {
            if (feature.properties) {
                const name = feature.properties.name || '未命名';
                const area = feature.properties.area || 0;
                const areaKm2 = area ? (area / 1000000).toFixed(4) : '未知';
                
                layer.bindTooltip(`
                    <div style="font-weight:bold;color:#e74c3c">
                        🔍 ${name}
                    </div>
                    <div style="font-size:12px">
                        面积: ${areaKm2} km²
                    </div>
                `);
            }
        }
    }).addTo(map);
    
    // 创建搜索结果图层控制项
    createSearchLayerControl();
    
    // 重新绑定图层控制事件
    initLayerControls();
    
    // 自动调整视图
    if (searchLayer.getBounds().isValid()) {
        map.fitBounds(searchLayer.getBounds(), {
            padding: [50, 50],
            maxZoom: 14
        });
    }
    
    console.log(`✅ 在地图上显示了 ${geojsonData.features.length} 个搜索结果`);
}

// 创建搜索图层控制项
function createSearchLayerControl() {
    // 检查是否已经有搜索图层控制项
    let searchControl = document.getElementById('showSearch');
    
    if (!searchControl) {
        const layerControlsDiv = document.querySelector('.layer-control:last-child');
        if (layerControlsDiv) {
            const searchControlHTML = `
                <div class="layer-control">
                    <input type="checkbox" id="showSearch" checked>
                    <label for="showSearch" style="color:#e74c3c">显示搜索结果</label>
                </div>
            `;
            layerControlsDiv.insertAdjacentHTML('afterend', searchControlHTML);
        }
    } else {
        // 如果已存在，确保它是选中状态
        searchControl.checked = true;
        searchControl.disabled = false;
    }
}

// ========== 添加一些调试函数 ==========
function testVectorAPI() {
    console.log('测试矢量API...');
    fetch('/api/green-v')
        .then(response => response.json())
        .then(data => {
            console.log('矢量API响应:', data);
            document.getElementById('debugResult').innerHTML = `
                <div style="color:#27ae60">
                    <strong>✅ 矢量API连接正常</strong><br>
                    返回 ${data.features?.length || 0} 个要素<br>
                    <small>第一个要素: ${data.features?.[0]?.properties?.name || '无名称'}</small>
                </div>
            `;
        })
        .catch(error => {
            console.error('矢量API测试失败:', error);
            document.getElementById('debugResult').innerHTML = `
                <div style="color:#e74c3c">
                    <strong>❌ 矢量API连接失败</strong><br>
                    ${error.message}
                </div>
            `;
        });
}

function testRasterAPI() {
    console.log('测试遥感API...');
    fetch('/api/green-r')
        .then(response => response.json())
        .then(data => {
            console.log('遥感API响应:', data);
            document.getElementById('debugResult').innerHTML = `
                <div style="color:#3498db">
                    <strong>✅ 遥感API连接正常</strong><br>
                    返回 ${data.features?.length || 0} 个要素<br>
                    <small>第一个要素类型: ${data.features?.[0]?.properties?.class || '未分类'}</small>
                </div>
            `;
        })
        .catch(error => {
            console.error('遥感API测试失败:', error);
            document.getElementById('debugResult').innerHTML = `
                <div style="color:#e74c3c">
                    <strong>❌ 遥感API连接失败</strong><br>
                    ${error.message}
                </div>
            `;
        });
}

// 添加叠加分析测试函数
function testOverlapWithDifferentBuffers() {
    console.log('测试不同缓冲距离...');
    
    const distances = [0, 100, 500, 1000, 2000];
    let results = [];
    
    distances.forEach(distance => {
        fetch('/api/overlap', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bufferDistance: distance })
        })
        .then(response => response.json())
        .then(result => {
            results.push({
                distance,
                overlapCount: result.data?.overlap_count || 0,
                totalAreaHa: result.data?.total_overlap_ha || '0.00'
            });
            
            // 当所有测试完成时显示结果
            if (results.length === distances.length) {
                const resultHTML = results.map(r => 
                    `缓冲 ${r.distance}米: ${r.overlapCount} 个重叠区域, 面积 ${r.totalAreaHa} 公顷`
                ).join('<br>');
                
                document.getElementById('overlapResult').innerHTML = `
                    <div style="color:#9b59b6">
                        <strong>🧪 缓冲距离测试结果</strong><br>
                        ${resultHTML}
                        <hr style="margin:5px 0">
                        <small>推荐使用 ${results.find(r => r.overlapCount > 0)?.distance || 500} 米缓冲距离</small>
                    </div>
                `;
            }
        })
        .catch(error => {
            console.error(`缓冲距离 ${distance} 测试失败:`, error);
        });
    });
}

// app.js - 添加一个全局变量来存储搜索结果图层


function searchGreenSpace() {
    const searchInput = document.getElementById('searchName');
    const searchTerm = searchInput.value.trim();
    
    if (!searchTerm) {
        showError('请输入搜索关键词');
        return;
    }
    
    updateStatus(`正在搜索: "${searchTerm}"...`);
    
    // 清除之前的搜索结果图层
    if (searchLayer) {
        map.removeLayer(searchLayer);
        searchLayer = null;
    }
    
    // 调用后端搜索API
    fetch(`/api/search?name=${encodeURIComponent(searchTerm)}`)
        .then(response => response.json())
        .then(result => {
            console.log('搜索结果:', result);
            
            if (result.success && result.count > 0) {
                // 更新搜索结果文本
                document.getElementById('searchResult').innerHTML = `
                    <div style="color:#3498db">
                        <strong>🔍 搜索结果</strong><br>
                        找到 ${result.count} 个匹配项<br>
                        <small style="color:#666">✅ 已在地图上高亮显示</small>
                    </div>
                `;
                
                // 检查是否有地理数据
                if (result.data && result.data.features && result.data.features.length > 0) {
                    // 在地图上显示搜索结果
                    displaySearchResultsOnMap(result.data);
                    updateStatus(`搜索完成: 找到 ${result.count} 个匹配项，已在地图上显示`);
                } else if (result.features && result.features.length > 0) {
                    // 另一种数据格式
                    const geojson = {
                        type: 'FeatureCollection',
                        features: result.features
                    };
                    displaySearchResultsOnMap(geojson);
                    updateStatus(`搜索完成: 找到 ${result.count} 个匹配项，已在地图上显示`);
                } else {
                    console.warn('搜索结果包含数据但没有地理要素:', result);
                    document.getElementById('searchResult').innerHTML += `
                        <div style="color:#e67e22;margin-top:8px;padding:5px;background:#fef9e7;border-radius:4px;">
                            <small>⚠️ 搜索结果无法在地图上显示（缺少几何数据）</small>
                        </div>
                    `;
                    updateStatus(`搜索完成: 找到 ${result.count} 个匹配项，但无法在地图上显示`);
                }
                
            } else if (result.success && result.count === 0) {
                // 没有找到匹配项
                document.getElementById('searchResult').innerHTML = `
                    <div style="color:#f39c12">
                        <strong>🔍 搜索结果</strong><br>
                        未找到匹配"${searchTerm}"的绿地<br>
                        <small>尝试其他关键词或检查拼写</small>
                    </div>
                `;
                updateStatus(`搜索完成: 未找到匹配"${searchTerm}"的绿地`);
            } else {
                // 搜索失败
                document.getElementById('searchResult').innerHTML = `
                    <div style="color:#e74c3c">
                        <strong>🔍 搜索失败</strong><br>
                        ${result.error || '搜索失败'}<br>
                        <small>请检查网络连接或服务器状态</small>
                    </div>
                `;
                updateStatus(`搜索失败: ${result.error || '未知错误'}`);
            }
        })
        .catch(error => {
            console.error('搜索失败:', error);
            document.getElementById('searchResult').innerHTML = `
                <div style="color:#e74c3c">
                    <strong>🔍 搜索失败</strong><br>
                    ${error.message}<br>
                    <small>请检查网络连接</small>
                </div>
            `;
            updateStatus(`搜索失败: ${error.message}`);
        });
}

// 新函数：在地图上显示搜索结果
function displaySearchResultsOnMap(geojsonData) {
    // 清除旧的搜索结果图层
    if (searchLayer) {
        map.removeLayer(searchLayer);
    }
    
    // 创建搜索结果图层（使用高亮颜色）
    searchLayer = L.geoJSON(geojsonData, {
        style: {
            color: '#e74c3c',  // 红色边框
            weight: 3,
            opacity: 0.9,
            fillColor: '#e74c3c',
            fillOpacity: 0.3
        },
        onEachFeature: function(feature, layer) {
            if (feature.properties) {
                const name = feature.properties.name || '未命名';
                const area = feature.properties.area || 0;
                const areaKm2 = area ? (area / 1000000).toFixed(4) : '未知';
                
                // 添加悬停提示
                layer.bindTooltip(`
                    <div style="font-weight:bold;color:#e74c3c">
                        🔍 ${name}
                    </div>
                    <div style="font-size:12px">
                        面积: ${areaKm2} km²<br>
                        类型: 搜索结果
                    </div>
                `);
                
                // 添加点击弹出窗口
                layer.bindPopup(`
                    <div style="min-width:200px">
                        <h4 style="color:#e74c3c;margin:0 0 10px 0">🔍 ${name}</h4>
                        <table style="width:100%;font-size:14px">
                            <tr>
                                <td style="padding:4px"><strong>ID:</strong></td>
                                <td style="padding:4px">${feature.properties.id || 'N/A'}</td>
                            </tr>
                            <tr>
                                <td style="padding:4px"><strong>面积:</strong></td>
                                <td style="padding:4px">${areaKm2} km²</td>
                            </tr>
                            <tr>
                                <td style="padding:4px"><strong>数据源:</strong></td>
                                <td style="padding:4px">矢量绿地数据库</td>
                            </tr>
                        </table>
                        <hr style="margin:10px 0">
                        <div style="font-size:12px;color:#666">
                            <i>这是根据您的搜索找到的绿地</i>
                        </div>
                    </div>
                `);
            }
        }
    }).addTo(map);
    
    // 自动调整地图视图到搜索结果的范围
    if (searchLayer.getBounds().isValid()) {
        map.fitBounds(searchLayer.getBounds(), {
            padding: [50, 50],  // 添加一些内边距
            maxZoom: 14  // 限制最大缩放级别
        });
    }
    
    console.log(`✅ 在地图上显示了 ${geojsonData.features.length} 个搜索结果`);
    
    // 更新图层控制
    addSearchLayerToControls();
}

// 添加搜索结果图层到图层控制
function addSearchLayerToControls() {
    // 确保图层控制复选框存在
    const controlsDiv = document.querySelector('.control-group:nth-child(5)');
    
    // 添加搜索结果图层控制
    if (controlsDiv) {
        // 检查是否已经有搜索图层控制
        let searchControl = document.getElementById('searchLayerControl');
        
        if (!searchControl) {
            // 创建新的图层控制项
            const layerControlHTML = `
                <div class="layer-control" id="searchLayerControl">
                    <input type="checkbox" id="showSearch" checked>
                    <label for="showSearch" style="color:#e74c3c">显示搜索结果</label>
                </div>
            `;
            
            // 添加到图层控制区域
            const layerControlsDiv = controlsDiv.querySelector('.layer-control:last-child');
            if (layerControlsDiv) {
                layerControlsDiv.insertAdjacentHTML('afterend', layerControlHTML);
            }
            
            // 添加事件监听器
            const showSearchCheckbox = document.getElementById('showSearch');
            if (showSearchCheckbox) {
                showSearchCheckbox.addEventListener('change', function(e) {
                    if (searchLayer) {
                        e.target.checked ? map.addLayer(searchLayer) : map.removeLayer(searchLayer);
                    }
                });
            }
        }
    }
}

// 清理搜索图层
function clearSearchLayer() {
    if (searchLayer) {
        map.removeLayer(searchLayer);
        searchLayer = null;
    }
    
    // 移除图层控制项
    const searchControl = document.getElementById('searchLayerControl');
    if (searchControl) {
        searchControl.remove();
    }
}

function clearAllLayers() {
    console.log('🧹 开始清空所有图层...');
    
    // 1. 先停止所有动画和事件
    if (map) {
        map.stop();
    }
    
    // 2. 清理所有已知的图层变量
    const layerVariables = [
        { name: 'vectorLayer', value: vectorLayer },
        { name: 'rasterLayer', value: rasterLayer },
        { name: 'overlapLayer', value: overlapLayer },
        { name: 'allGreenLayer', value: allGreenLayer },
        { name: 'cityDataLayer', value: cityDataLayer },
        { name: 'searchLayer', value: searchLayer },
        { name: 'searchResultsLayer', value: searchResultsLayer },
        { name: 'mockCityLayer', value: mockCityLayer }
    ];
    
    console.log('清理图层变量:');
    layerVariables.forEach(layerVar => {
        if (layerVar.value) {
            console.log(`  处理 ${layerVar.name}...`);
            try {
                if (map.hasLayer(layerVar.value)) {
                    map.removeLayer(layerVar.value);
                    console.log(`    ✓ 从地图移除`);
                } else {
                    console.log(`    ⓘ 不在当前地图上`);
                }
                // 清除引用
                window[layerVar.name] = null;
            } catch (error) {
                console.log(`    ✗ 移除失败: ${error.message}`);
            }
        }
    });
    
    // 3. 强制清理所有非底图图层
    console.log('强制清理所有图层:');
    try {
        const layerKeys = Object.keys(map._layers);
        console.log(`  发现 ${layerKeys.length} 个图层`);
        
        let removedCount = 0;
        layerKeys.forEach(key => {
            const layer = map._layers[key];
            
            // 跳过底图图层（OpenStreetMap等）
            if (layer._url && (
                layer._url.includes('tile') || 
                layer._url.includes('osm') ||
                layer._url.includes('openstreetmap')
            )) {
                console.log(`    ⓘ 保留底图: ${layer._url}`);
                return;
            }
            
            // 移除其他所有图层
            try {
                map.removeLayer(layer);
                removedCount++;
                console.log(`    ✓ 移除图层 ${key}`);
            } catch (error) {
                console.log(`    ✗ 移除图层 ${key} 失败: ${error.message}`);
            }
        });
        
        console.log(`  总共移除了 ${removedCount} 个图层`);
    } catch (error) {
        console.log('强制清理时出错:', error);
    }
    
    // 4. 重置所有全局变量
    vectorLayer = null;
    rasterLayer = null;
    overlapLayer = null;
    allGreenLayer = null;
    cityDataLayer = null;
    searchLayer = null;
    searchResultsLayer = null;
    mockCityLayer = null;
    
    vectorGeoJSON = null;
    rasterGeoJSON = null;
    allCityData = null;
    
    // 5. 清除所有结果显示
    const resultElements = [
        'areaResult', 'overlapResult', 'searchResult', 
        'cityDataResult', 'debugResult'
    ];
    
    resultElements.forEach(id => {
        const element = document.getElementById(id);
        if (element) {
            element.innerHTML = `<em>${getDefaultMessage(id)}</em>`;
        }
    });
    
    // 6. 重置图层控制复选框
    const checkboxes = [
        'showVector', 'showRaster', 'showOverlap',
        'showAllCityData', 'showSearchResults'
    ];
    
    checkboxes.forEach(id => {
        const checkbox = document.getElementById(id);
        if (checkbox) {
            checkbox.checked = false;
        }
    });
    
    // 7. 更新状态
    updateStatus('✅ 所有图层已清空');
    console.log('✅ 图层清理完成');
    
    // 8. 验证清理结果
    setTimeout(() => {
        const remainingLayers = Object.keys(map._layers).length;
        console.log(`清理后剩余图层数: ${remainingLayers}`);
        
        // 应该只剩下底图
        if (remainingLayers <= 2) {
            console.log('✅ 清理成功！');
        } else {
            console.log('⚠️ 可能还有未清理的图层');
        }
    }, 300);
}

// 辅助函数：获取默认消息
function getDefaultMessage(elementId) {
    const messages = {
        'areaResult': '点击上方按钮计算面积',
        'overlapResult': '先加载数据，再设置缓冲距离进行叠加分析',
        'searchResult': '输入关键词搜索城市数据',
        'cityDataResult': '点击按钮加载城市数据',
        'debugResult': '用于调试API连接'
    };
    return messages[elementId] || '内容已清空';
}

function clearAllLayers() {
    if (vectorLayer) {
        map.removeLayer(vectorLayer);
        vectorLayer = null;
    }
    if (rasterLayer) {
        map.removeLayer(rasterLayer);
        rasterLayer = null;
    }
    if (overlapLayer) {
        map.removeLayer(overlapLayer);
        overlapLayer = null;
    }
    
    vectorGeoJSON = null;
    rasterGeoJSON = null;
    
    document.getElementById('areaResult').innerHTML = `<em>所有图层已清空</em>`;
    document.getElementById('overlapResult').innerHTML = `<em>先加载数据，再设置缓冲距离进行叠加分析</em>`;
    document.getElementById('searchResult').innerHTML = `<em>输入绿地名称进行搜索</em>`;
    
    updateStatus('所有图层已清空');
}

function updateStatus(message) {
    const statusElement = document.getElementById('status');
    if (statusElement) {
        const timestamp = new Date().toLocaleTimeString();
        statusElement.innerHTML = `[${timestamp}] ${message}`;
    }
}

function showError(message) {
    alert(`错误: ${message}`);
    console.error(`错误: ${message}`);
}

// ========== 初始化应用 ==========
function initApp() {
    console.log('初始化绿地空间分析系统...');
    
    // 检查Turf.js是否加载（用于叠加分析）
    if (typeof turf === 'undefined') {
        console.warn('⚠️ Turf.js未加载，叠加分析功能将无法使用');
    }
    
    // 初始化地图
    initMap();
    
    console.log('✅ 系统初始化完成');
    updateStatus('系统就绪，请加载数据');
}

// ========== 页面加载完成后初始化 ==========
document.addEventListener('DOMContentLoaded', initApp);

// ========== 暴露函数给HTML按钮调用 ==========
window.loadVectorData = loadVectorData;
window.loadRasterData = loadRasterData;
window.calculateVectorArea = calculateVectorArea;
window.calculateRasterArea = calculateRasterArea;
window.performOverlapAnalysis = performOverlapAnalysis;
window.searchGreenSpace = searchGreenSpace;
window.clearAllLayers = clearAllLayers;

console.log('✅ app.js 加载完成');