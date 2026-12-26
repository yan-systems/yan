// 言 · 演示文稿渲染：PPTX 图表 SVG、整页画布与翻页预览骨架（从 20-viewer.js 迁出）
// 本文件是 support.js 的一段，由桥接按文件名顺序拼进同一个闭包；无需模块系统
// 图表：照包里那份数据缓存重画一张 SVG——折线、面积、柱（含堆叠与横向）、饼、环形、雷达。
// 坐标一律按「框宽 1000」算，随纸一起缩放；字号、线宽在画布那一层已按框宽折好，这里只管摆。
// 画法与整页画布同一取舍：看得出结构与数就好，不求与 Office 逐像素相同；认不出的类型在画布那层已退回虚线框。
function pptxChartHtml(shape, ratio) {
  const spec = shape.ch,
    W = 1000,
    H = Math.max(60, Math.round((shape.h / shape.w) * W)),
    esc = escapeHtml,
    n = value => String(Math.round(value * 10) / 10),
    fs = Math.max(6, Math.min(H / 2.4, spec.font || 12)),
    legendSize = Math.max(5, spec.legendFont || fs),
    text = spec.text ? `#${spec.text}` : "currentColor",
    colorOf = (value, fallback) => `#${value || fallback || "666666"}`,
    // 一截字大约多宽：汉字一个字宽，其余的按五成六
    textWidth = (value, size) => [...String(value ?? "")].reduce((sum, ch) => sum + (/[\u2e80-\uffff]/.test(ch) ? 1 : 0.56), 0) * size,
    line = (x1, y1, x2, y2, color, width) =>
      `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${color}" stroke-width="${n(Math.max(0.4, width || 1))}"/>`,
    label = (x, y, value, anchor = "middle", baseline = "middle", size = fs) =>
      `<text x="${n(x)}" y="${n(y)}" text-anchor="${anchor}" dominant-baseline="${baseline}" font-size="${n(size)}" fill="${text}">${esc(value)}</text>`,
    tickText = value => String(Math.round(value * 1000) / 1000),
    // 图例：饼、环按段列（每段一色），其余按系列列
    items =
      spec.kind === "pie" || spec.kind === "doughnut"
        ? (spec.sers[0]?.vals || []).map((value, i) => ({
            name: spec.cats[i] ?? String(i + 1),
            color: spec.sers[0]?.colors[i] || spec.accents[i % (spec.accents.length || 1)] || spec.sers[0]?.color
          }))
        : spec.sers.map(ser => ({ name: ser.name, color: ser.color })),
    legend = spec.legend && items.length > 1 ? (/^tr$/.test(spec.legend) ? "r" : spec.legend) : "",
    chip = legendSize * 0.72,
    // 底部、顶部图例折行排；一行放不下就换一行
    rowsOf = (list, maxWidth) => {
      const gap = legendSize * 1.5,
        rows = [];
      let row = [],
        width = 0;
      for (const item of list) {
        const itemWidth = chip + legendSize * 0.38 + textWidth(item.name, legendSize);
        if (row.length && width + gap + itemWidth > maxWidth) {
          rows.push({ row, width });
          row = [];
          width = 0;
        }
        width += (row.length ? gap : 0) + itemWidth;
        row.push({ item, itemWidth });
      }
      if (row.length) rows.push({ row, width });
      return rows;
    },
    legendRows = legend === "b" || legend === "t" ? rowsOf(items, W - fs * 2) : [],
    legendHeight = legendRows.length ? legendRows.length * legendSize * 1.55 + legendSize * 0.35 : 0,
    legendBoxWidth =
      legend === "r" || legend === "l"
        ? Math.min(W * 0.46, chip + legendSize * 0.4 + Math.max(...items.map(item => textWidth(item.name, legendSize)))) + legendSize
        : 0,
    // topY 给了就把图例从那里往下排（顶部），不给就贴着框底
    legendRowHtml = topY => {
      if (!legendRows.length) return "";
      const html = [];
      legendRows.forEach((row, index) => {
        const y = (topY ?? H - legendHeight) + legendSize * 0.35 + index * legendSize * 1.55,
          x = (W - row.width) / 2;
        let at = x;
        for (const { item, itemWidth } of row.row) {
          html.push(
            `<rect x="${n(at)}" y="${n(y)}" width="${n(chip)}" height="${n(chip)}" rx="${n(chip * 0.24)}" fill="${colorOf(item.color)}"/>`,
            label(at + chip + legendSize * 0.38, y + chip / 2, item.name, "start", "middle", legendSize)
          );
          at += itemWidth + legendSize * 1.5;
        }
      });
      return html.join("");
    },
    legendColumnHtml = () => {
      if ((legend !== "r" && legend !== "l") || !items.length) return "";
      const widest = Math.max(...items.map(item => textWidth(item.name, legendSize))),
        // 名字太长时图例字收小：宁可小，也不让它捅出纸外
        size = Math.max(5, Math.min(legendSize, ((legendBoxWidth - chip - legendSize * 0.9) / widest) * legendSize)),
        step = Math.min(legendSize * 1.55, (H - legendSize * 0.5) / Math.max(1, items.length)),
        start = (H - step * items.length) / 2,
        x = (legend === "l" ? 0 : W - legendBoxWidth) + legendSize * 0.2,
        html = [];
      items.forEach((item, index) => {
        const y = start + index * step + (step - chip) / 2;
        html.push(
          `<rect x="${n(x)}" y="${n(y)}" width="${n(chip)}" height="${n(chip)}" rx="${n(chip * 0.24)}" fill="${colorOf(item.color)}"/>`,
          label(x + chip + legendSize * 0.38, y + chip / 2, item.name, "start", "middle", size)
        );
      });
      return html.join("");
    },
    // 数值轴的刻度：写了 max / unit 就照写，没写按数据取整到看得懂的间隔。
    // stack 为真时按每类各段之和取（堆叠柱的顶是各段相加，不能只看单个系列的最大值）
    rangeOf = stack => {
      let values = spec.sers.flatMap(ser => ser.vals).filter(value => value != null);
      if (stack) {
        const positive = [],
          negative = [];
        for (const ser of spec.sers)
          ser.vals.forEach((value, index) => {
            if (value == null) return;
            const sums = value < 0 ? negative : positive;
            sums[index] = (sums[index] || 0) + value;
          });
        values = [...positive, ...negative].filter(value => value != null);
      }
      const min = Number.isFinite(spec.val.min) ? spec.val.min : Math.min(0, ...(values.length ? values : [0]));
      // 自动上界也含 0：柱从数值 0 起画，数据全负时若上界跟着数据走（-10 之类），整根柱就落到框外看不见了
      let max = Number.isFinite(spec.val.max) ? spec.val.max : Math.max(0, ...(values.length ? values : [1]), min + 1),
        unit = spec.val.unit;
      if (!(unit > 0)) {
        const rough = (max - min) / 4 || 1,
          mag = Math.pow(10, Math.floor(Math.log10(Math.abs(rough) || 1))),
          scale = [1, 2, 2.5, 5, 10].find(mult => mult * mag >= rough) || 10;
        unit = scale * mag;
      }
      if (!Number.isFinite(spec.val.max)) max = Math.ceil(max / unit - 1e-9) * unit;
      if (!(max > min)) max = min + unit;
      const ticks = [];
      for (let value = min; value <= max + unit * 1e-6 && ticks.length < 14; value += unit) ticks.push(Math.round(value * 1e6) / 1e6);
      return { min, max, unit, ticks };
    },
    // 直角坐标：折线、面积、柱共用一套摆法；横柱只是把两个轴换个方向。
    // given 可以给一份现成的刻度（百分比堆叠固定 0–100），也可以给 true（按各段之和取刻度）
    plotFrame = given => {
      const range = given && typeof given === "object" ? given : rangeOf(given === true),
        horiz = spec.kind === "bar" && spec.barDir === "bar",
        count = Math.max(spec.cats.length, ...spec.sers.map(ser => ser.vals.length), 1),
        valueWidth = spec.val.labels ? Math.max(...range.ticks.map(tick => textWidth(tickText(tick), fs))) + fs * 0.7 : 0,
        catWidth = spec.cat.labels ? Math.max(...spec.cats.map(name => textWidth(name, fs)), 0) + fs * 0.8 : 0,
        padL = (horiz ? Math.min(catWidth, W * 0.42) : valueWidth + fs * 0.3) + (legend === "l" ? legendBoxWidth : 0),
        padR = fs * 0.5 + (legend === "r" ? legendBoxWidth : 0),
        padT = fs * 0.7 + (legend === "t" ? legendHeight : 0),
        padB =
          (horiz ? (spec.val.labels ? fs * 1.6 : fs * 0.4) : spec.cat.labels ? fs * 1.6 : fs * 0.4) + (legend === "b" ? legendHeight : 0),
        pw = Math.max(1, W - padL - padR),
        ph = Math.max(1, H - padT - padB),
        catAt = index => (horiz ? padT + ((index + 0.5) * ph) / count : padL + ((index + 0.5) * pw) / count),
        valAt = value =>
          horiz ? padL + (pw * (value - range.min)) / (range.max - range.min) : padT + (ph * (range.max - value)) / (range.max - range.min),
        html = [];
      // 网格与数值：网格线用原件里那层灰蓝，轴标签比它再淡一点
      if (spec.val.grid.color) {
        for (const tick of range.ticks)
          if (horiz) html.push(line(valAt(tick), padT, valAt(tick), padT + ph, `#${spec.val.grid.color}`, spec.val.grid.width || 1));
          else html.push(line(padL, valAt(tick), padL + pw, valAt(tick), `#${spec.val.grid.color}`, spec.val.grid.width || 1));
      }
      if (spec.val.labels) {
        for (const tick of range.ticks)
          if (horiz) html.push(label(valAt(tick), padT + ph + fs * 0.95, tickText(tick), "middle"));
          else html.push(label(padL - fs * 0.4, valAt(tick), tickText(tick), "end"));
      }
      // 两条轴：横柱时纵轴在左、横轴在底；纵柱时数值轴在左
      if (spec.val.show || spec.val.color)
        html.push(
          horiz
            ? line(padL, padT + ph, padL + pw, padT + ph, colorOf(spec.val.color, "888888"), spec.val.width || 1)
            : line(padL, padT, padL, padT + ph, colorOf(spec.val.color, "888888"), spec.val.width || 1)
        );
      html.push(
        horiz
          ? line(padL, padT, padL, padT + ph, colorOf(spec.cat.color, "888888"), spec.cat.width || 1)
          : line(padL, padT + ph, padL + pw, padT + ph, colorOf(spec.cat.color, "888888"), spec.cat.width || 1)
      );
      // 类别标签：太密时隔几个写一个，首尾不动（PowerPoint 也这么做）
      if (spec.cat.labels) {
        const gap = horiz ? ph / count : pw / count,
          stride = Math.max(1, Math.ceil((Math.max(...spec.cats.map(name => textWidth(name, fs)), 0) + fs * 0.6) / gap));
        spec.cats.forEach((name, index) => {
          if (index % stride && index !== count - 1) return;
          html.push(horiz ? label(padL - fs * 0.4, catAt(index), name, "end") : label(catAt(index), padT + ph + fs * 0.95, name));
        });
      }
      return { html, horiz, count, range, padL, padR, padT, padB, pw, ph, catAt, valAt };
    },
    // 折线、面积
    lineChart = () => {
      const plot = plotFrame(),
        html = plot.html,
        legendHtml = legendBoxWidth ? legendColumnHtml() : legendRowHtml(legend === "t" ? 0 : null);
      for (const ser of spec.sers) {
        const points = [];
        ser.vals.forEach((value, index) => {
          if (value != null) points.push([plot.catAt(index), plot.valAt(value)]);
        });
        if (!points.length) continue;
        if (spec.kind === "area") {
          const base = plot.valAt(Math.max(0, plot.range.min)),
            area = `M${n(points[0][0])},${n(base)} L${points.map(point => `${n(point[0])},${n(point[1])}`).join(" L")} L${n(points[points.length - 1][0])},${n(base)} Z`;
          html.push(`<path d="${area}" fill="${colorOf(ser.color)}" fill-opacity="0.18" stroke="none"/>`);
        }
        html.push(
          `<polyline points="${points.map(point => `${n(point[0])},${n(point[1])}`).join(" ")}" fill="none" stroke="${colorOf(ser.color)}" stroke-width="${n(Math.max(1, ser.lineWidth || fs * 0.18))}" stroke-linejoin="round" stroke-linecap="round"/>`
        );
        if (ser.marker && ser.marker !== "none")
          for (const point of points)
            html.push(
              `<circle cx="${n(point[0])}" cy="${n(point[1])}" r="${n(Math.max(1.2, (ser.markerSize || fs * 0.55) / 2))}" fill="${colorOf(ser.color)}"/>`
            );
      }
      return { html, legend: legendHtml };
    },
    // 柱：直放与横放、聚组与堆叠，间距照 gapWidth / overlap 算
    barChart = () => {
      const percent = spec.grouping === "percentStacked",
        stacked = spec.grouping === "stacked" || percent,
        totals = [];
      const sers = spec.sers.map(ser => ({
        ...ser,
        vals: ser.vals.map((value, index) => {
          if (percent) totals[index] = (totals[index] || 0) + Math.abs(value || 0);
          return value;
        })
      }));
      if (percent)
        for (const ser of sers) ser.vals = ser.vals.map((value, index) => (value == null ? null : (value / (totals[index] || 1)) * 100));
      const hasNegative = sers.some(ser => ser.vals.some(value => value < 0)),
        hasPositive = sers.some(ser => ser.vals.some(value => value > 0)),
        percentMin = hasNegative ? -100 : 0,
        percentMax = hasNegative && !hasPositive ? 0 : 100,
        percentTicks = [];
      for (let tick = percentMin; tick <= percentMax; tick += 25) percentTicks.push(tick);
      const plot = plotFrame(percent ? { min: percentMin, max: percentMax, unit: 25, ticks: percentTicks } : stacked),
        html = plot.html,
        count = plot.count,
        span = plot.horiz ? plot.ph : plot.pw,
        barWidth = span / count / (1 + Math.max(0, spec.gap) / 100),
        overlap = Math.max(-100, Math.min(100, spec.overlap)) / 100,
        seriesCount = sers.length,
        subWidth = barWidth / Math.max(1, seriesCount - overlap * (seriesCount - 1)),
        step = subWidth * (1 - overlap),
        offset = -barWidth / 2 + (barWidth - (subWidth + step * (seriesCount - 1))) / 2,
        stackBase = Math.max(plot.range.min, Math.min(0, plot.range.max)),
        // 叠柱从数轴的下界（或上界）起，不从数值 0 起：作者把数轴起点调高过时，0 已经在框外
        positiveTops = new Array(count).fill(Math.max(0, plot.range.min)),
        negativeTops = new Array(count).fill(Math.min(0, plot.range.max)),
        zero = plot.valAt(stackBase),
        legendHtml = legendBoxWidth ? legendColumnHtml() : legendRowHtml(legend === "t" ? 0 : null);
      sers.forEach((ser, seriesIndex) => {
        for (let index = 0; index < count; index += 1) {
          const value = ser.vals[index];
          if (value == null) continue;
          const color = colorOf(ser.colors[index] || ser.color);
          if (stacked) {
            const tops = value < 0 ? negativeTops : positiveTops,
              from = tops[index],
              to = from + value;
            tops[index] = to;
            html.push(
              plot.horiz
                ? `<rect x="${n(plot.valAt(Math.min(from, to)))}" y="${n(plot.catAt(index) - barWidth / 2)}" width="${n(Math.abs(plot.valAt(to) - plot.valAt(from)))}" height="${n(barWidth)}" fill="${color}"/>`
                : `<rect x="${n(plot.catAt(index) - barWidth / 2)}" y="${n(plot.valAt(Math.max(from, to)))}" width="${n(barWidth)}" height="${n(Math.abs(plot.valAt(to) - plot.valAt(from)))}" fill="${color}"/>`
            );
          } else if (plot.horiz) {
            const center = plot.catAt(index) + offset + seriesIndex * step + subWidth / 2;
            html.push(
              `<rect x="${n(Math.min(zero, plot.valAt(value)))}" y="${n(center - subWidth / 2)}" width="${n(Math.abs(plot.valAt(value) - zero))}" height="${n(subWidth)}" fill="${color}"/>`
            );
          } else {
            const center = plot.catAt(index) + offset + seriesIndex * step + subWidth / 2;
            html.push(
              `<rect x="${n(center - subWidth / 2)}" y="${n(Math.min(zero, plot.valAt(value)))}" width="${n(subWidth)}" height="${n(Math.abs(zero - plot.valAt(value)))}" fill="${color}"/>`
            );
          }
        }
      });
      return { html, legend: legendHtml };
    },
    // 饼与环：一段一个扇形，环形把中间挖空；角度从十二点起、顺时针
    pieChart = () => {
      const values = (spec.sers[0]?.vals || []).map(value => Math.abs(value || 0)),
        total = values.reduce((sum, value) => sum + value, 0) || 1,
        availW = W - legendBoxWidth,
        availH = H - (legend === "b" || legend === "t" ? legendHeight : 0),
        cx = (legend === "l" ? legendBoxWidth : 0) + availW / 2,
        cy = (legend === "t" ? legendHeight : 0) + availH / 2,
        radius = Math.max(2, Math.min(availW, availH) / 2 - fs * 0.8),
        inner = spec.kind === "doughnut" ? radius * Math.min(0.95, Math.max(0, spec.hole) / 100) : 0,
        point = (r, angle) => [cx + r * Math.cos(angle), cy + r * Math.sin(angle)],
        slice = (a0, a1) => {
          const large = a1 - a0 > Math.PI ? 1 : 0,
            [x1, y1] = point(radius, a0),
            [x2, y2] = point(radius, a1),
            [x3, y3] = point(inner, a1),
            [x4, y4] = point(inner, a0);
          return inner > 0
            ? `M${n(x1)},${n(y1)} A${n(radius)},${n(radius)} 0 ${large} 1 ${n(x2)},${n(y2)} L${n(x3)},${n(y3)} A${n(inner)},${n(inner)} 0 ${large} 0 ${n(x4)},${n(y4)} Z`
            : `M${n(cx)},${n(cy)} L${n(x1)},${n(y1)} A${n(radius)},${n(radius)} 0 ${large} 1 ${n(x2)},${n(y2)} Z`;
        },
        html = [];
      let angle = -Math.PI / 2 + ((Number(spec.angle) || 0) * Math.PI) / 180;
      values.forEach((value, index) => {
        const sweep = (value / total) * Math.PI * 2;
        if (sweep <= 0) return;
        const color = spec.sers[0]?.colors[index] || spec.accents[index % (spec.accents.length || 1)] || spec.sers[0]?.color;
        // 整圆的 SVG 圆弧不能起止于同一点；拆成两个半圆，环形同理。
        const end = angle + sweep;
        let d = slice(angle, end);
        if (sweep >= Math.PI * 2 - 1e-10) {
          const middle = angle + Math.PI;
          d = `${slice(angle, middle)} ${slice(middle, end)}`;
        }
        html.push(`<path d="${d}" fill="${colorOf(color)}"/>`);
        angle += sweep;
      });
      return { html, legend: legendBoxWidth ? legendColumnHtml() : legendRowHtml(legend === "t" ? 0 : null) };
    },
    // 雷达：同心多边形 + 从中心到顶点一圈辐条，各类一张面
    radarChart = () => {
      const range = rangeOf(),
        count = Math.max(spec.cats.length, ...spec.sers.map(ser => ser.vals.length), 3),
        availW = W - legendBoxWidth,
        availH = H - (legend === "b" || legend === "t" ? legendHeight : 0),
        cx = (legend === "l" ? legendBoxWidth : 0) + availW / 2,
        cy = (legend === "t" ? legendHeight : 0) + availH / 2,
        radius = Math.max(2, Math.min(availW, availH) / 2 - fs * 2.2),
        angleOf = index => -Math.PI / 2 + (index * Math.PI * 2) / count,
        at = (index, value) => {
          const ratio = Math.max(0, Math.min(1, (value - range.min) / (range.max - range.min))),
            angle = angleOf(index);
          return [cx + radius * ratio * Math.cos(angle), cy + radius * ratio * Math.sin(angle)];
        },
        gridColor = spec.val.grid.color ? `#${spec.val.grid.color}` : text,
        html = [];
      for (const tick of range.ticks) {
        if (tick === range.min) continue;
        const ring = [];
        for (let index = 0; index < count; index += 1) ring.push(at(index, tick));
        html.push(
          `<polygon points="${ring.map(point => `${n(point[0])},${n(point[1])}`).join(" ")}" fill="none" stroke="${gridColor}" stroke-width="${n(Math.max(0.4, spec.val.grid.width || 1))}"/>`
        );
      }
      for (let index = 0; index < count; index += 1) {
        const [x, y] = at(index, range.max);
        html.push(line(cx, cy, x, y, gridColor, 0.8));
      }
      // 各类的名放在顶点外
      spec.cats.forEach((name, index) => {
        const angle = angleOf(index),
          x = cx + (radius + fs * 0.55) * Math.cos(angle),
          y = cy + (radius + fs * 0.55) * Math.sin(angle),
          cos = Math.cos(angle);
        html.push(label(x, y, name, Math.abs(cos) < 0.25 ? "middle" : cos > 0 ? "start" : "end"));
      });
      for (const ser of spec.sers) {
        const points = [];
        for (let index = 0; index < count; index += 1) if (ser.vals[index] != null) points.push(at(index, ser.vals[index]));
        if (points.length < 3) continue;
        html.push(
          `<polygon points="${points.map(point => `${n(point[0])},${n(point[1])}`).join(" ")}" fill="${colorOf(ser.color)}" fill-opacity="${spec.filled ? 0.32 : 0.16}" stroke="${colorOf(ser.color)}" stroke-width="${n(Math.max(1, ser.lineWidth || fs * 0.16))}" stroke-linejoin="round"/>`
        );
        if (ser.marker && ser.marker !== "none")
          for (const point of points)
            html.push(
              `<circle cx="${n(point[0])}" cy="${n(point[1])}" r="${n(Math.max(1.2, (ser.markerSize || fs * 0.55) / 2))}" fill="${colorOf(ser.color)}"/>`
            );
      }
      return { html, legend: legendBoxWidth ? legendColumnHtml() : legendRowHtml(legend === "t" ? 0 : null) };
    };
  let chart = null;
  if (spec.kind === "line" || spec.kind === "area") chart = lineChart();
  else if (spec.kind === "bar") chart = barChart();
  else if (spec.kind === "pie" || spec.kind === "doughnut") chart = pieChart();
  else if (spec.kind === "radar") chart = radarChart();
  if (!chart)
    return `<i class="pv-blank" style="left:${shape.x / 10}%;top:${(shape.y * ratio) / 10}%;width:${shape.w / 10}%;height:${(shape.h * ratio) / 10}%">${t`图表`}</i>`;
  return `<svg class="pv-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" style="left:${shape.x / 10}%;top:${(shape.y * ratio) / 10}%;width:${shape.w / 10}%;height:${(shape.h * ratio) / 10}%" role="img">${chart.html.join("")}${chart.legend}</svg>`;
}

