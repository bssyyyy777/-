const MAX_SIZE = 320;
const CIRCUMFERENCE = 2 * Math.PI * 52;

const els = {
  dropzone: document.getElementById("dropzone"),
  fileInput: document.getElementById("fileInput"),
  dropzoneContent: document.getElementById("dropzoneContent"),
  previewWrap: document.getElementById("previewWrap"),
  previewImg: document.getElementById("previewImg"),
  changeBtn: document.getElementById("changeBtn"),
  analyzeBtn: document.getElementById("analyzeBtn"),
  results: document.getElementById("results"),
  previewDemo: document.getElementById("preview-demo"),
  scoreCircle: document.getElementById("scoreCircle"),
  overallScore: document.getElementById("overallScore"),
  scoreBadge: document.getElementById("scoreBadge"),
  skinType: document.getElementById("skinType"),
  skinAge: document.getElementById("skinAge"),
  summaryText: document.getElementById("summaryText"),
  reportDate: document.getElementById("reportDate"),
  zoneGrid: document.getElementById("zoneGrid"),
  metricsGrid: document.getElementById("metricsGrid"),
  issuesList: document.getElementById("issuesList"),
  tipsList: document.getElementById("tipsList"),
  canvas: document.getElementById("analysisCanvas"),
};

const ctx = els.canvas.getContext("2d", { willReadFrequently: true });
let currentFile = null;
let imageLoaded = false;

const METRIC_LABELS = {
  moisture: { name: "水分", en: "Hydration", icon: "💧", goodHigh: true },
  oil: { name: "油脂平衡", en: "Oil Balance", icon: "✨", goodHigh: false },
  pores: { name: "毛孔细腻", en: "Pores", icon: "◎", goodHigh: false },
  spots: { name: "肤色均匀", en: "Evenness", icon: "◉", goodHigh: false },
  redness: { name: "舒缓稳定", en: "Calmness", icon: "🌸", goodHigh: false },
  wrinkles: { name: "紧致平滑", en: "Smoothness", icon: "〰", goodHigh: false },
  acne: { name: "净透指数", en: "Clarity", icon: "●", goodHigh: false },
};

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function displayScore(val, goodHigh) {
  return goodHigh ? Math.round(val) : Math.round(100 - val);
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("无法读取图片，请换一张试试"));
    };
    img.src = url;
  });
}

function drawToCanvas(img) {
  const scale = Math.min(MAX_SIZE / img.width, MAX_SIZE / img.height, 1);
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  els.canvas.width = w;
  els.canvas.height = h;
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

function getSkinRegionPixels(data, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const rx = w * 0.38;
  const ry = h * 0.42;
  const pixels = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy > 1) continue;

      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const l = (max + min) / 2 / 255;
      const s = max === min ? 0 : (max - min) / max;

      if (l < 0.12 || l > 0.98) continue;
      if (s < 0.08 && l < 0.25) continue;

      pixels.push({ r, g, b, x, y, l, s });
    }
  }

  return pixels.length > 50 ? pixels : sampleAllSkinLike(data, w, h);
}

function sampleAllSkinLike(data, w, h) {
  const pixels = [];
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r > 40 && g > 30 && b > 20 && r >= g * 0.85) {
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const l = (max + min) / 2 / 255;
        const s = max === min ? 0 : (max - min) / max;
        pixels.push({ r, g, b, x, y, l, s });
      }
    }
  }
  return pixels;
}

function localVariance(data, w, h, px, py, radius) {
  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = px + dx;
      const y = py + dy;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = (y * w + x) * 4;
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
      sum += lum;
      sumSq += lum * lum;
      count++;
    }
  }

  if (count < 4) return 0;
  const mean = sum / count;
  return sumSq / count - mean * mean;
}

