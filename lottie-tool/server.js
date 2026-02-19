const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '10mb' }));

// 上传 lottie 文件
app.post('/api/upload', upload.single('file'), (req, res) => {
  try {
    const json = JSON.parse(req.file.buffer.toString('utf-8'));
    res.json({ success: true, data: json, originalSize: req.file.buffer.length, filename: req.file.originalname });
  } catch (e) {
    res.status(400).json({ success: false, message: '无效的 JSON 文件' });
  }
});

// 裁剪 + 压缩导出
app.post('/api/export', (req, res) => {
  try {
    const { lottieData, startFrame, endFrame, compress } = req.body;
    let result = JSON.parse(JSON.stringify(lottieData));

    // 裁剪帧范围
    if (startFrame !== undefined && endFrame !== undefined) {
      result = trimLottie(result, startFrame, endFrame);
    }

    // 压缩处理
    if (compress) {
      result = compressLottie(result);
    }

    const output = compress ? JSON.stringify(result) : JSON.stringify(result, null, 2);
    const buf = Buffer.from(output, 'utf-8');

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="lottie-output.json"');
    res.setHeader('X-File-Size', buf.length);
    res.send(buf);
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

/**
 * 裁剪 lottie：调整 ip/op 并过滤图层
 * 将选中的帧范围平移到从0开始
 */
function trimLottie(data, startFrame, endFrame) {
  const offset = startFrame;
  data.ip = 0;
  data.op = endFrame - startFrame;

  data.layers = data.layers
    .filter(layer => {
      // 保留与裁剪范围有交集的图层
      return layer.ip < endFrame && layer.op > startFrame;
    })
    .map(layer => {
      layer.ip = Math.max(0, layer.ip - offset);
      layer.op = Math.min(data.op, layer.op - offset);
      layer.st = (layer.st || 0) - offset;
      // 偏移关键帧时间
      offsetKeyframes(layer.ks, offset);
      if (layer.shapes) {
        layer.shapes.forEach(shape => offsetShapeKeyframes(shape, offset));
      }
      return layer;
    });

  return data;
}

/** 递归偏移 transform 属性中的关键帧 */
function offsetKeyframes(obj, offset) {
  if (!obj || typeof obj !== 'object') return;
  for (const key of Object.keys(obj)) {
    const prop = obj[key];
    if (prop && prop.a === 1 && Array.isArray(prop.k)) {
      prop.k.forEach(kf => {
        if (typeof kf.t === 'number') kf.t -= offset;
      });
    }
  }
}

/** 递归偏移 shape 内的关键帧 */
function offsetShapeKeyframes(shape, offset) {
  if (!shape || typeof shape !== 'object') return;
  if (Array.isArray(shape.it)) {
    shape.it.forEach(item => offsetShapeKeyframes(item, offset));
  }
  // 遍历所有属性，找到带动画的值
  for (const key of Object.keys(shape)) {
    const val = shape[key];
    if (val && typeof val === 'object' && val.a === 1 && Array.isArray(val.k)) {
      val.k.forEach(kf => {
        if (typeof kf.t === 'number') kf.t -= offset;
      });
    }
  }
  // TrimPaths 等效果
  if (shape.s && shape.s.a === 1) {
    shape.s.k.forEach(kf => { if (typeof kf.t === 'number') kf.t -= offset; });
  }
  if (shape.e && shape.e.a === 1) {
    shape.e.k.forEach(kf => { if (typeof kf.t === 'number') kf.t -= offset; });
  }
}

/**
 * 压缩 lottie JSON
 * - 移除隐藏图层
 * - 精简浮点精度
 * - 移除可选元数据字段
 */
function compressLottie(data) {
  // 移除隐藏图层
  data.layers = data.layers.filter(l => !l.hd);
  // 移除元数据
  delete data.meta;
  // 递归精简浮点数 + 清理冗余字段
  return roundFloats(data, 3);
}

/** 递归将浮点数精简到指定小数位 */
function roundFloats(obj, precision) {
  if (typeof obj === 'number') {
    return Number.isInteger(obj) ? obj : parseFloat(obj.toFixed(precision));
  }
  if (Array.isArray(obj)) {
    return obj.map(item => roundFloats(item, precision));
  }
  if (obj && typeof obj === 'object') {
    const result = {};
    for (const [k, v] of Object.entries(obj)) {
      // 移除可选的 AE 内部命名字段以减小体积
      if (k === 'mn') continue;
      result[k] = roundFloats(v, precision);
    }
    return result;
  }
  return obj;
}

const PORT = process.env.PORT || 3333;
app.listen(PORT, () => {
  console.log(`Lottie Tool 运行在 http://localhost:${PORT}`);
});