// 幻灯片画布：一页一张定位好的纸。长短一律折成纸宽的百分之一（cqw），字号、边距、纸一起缩放。
// 只摆字、基本形状、表与图表；画不出的（智能图形、艺术字）宁可不画，也不拿别的东西冒充。
function pptxCanvasHtml(layout, ratio) {
  const size = value => {
      const text = (Number(value) || 0).toFixed(3);
      return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
    },
    pct = value => `${size(value / 10)}%`,
    // 纵向的百分比按纸高算：位置都按纸宽折的，乘以宽高比即得
    vpct = value => `${size((value * ratio) / 10)}%`,
    cqw = value => `${size(value / 10)}cqw`,
    alpha = value =>
      Math.round((value / 100) * 255)
        .toString(16)
        .padStart(2, "0"),
    alignOf = { l: "left", ctr: "center", r: "right", just: "justify", dist: "justify" },
    runHtml = run => {
      const style = [];
      if (run.c) style.push(`color:#${run.c}`);
      if (run.s) style.push(`font-size:${cqw(run.s)}`);
      if (run.b) style.push("font-weight:700");
      if (run.i) style.push("font-style:italic");
      if (run.u) style.push("text-decoration:underline");
      if (run.k) style.push(`letter-spacing:${cqw(run.k)}`);
      const text = escapeHtml(run.t || "").replace(/\n/g, "<br>");
      return style.length ? `<span style="${style.join(";")}">${text}</span>` : text;
    },
    paraHtml = (para, shape) => {
      const style = ["margin:0"],
        // 行高写成倍数，得挂在真正有字号的那一层，否则按外层默认字号算，行会塌
        size = Math.max(0, ...para.r.map(run => run.s || 0));
      if (size) style.push(`font-size:${cqw(size)}`);
      if (alignOf[para.a]) style.push(`text-align:${alignOf[para.a]}`);
      // 固定磅数的行距是长度，倍数行距才随字号走
      style.push(`line-height:${para.lp ? cqw(para.lp) : Math.round((para.ls || 1) * (shape?.lh || 1.3) * 100) / 100}`);
      if (para.m) style.push(`margin-left:${cqw(para.m)}`);
      // 段前段后：原件里写的是「几磅」或「行高的百分之几」，到这里都已折成纸宽的比例
      if (para.mt) style.push(`margin-top:${cqw(para.mt)}`);
      if (para.mb) style.push(`margin-bottom:${cqw(para.mb)}`);
      return `<p style="${style.join(";")}">${para.r.map(runHtml).join("")}</p>`;
    },
    shapeHtml = shape => {
      if (shape.g === "chart") return pptxChartHtml(shape, ratio);
      if (shape.g === "line") {
        const length = Math.hypot(shape.w, shape.h) / 10,
          angle = Math.round(((Math.atan2(shape.h, shape.w) * 180) / Math.PI) * 100) / 100,
          style = [
            `left:${pct(shape.x)}`,
            `top:${vpct(shape.y)}`,
            `width:${size(length)}cqw`,
            `border-top:${cqw(Math.max(shape.sw || 0.75, 0.4))} ${shape.sd === "dot" ? "dotted" : shape.sd === "dash" ? "dashed" : "solid"} currentColor`,
            `font-size:${cqw(Math.max(shape.sw || 0.75, 0.4))}`,
            `color:#${shape.s}${shape.sa != null ? alpha(shape.sa) : ""}`,
            `transform:rotate(${angle}deg)`
          ];
        return `<i class="pv-line"${shape.st ? " data-tail" : ""}${shape.sh ? " data-head" : ""} style="${style.join(";")}"></i>`;
      }
      if (shape.g === "table") {
        const cols = shape.cols?.length
            ? `<colgroup>${shape.cols.map(width => `<col style="width:${size(width)}%">`).join("")}</colgroup>`
            : "",
          rows = shape.rows
            .map(
              row =>
                `<tr>${row
                  .map(
                    cell =>
                      `<td>${escapeHtml((Array.isArray(cell) ? cell.filter(Boolean).join("\n") : String(cell || "")).trim()).replace(/\n/g, "<br>")}</td>`
                  )
                  .join("")}</tr>`
            )
            .join("");
        return `<table class="pv-table" style="left:${pct(shape.x)};top:${vpct(shape.y)};width:${pct(shape.w)};height:${vpct(shape.h)};font-size:${cqw(shape.s || 140)}">${cols}<tbody>${rows}</tbody></table>`;
      }
      // 图表、智能图形画不出来：一块淡虚线框，标一句这是什么
      if (shape.g === "blank")
        return `<i class="pv-blank" style="left:${pct(shape.x)};top:${vpct(shape.y)};width:${pct(shape.w)};height:${vpct(shape.h)}">${shape.k === "chart" ? t`图表` : t`图示`}</i>`;
      if (shape.g === "img") {
        const box = `left:${pct(shape.x)};top:${vpct(shape.y)};width:${pct(shape.w)};height:${vpct(shape.h)}`;
        // 裁过的图：容器照框大小裁齐，图放大到「剩下那部分正好盖满框」，再按裁掉的比例偏出去
        if (shape.cr) {
          const [l, t, r, b] = shape.cr,
            rw = Math.max(0.01, 1 - l - r),
            rh = Math.max(0.01, 1 - t - b),
            inner = `left:${((-l / rw) * 100).toFixed(2)}%;top:${((-t / rh) * 100).toFixed(2)}%;width:${(100 / rw).toFixed(2)}%;height:${(100 / rh).toFixed(2)}%`;
          return `<i class="pv-imgclip" style="${box}"><img data-path="${escapeHtml(shape.src)}" alt="" style="${inner}"></i>`;
        }
        return `<img class="pv-img" data-path="${escapeHtml(shape.src)}" alt="" style="${box}">`;
      }
      const style = [`left:${pct(shape.x)}`, `top:${vpct(shape.y)}`, `width:${pct(shape.w)}`, `height:${vpct(shape.h)}`];
      if (shape.g === "ellipse") style.push("border-radius:50%");
      else if (shape.g === "round") style.push("border-radius:8%");
      if (shape.fg) style.push(`background-image:${shape.fg}`);
      else if (shape.f) style.push(`background:#${shape.f}${shape.fa != null ? alpha(shape.fa) : ""}`);
      if (shape.s)
        style.push(
          `border:${cqw(Math.max(shape.sw || 0.75, 0.4))} ${shape.sd === "dot" ? "dotted" : shape.sd === "dash" ? "dashed" : "solid"} #${shape.s}${shape.sa != null ? alpha(shape.sa) : ""}`
        );
      if (shape.t?.length) {
        // 竖排（东亚竖排）：字自上而下、行从右往左；flex 在竖排里换轴，干脆不设，照块排下去
        if (shape.vr) style.push("writing-mode:vertical-rl");
        else
          style.push(
            "display:flex",
            "flex-direction:column",
            `justify-content:${shape.va === "c" ? "center" : shape.va === "b" ? "flex-end" : "flex-start"}`
          );
        // 原件写 wrap="none"：这一段就照一行排出去，不在框里折断
        if (shape.nw) style.push("white-space:pre");
        if (shape.in) style.push(`padding:${shape.in.map(cqw).join(" ")}`);
        return `<div class="pv-text" style="${style.join(";")}">${shape.t.map(para => paraHtml(para, shape)).join("")}</div>`;
      }
      return `<i class="pv-shape" style="${style.join(";")}"></i>`;
    };
  return layout.shapes.map(shapeHtml).join("");
}
/** @param {string[]} pages @param {number} ratio @param {string} note @param {"pptx"|"odp"} format */
function slideViewerHtml(pages, ratio, note, format, canvases = [], titles = [], notes = []) {
  const last = pages.length - 1,
    step = (name, direction, glyph) =>
      `<button type="button" data-viewer-slide-step="${direction}" aria-disabled="${direction === -1 || !last}" title="${name}" aria-label="${name}">${glyph}</button>`,
    // 排得出位置的页走画布；排不出的（ODP、旧附件、缺坐标的页）照旧一段段 Markdown
    panel = (part, i) => {
      const layout = canvases[i];
      if (!layout)
        return `<div class="viewer-slide markdown" data-viewer-slide-panel="${i}" tabindex="0"${i ? " hidden" : ""}>${renderMarkdown(part)}</div>`;
      const label = titles[i] ? `${i + 1} / ${pages.length} · ${titles[i]}` : `${i + 1} / ${pages.length}`,
        bg = layout.bg?.c || "ffffff",
        // 底色是一张铺满的图（模板的雪景、底纹）：先铺图，字画在它上面
        bgImg = layout.bg?.img || "",
        // 没写颜色的字（表格、缺字色的框）随底色的明暗取墨或取白
        level = parseInt(bg, 16) || 0,
        ink = ((level >> 16) & 255) * 0.299 + ((level >> 8) & 255) * 0.587 + (level & 255) * 0.114 > 140 ? "#1a1a1a" : "#f5f5f5";
      const said = (notes[i] || []).filter(Boolean);
      return `<div class="viewer-slide viewer-slide-canvas" data-viewer-slide-panel="${i}" tabindex="0" aria-label="${escapeHtml(label)}"${i ? " hidden" : ""}><div class="pv-page" style="background:#${bg};color:${ink}">${
        bgImg ? `<img class="pv-bg" data-path="${escapeHtml(bgImg)}" alt="">` : ""
      }${pptxCanvasHtml(layout, ratio)}</div>${
        said.length
          ? `<details class="pv-notes"><summary>${t`备注`}</summary><div class="markdown">${renderMarkdown(said.join("\n\n"))}</div></details>`
          : ""
      }</div>`;
    };
  return `<div class="file-viewer-slides" data-slide-format="${format}" style="--slide-ratio:${Number.isFinite(ratio) && ratio > 0 ? ratio : 16 / 9}">${note}<div class="viewer-slide-well"><div class="viewer-slide-stage">${pages
    .map(panel)
    .join(
      ""
    )}</div></div><nav class="viewer-slide-nav" aria-label="${t`演示页导航`}">${step(t`上一页`, -1, "‹")}<div class="viewer-slide-strip">${pages
    .map(
      (_, i) =>
        // 一页只一粒朱点，字收进 aria-label 与 title（设计稿/168 乙、丙二）；离当前越远越淡、越小，换页时换那一串 --d
        `<button type="button" data-viewer-slide="${i}" aria-label="${t`第 ${i + 1} 页`}" title="${t`第 ${i + 1} 页`}" style="--d:${Math.min(i, 4)}"${i ? ' tabindex="-1"' : ' aria-current="page"'}>`
    )
    .join(
      ""
    )}</div>${step(t`下一页`, 1, "›")}<span class="viewer-slide-count" data-viewer-slide-count aria-live="polite">1 / ${pages.length}</span></nav></div>`;
}