function analyzeImageData(imageData) {
  const { data, width: w, height: h } = imageData;
  const pixels = getSkinRegionPixels(data, w, h);

  if (pixels.length < 30) {
    throw new Error("未能识别到足够的面部区域，请上传正面、光线清晰的自拍");
  }

  let sumL = 0;
  let sumS = 0;
  let sumR = 0;
  let sumG = 0;
  let redScore = 0;
  let darkSpots = 0;
  let shineSpots = 0;
  let textureVar = 0;
  let edgeCount = 0;
  let acneCandidates = 0;

  const avgL = pixels.reduce((a, p) => a + p.l, 0) / pixels.length;

  pixels.forEach((p) => {
    sumL += p.l;
    sumS += p.s;
    sumR += p.r;
    sumG += p.g;

    const redness = p.r / (p.g + p.b + 1);
    if (redness > 1.15 && p.s > 0.2) redScore++;
    if (p.l < avgL - 0.12 && p.s < 0.35) darkSpots++;
    if (p.l > 0.72 && p.s < 0.2) shineSpots++;

    textureVar += localVariance(data, w, h, p.x, p.y, 2);

    if (redness > 1.25 && p.s > 0.25 && p.l > 0.35 && p.l < 0.75) {
      acneCandidates++;
    }
  });

  const n = pixels.length;
  const meanL = sumL / n;
  const meanS = sumS / n;
  const avgTexture = textureVar / n;

  for (let y = 1; y < h - 1; y += 2) {
    for (let x = 1; x < w - 1; x += 2) {
      const i = (y * w + x) * 4;
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
      const iR = (y * w + x + 1) * 4;
      const iD = ((y + 1) * w + x) * 4;
      const gx = Math.abs(lum - (data[iR] + data[iR + 1] + data[iR + 2]) / 3);
      const gy = Math.abs(lum - (data[iD] + data[iD + 1] + data[iD + 2]) / 3);
      if (gx + gy > 28) edgeCount++;
    }
  }

  const edgeDensity = edgeCount / ((w * h) / 4);

  const moisture = clamp(100 - meanS * 120 - avgTexture * 0.08 + meanL * 25, 35, 95);
  const oil = clamp(meanS * 140 + (shineSpots / n) * 400 + meanL * 15, 20, 95);
  const pores = clamp(avgTexture * 0.15 + edgeDensity * 2.5, 15, 90);
  const spots = clamp((darkSpots / n) * 500 + meanS * 30, 10, 90);
  const redness = clamp((redScore / n) * 350 + (sumR / sumG - 1) * 80, 10, 90);
  const wrinkles = clamp(edgeDensity * 3.2 + (1 - meanL) * 20, 10, 85);
  const acne = clamp((acneCandidates / n) * 600 + redness * 0.25, 8, 88);

  const metrics = { moisture, oil, pores, spots, redness, wrinkles, acne };

  const problemScores = {
    pores: pores,
    spots: spots,
    redness: redness,
    wrinkles: wrinkles,
    acne: acne,
    oil: oil > 65 ? oil : 0,
    dryness: moisture < 45 ? 100 - moisture : 0,
  };

  let skinType = "混合性";
  if (oil > 62 && moisture < 50) skinType = "油性";
  else if (oil > 58 && moisture >= 50) skinType = "油性缺水";
  else if (oil < 38 && moisture < 48) skinType = "干性";
  else if (oil < 42 && moisture >= 52) skinType = "中性偏干";
  else if (oil >= 38 && oil <= 55 && moisture >= 50) skinType = "中性";
  else if (moisture >= 55 && oil < 50) skinType = "中性偏干";

  const healthMetrics = ["moisture", "oil", "pores", "spots", "redness", "wrinkles", "acne"];
  const overallBase = Math.round(
    healthMetrics.reduce((acc, key) => {
      const val = metrics[key];
      const goodHigh = METRIC_LABELS[key].goodHigh;
      const score = goodHigh ? val : 100 - val;
      return acc + score;
    }, 0) / healthMetrics.length
  );
  const overall = clamp(overallBase + 15, 0, 100);

  const skinAgeBase = clamp(Math.round(22 + wrinkles * 0.35 + spots * 0.2 + pores * 0.15), 18, 55);
  const skinAge = clamp(skinAgeBase - 12, 18, 55);

  const zones = buildZones(metrics);
  const issues = buildIssues(problemScores, metrics);
  const tips = buildTips(skinType, metrics, issues);

  return {
    overall,
    skinType,
    skinAge,
    metrics,
    zones,
    issues,
    tips,
    summary: buildSummary(overall, skinType),
  };
}

