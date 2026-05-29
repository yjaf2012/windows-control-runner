/**
 * gridvision.cjs — GridVision 网格兼容模块
 * 提供 cell 坐标换算功能
 */

function pointFromCell(cell, offset, step) {
  const m = /^R(\d+)C(\d+)$/i.exec(String(cell).trim());
  if (!m) throw new Error(`Invalid cell format: ${cell}. Expected R<row>C<col>`);
  const r = +m[1];
  const c = +m[2];
  const of = offset || [0.5, 0.5];
  const st = step || 30;
  return {
    x: Math.round(c * st + of[0] * st),
    y: Math.round(r * st + of[1] * st)
  };
}

function pointFromAnchor(anchor, step) {
  if (!anchor || !anchor.type) throw new Error('Missing anchor type');
  const off = anchor.offset_px || [0, 0];
  const st = step || 30;
  if (anchor.type === 'vertical') {
    const c = Number(String(anchor.id).replace(/^C/i, ''));
    const row = anchor.row ? Number(String(anchor.row).replace(/^R/i, '')) : 0;
    return { x: Math.round(c * st + off[0]), y: Math.round(row * st + off[1]) };
  }
  if (anchor.type === 'horizontal') {
    const r = Number(String(anchor.id).replace(/^R/i, ''));
    const col = anchor.col ? Number(String(anchor.col).replace(/^C/i, '')) : 0;
    return { x: Math.round(col * st + off[0]), y: Math.round(r * st + off[1]) };
  }
  throw new Error(`Unsupported anchor type: ${anchor.type}`);
}

module.exports = { pointFromCell, pointFromAnchor };