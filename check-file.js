// check-file.js - 检查文件路径和内容
const fs = require('fs');
const path = require('path');

console.log('检查GeoJSON文件...\n');

const filesToCheck = [
  { name: '遥感数据', path: 'D:\\QQ\\green_spaces_simplified.geojson' },
  { name: '项目中的遥感数据', path: path.join(__dirname, 'data', 'green_r.geojson') }
];

filesToCheck.forEach(fileInfo => {
  console.log(`📂 ${fileInfo.name}:`);
  console.log(`   路径: ${fileInfo.path}`);
  
  if (fs.existsSync(fileInfo.path)) {
    try {
      const content = fs.readFileSync(fileInfo.path, 'utf8');
      const data = JSON.parse(content);
      console.log(`   ✅ 文件存在`);
      console.log(`   类型: ${data.type || '未知'}`);
      console.log(`   要素数量: ${data.features ? data.features.length : '无'}`);
      if (data.features && data.features.length > 0) {
        console.log(`   第一个要素的属性:`, Object.keys(data.features[0].properties || {}));
      }
    } catch (err) {
      console.log(`   ❌ 文件读取/解析失败: ${err.message}`);
    }
  } else {
    console.log(`   ❌ 文件不存在`);
  }
  console.log('');
});