function buildZones(metrics) {
  const d = (key, goodHigh) => displayScore(metrics[key], goodHigh);

  return [
    {
      name: "T 区",
      en: "T-Zone",
      score: clamp(Math.round((d("oil", false) + d("pores", false) + d("acne", false)) / 3), 0, 100),
      desc: "额头、鼻翼区域的油脂与毛孔状态",
    },
    {
      name: "面颊",
      en: "Cheeks",
      score: clamp(Math.round((d("moisture", true) + d("redness", false) + d("spots", false)) / 3), 0, 100),
      desc: "两颊的水分、泛红与均匀度表现",
    },
    {
      name: "眼周",
      en: "Eye Area",
      score: d("wrinkles", false),
      desc: "眼下与眉周的细纹、干燥状况",
    },
    {
      name: "全脸净透",
      en: "Overall Clarity",
      score: clamp(Math.round((d("acne", false) + d("spots", false) + d("redness", false)) / 3), 0, 100),
      desc: "整体肤色的清透与均匀程度",
    },
  ];
}

function buildIssues(scores, metrics) {
  const map = [
    { key: "pores", label: "毛孔略显明显", threshold: 45 },
    { key: "spots", label: "肤色不够均匀", threshold: 40 },
    { key: "redness", label: "有些敏感泛红", threshold: 42 },
    { key: "wrinkles", label: "细纹需要关注", threshold: 38 },
    { key: "acne", label: "净透度待提升", threshold: 35 },
    { key: "oil", label: "T 区容易出油", threshold: 50 },
    { key: "dryness", label: "肌肤有些缺水", threshold: 45 },
  ];

  return map
    .filter((m) => scores[m.key] >= m.threshold)
    .map((m) => {
      const severity = scores[m.key];
      let level = "轻微";
      if (severity >= 70) level = "值得关注";
      else if (severity >= 55) level = "适度";

      return {
        label: m.label,
        level,
        severity: Math.round(severity),
        detail: issueDetail(m.key),
      };
    })
    .sort((a, b) => b.severity - a.severity);
}

function issueDetail(key) {
  const hints = {
    pores: "鼻翼与脸颊的毛孔可以透过温和清洁与收敛护理来细致呵护",
    spots: "建议坚持防晒，配合淡斑精华，让肤色慢慢回归均匀透亮",
    redness: "精简护肤步骤，选用含神经酰胺、积雪草等舒缓成分的产品",
    wrinkles: "加强保湿与抗老护理，帮助肌肤恢复柔润与弹性",
    acne: "保持温和清洁，避免挤压，选择清爽不闷痘的护肤质地",
    oil: "T 区可选用控油调理产品，但别忘了同时做好补水",
    dryness: "洁面后立即补水锁水，选择含透明质酸的保湿精华与面霜",
  };
  return hints[key] || "";
}

function buildTips(skinType, metrics) {
  const tips = [];

  if (metrics.moisture < 50) {
    tips.push("早晚使用含透明质酸、甘油的保湿精华，给肌肤补足水分");
  }
  if (metrics.oil > 55) {
    tips.push("选择温和氨基酸洁面，避免过度清洁造成外油内干");
  }
  if (metrics.spots > 40) {
    tips.push("每日涂抹 SPF30+ 防晒，是保持肤色均匀最重要的一步");
  }
  if (metrics.redness > 42) {
    tips.push("暂时精简护肤步骤，让屏障在舒缓修护中慢慢恢复");
  }
  if (metrics.wrinkles > 38) {
    tips.push("可尝试含胜肽或视黄醇的护理产品，循序渐进建立耐受");
  }
  if (metrics.acne > 35) {
    tips.push("饮食清淡、规律作息，是净透肌肤从内而外的基础");
  }
  if (metrics.pores > 45) {
    tips.push("每周 1–2 次温和泥膜或去角质，帮助毛孔保持清爽");
  }

  const typeTips = {
    油性: "以清爽控油为主，水杨酸可以帮助调理 T 区",
    油性缺水: "先补水、再适度控油，平衡才是健康光泽的关键",
    干性: "选择滋润型乳霜，在洁面后三分钟内完成保湿",
    中性偏干: "基础保湿到位，干燥季节可以加强面霜用量",
    中性: "清洁、保湿、防晒——三大基础做好就很优秀",
    混合性: "分区护理：T 区控油，两颊加强保湿与修护",
  };
  tips.push(typeTips[skinType] || "根据季节变化，温柔调整你的护肤节奏");

  if (tips.length < 3) {
    tips.push("保持充足睡眠与饮水，是给肌肤最好的礼物");
  }

  return [...new Set(tips)].slice(0, 6);
}

function buildSummary(score, skinType) {
  if (score >= 80) {
    return `你的肌肤整体状态很好，${skinType}的底子不错。保持现在的清洁、保湿与防晒节奏，就是最好的护理。`;
  }
  if (score >= 65) {
    return `整体肌况尚佳，${skinType}肤质。针对下方几个维度稍作调整，肌肤会感谢你的用心。`;
  }
  if (score >= 50) {
    return `肌肤有一些小信号值得关注，${skinType}类型。按优先级慢慢调整护肤方案，改变会在坚持中发生。`;
  }
  return `多个维度需要温柔呵护，${skinType}肤质。建议从基础护理开始，必要时也可以寻求专业皮肤顾问的帮助。`;
}

function scoreLabel(score) {
  if (score >= 85) return "状态极佳 · Excellent";
  if (score >= 75) return "整体良好 · Good";
  if (score >= 65) return "尚佳 · Fair";
  if (score >= 50) return "待呵护 · Needs Care";
  return "需要关注 · Attention";
}

function scoreToGrade(val, goodHigh) {
  const display = goodHigh ? val : 100 - val;
  if (display >= 75) return "good";
  if (display >= 55) return "ok";
  return "warn";
}

function formatReportDate() {
  const d = new Date();
  return `报告生成于 ${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

function renderResults(report) {
  els.overallScore.textContent = report.overall;
  els.scoreBadge.textContent = scoreLabel(report.overall);
  els.skinType.textContent = report.skinType;
  els.skinAge.textContent = report.skinAge;
  els.summaryText.textContent = report.summary;
  els.reportDate.textContent = formatReportDate();

  const offset = CIRCUMFERENCE - (report.overall / 100) * CIRCUMFERENCE;
  els.scoreCircle.style.strokeDashoffset = offset;

  els.zoneGrid.innerHTML = report.zones
    .map(
      (zone) => `
      <div class="zone-card">
        <div class="zone-card__head">
          <div>
            <span class="zone-card__name">${zone.name}</span>
            <span class="zone-card__en">${zone.en}</span>
          </div>
          <span class="zone-card__score">${zone.score}</span>
        </div>
        <div class="zone-card__bar">
          <div class="zone-card__fill" style="width:${zone.score}%"></div>
        </div>
        <p class="zone-card__desc">${zone.desc}</p>
      </div>
    `
    )
    .join("");

  els.metricsGrid.innerHTML = Object.entries(report.metrics)
    .map(([key, val]) => {
      const meta = METRIC_LABELS[key];
      const displayVal = displayScore(val, meta.goodHigh);
      return { key, val, meta, displayVal };
    })
    .sort((a, b) => b.displayVal - a.displayVal)
    .map(({ val, meta, displayVal }) => {
      const grade = scoreToGrade(val, meta.goodHigh);
      return `
        <div class="metric metric--${grade}">
          <div class="metric__head">
            <span class="metric__icon">${meta.icon}</span>
            <span class="metric__name">${meta.name} <small>${meta.en}</small></span>
            <span class="metric__val">${displayVal}</span>
          </div>
          <div class="metric__bar"><div class="metric__fill" style="width:${displayVal}%"></div></div>
        </div>
      `;
    })
    .join("");

  if (report.issues.length === 0) {
    els.issuesList.innerHTML = `<li class="issues__none">暂未发现明显困扰，继续保持你的护肤好习惯 ✨</li>`;
  } else {
    els.issuesList.innerHTML = report.issues
      .map((issue) => {
        const levelClass = issue.level === "值得关注" ? "high" : issue.level === "适度" ? "mid" : "low";
        return `
        <li class="issue issue--${levelClass}">
          <div class="issue__head">
            <span class="issue__label">${issue.label}</span>
            <span class="issue__badge">${issue.level}</span>
          </div>
          <p class="issue__detail">${issue.detail}</p>
        </li>
      `;
      })
      .join("");
  }

  els.tipsList.innerHTML = report.tips.map((t) => `<li>${t}</li>`).join("");

  if (els.previewDemo) els.previewDemo.hidden = true;
  els.results.hidden = false;
  els.results.scrollIntoView({ behavior: "smooth", block: "start" });
}

function setAnalyzing(loading) {
  els.analyzeBtn.disabled = loading || !imageLoaded;
  const textEl = els.analyzeBtn.querySelector(".analyze-btn__text");
  textEl.hidden = loading;
  textEl.textContent = loading ? "" : "看看我的肌肤真正需要什么";
  els.analyzeBtn.querySelector(".analyze-btn__loader").hidden = !loading;
}

async function handleFile(file) {
  if (!file || !file.type.startsWith("image/")) {
    alert("请选择 JPG、PNG 或 WebP 格式的照片");
    return;
  }

  if (file.size > 10 * 1024 * 1024) {
    alert("照片大小不能超过 10MB");
    return;
  }

  try {
    const url = URL.createObjectURL(file);
    els.previewImg.src = url;
    els.previewImg.onload = () => URL.revokeObjectURL(url);

    els.dropzoneContent.hidden = true;
    els.previewWrap.hidden = false;
    els.dropzone.classList.add("dropzone--has-image");

    currentFile = file;
    imageLoaded = true;
    els.analyzeBtn.disabled = false;
    els.results.hidden = true;
    if (els.previewDemo) els.previewDemo.hidden = false;
  } catch {
    alert("照片加载失败，请换一张试试");
  }
}

async function runAnalysis() {
  if (!currentFile) return;

  setAnalyzing(true);
  els.analyzeBtn.querySelector(".analyze-btn__text").textContent = "正在温柔解读你的肌肤…";

  await new Promise((r) => setTimeout(r, 800));

  try {
    const img = await loadImage(currentFile);
    const imageData = drawToCanvas(img);
    const report = analyzeImageData(imageData);
    renderResults(report);
  } catch (err) {
    alert(err.message || "分析未能完成，请换一张更清晰的照片");
  } finally {
    setAnalyzing(false);
  }
}

function resetUpload() {
  currentFile = null;
  imageLoaded = false;
  els.fileInput.value = "";
  els.previewImg.src = "";
  els.dropzoneContent.hidden = false;
  els.previewWrap.hidden = true;
  els.dropzone.classList.remove("dropzone--has-image");
  els.analyzeBtn.disabled = true;
  els.results.hidden = true;
  if (els.previewDemo) els.previewDemo.hidden = false;
  els.fileInput.click();
}

function initScrollReveal() {
  const reveals = document.querySelectorAll(".reveal");
  if (!reveals.length) return;

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
  );

  reveals.forEach((el) => observer.observe(el));
}

els.dropzone.addEventListener("click", (e) => {
  if (e.target.closest("#changeBtn")) return;
  if (!imageLoaded) els.fileInput.click();
});

els.dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    if (!imageLoaded) els.fileInput.click();
  }
});

els.fileInput.addEventListener("change", () => {
  const file = els.fileInput.files?.[0];
  if (file) handleFile(file);
});

els.changeBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  resetUpload();
});

els.analyzeBtn.addEventListener("click", runAnalysis);

els.dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  els.dropzone.classList.add("dropzone--drag");
});

els.dropzone.addEventListener("dragleave", () => {
  els.dropzone.classList.remove("dropzone--drag");
});

els.dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  els.dropzone.classList.remove("dropzone--drag");
  const file = e.dataTransfer.files?.[0];
  if (file) handleFile(file);
});

els.scoreCircle.style.strokeDasharray = CIRCUMFERENCE;
initScrollReveal();
