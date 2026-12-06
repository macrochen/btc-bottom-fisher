import { Hono } from 'hono';
import { fetchMexcKlines, fetchFearAndGreed, fetchCoinGeckoBTC365d, fetchAltcoinSeasonIndex, fetchMvrv, fetchNupl, fetchSopr, fetchCBBI } from './api';
import { calculateMA, calculateRSI, evaluateIndicators, BOTTOM_LADDER, TOP_LADDER } from './calc';

const app = new Hono();

app.get('/api/data', async (c) => {
  try {
    const env = c.env as Record<string, string>;
    const bgeometricsKey = env?.BGEOMETRICS_API_KEY || '';

    // 1. Fetch data
    const [btc90d, fearAndGreed, btc365d, mvrvRes, nuplRes, soprRes, cbbiRes] = await Promise.all([
      fetchMexcKlines('BTCUSDT', '1d', 90),
      fetchFearAndGreed(),
      fetchCoinGeckoBTC365d(),
      fetchMvrv(bgeometricsKey),
      fetchNupl(bgeometricsKey),
      fetchSopr(bgeometricsKey),
      fetchCBBI()
    ]);

    const mvrv = mvrvRes.val;
    const nupl = nuplRes.val;
    const sopr = soprRes.val;
    const cbbi = cbbiRes.val;

    // On-chain feeds lag behind spot: surface how old the oldest blocking metric is.
    const onchainDates = [mvrvRes.date, nuplRes.date, soprRes.date]
      .filter((d): d is string => !!d)
      .sort();
    const onchainDate = onchainDates.length > 0 ? onchainDates[onchainDates.length - 1] : null;
    const onchainDateOldest = onchainDates.length > 0 ? onchainDates[0] : null;
    const onchainLagDays = onchainDate
      ? Math.max(0, Math.round((Date.now() - Date.parse(onchainDate + 'T00:00:00Z')) / 86400000))
      : null;

    const currentPrice = btc90d[btc90d.length - 1];

    // 2. Indicators
    const ma60 = calculateMA(btc90d, 60);
    const ma60Deviation = (currentPrice - ma60) / ma60;
    
    const rsi14 = calculateRSI(btc90d, 14);

    let puellMultiple = 1.0;
    let ma111 = 0;
    let ma350 = 0;
    if (btc365d && btc365d.length > 0) {
      const ma365 = calculateMA(btc365d, 365);
      if (ma365 > 0) {
        puellMultiple = currentPrice / ma365;
      }
      ma111 = calculateMA(btc365d, 111);
      ma350 = calculateMA(btc365d, 350);
    } else {
      puellMultiple = currentPrice / ma60; // Fallback
    }

    const btc90dStart = btc90d[0];
    const btc90dReturn = (currentPrice - btc90dStart) / btc90dStart;
    const altcoinSeasonIndex = await fetchAltcoinSeasonIndex(btc90dReturn);

    // 3. Evaluate
    const evaluation = evaluateIndicators({
      rsi: rsi14,
      ma60Deviation,
      fearAndGreed,
      puellMultiple,
      mvrv,
      nupl,
      sopr,
      cbbi,
      ma111,
      ma350
    });

    // 4. Return JSON
    const payload = {
      price: currentPrice,
      rsi14: rsi14.toFixed(2),
      ma60Deviation: (ma60Deviation * 100).toFixed(2) + '%',
      fearAndGreed,
      puellMultiple: puellMultiple.toFixed(2),
      mvrv: mvrv !== null ? mvrv.toFixed(2) : (mvrvRes.err ? `Err: ${mvrvRes.err}` : '--'),
      nupl: nupl !== null ? nupl.toFixed(2) : (nuplRes.err ? `Err: ${nuplRes.err}` : '--'),
      sopr: sopr !== null ? sopr.toFixed(3) : (soprRes.err ? `Err: ${soprRes.err}` : '--'),
      cbbi: cbbi !== null ? cbbi : '--',
      piCycleTriggered: evaluation.details.isPiCycleTop,
      altcoinSeasonIndex,
      evaluation,
      ladder: BOTTOM_LADDER,
      topLadder: TOP_LADDER,
      onchainDate,
      onchainDateOldest,
      onchainLagDays,
      cbbiDate: cbbiRes.date,
      // Raw numerics: the single source of truth for every threshold comparison.
      // Never re-derive a signal from the rounded display strings above.
      raw: {
        rsi: rsi14,
        ma60Deviation,
        fearAndGreed,
        puellMultiple,
        mvrv,
        nupl,
        sopr,
        cbbi,
        ma111,
        ma350
      },
      timestamp: new Date().toISOString()
    };

    // Cache the response at edge for 1 hour to prevent hitting free APIs limits
    c.header('Cache-Control', 'public, max-age=3600');
    return c.json(payload);
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

app.get('/', (c) => {
  const html = `
<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>比特币“黄金坑”监控仪</title>
    <link rel="icon" href="data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>📈</text></svg>">
    <script src="https://cdn.tailwindcss.com"></script>
    <style>
        body { background-color: #0f172a; color: #f8fafc; font-family: 'Inter', sans-serif; }
        .cyber-card { background: rgba(30, 41, 59, 0.7); border: 1px solid #334155; backdrop-filter: blur(10px); border-radius: 12px; }
        .glow-green { box-shadow: 0 0 15px rgba(34, 197, 94, 0.5); border-color: #22c55e; }
        .glow-red { box-shadow: 0 0 15px rgba(239, 68, 68, 0.5); border-color: #ef4444; }
    </style>
</head>
<body class="min-h-screen p-6">
    <div class="max-w-5xl mx-auto">
        <header class="mb-8 text-center">
            <h1 class="text-4xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-blue-500 mb-2">BTC 全景链上共振模型</h1>
            <p class="text-slate-400">十维全景监控雷达 | 抄底与逃顶双轨引擎</p>
        </header>

        <div id="loading" class="text-center text-xl text-cyan-400 my-20">正在同步链上数据与市场指标...</div>

        <div id="dashboard" class="hidden">
            <!-- Top section: Signal & Price -->
            <div class="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
                <div class="cyber-card p-6 flex flex-col items-center justify-center" id="bottom-signal-card">
                    <h2 class="text-lg text-slate-400 mb-2 flex items-center">🟢 抄底雷达</h2>
                    <div id="bottom-rating" class="text-4xl font-black mb-4 uppercase text-slate-500">持币观望</div>
                    <div id="bottom-trigger-count" class="text-sm px-3 py-1 bg-slate-700 rounded-full">0 / 8 底部指标达标</div>
                </div>
                <div class="cyber-card p-6 flex flex-col items-center justify-center" id="top-signal-card">
                    <h2 class="text-lg text-slate-400 mb-2 flex items-center">🔴 逃顶雷达</h2>
                    <div id="top-rating" class="text-4xl font-black mb-4 uppercase text-green-500">安全</div>
                    <div id="top-trigger-count" class="text-sm px-3 py-1 bg-slate-700 rounded-full">0 / 6 逃顶指标触发</div>
                </div>
                <div class="cyber-card p-6 flex flex-col items-center justify-center">
                    <h2 class="text-lg text-slate-400 mb-2">比特币当前价格</h2>
                    <div id="btc-price" class="text-5xl font-bold text-white mb-4">$0.00</div>
                    <div id="alt-season" class="text-sm text-cyan-400">山寨季指数: --</div>
                    <div id="alt-action" class="mt-2 text-sm text-yellow-400 text-center px-4"></div>
                </div>
            </div>

            <!-- Indicators Grid -->
            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
                <!-- RSI -->
                <div class="cyber-card p-4 flex flex-row h-full" id="card-rsi">
                    <div class="w-4 h-full bg-slate-900 rounded-full relative mr-4 flex-shrink-0 border border-slate-700 shadow-inner" id="thermo-rsi"></div>
                    <div class="flex-grow flex flex-col justify-between">
                        <div class="flex justify-between items-start text-xs mb-1">
                            <span class="text-slate-400 font-bold">日线 RSI (14)</span>
                            <span class="text-slate-500/40 font-mono">无逃顶线</span>
                        </div>
                        <div class="flex-grow flex items-center justify-center py-3">
                            <div class="text-3xl font-bold" id="val-rsi">--</div>
                        </div>
                        <div class="flex justify-end text-xs mt-1">
                            <span class="text-green-500/80 font-mono">抄底 &lt; 35</span>
                        </div>
                    </div>
                </div>
                <!-- MA Deviation -->
                <div class="cyber-card p-4 flex flex-row h-full" id="card-ma">
                    <div class="w-4 h-full bg-slate-900 rounded-full relative mr-4 flex-shrink-0 border border-slate-700 shadow-inner" id="thermo-ma"></div>
                    <div class="flex-grow flex flex-col justify-between">
                        <div class="flex justify-between items-start text-xs mb-1">
                            <span class="text-slate-400 font-bold">60日均线偏离度</span>
                            <span class="text-slate-500/40 font-mono">无逃顶线</span>
                        </div>
                        <div class="flex-grow flex items-center justify-center py-3">
                            <div class="text-3xl font-bold" id="val-ma">--</div>
                        </div>
                        <div class="flex justify-end text-xs mt-1">
                            <span class="text-green-500/80 font-mono">抄底 &lt; -15%</span>
                        </div>
                    </div>
                </div>
                <!-- Fear & Greed -->
                <div class="cyber-card p-4 flex flex-row h-full" id="card-fear">
                    <div class="w-4 h-full bg-slate-900 rounded-full relative mr-4 flex-shrink-0 border border-slate-700 shadow-inner" id="thermo-fear"></div>
                    <div class="flex-grow flex flex-col justify-between">
                        <div class="flex justify-between items-start text-xs mb-1">
                            <span class="text-slate-400 font-bold">恐慌贪婪指数</span>
                            <span class="text-red-500/80 font-mono">逃顶 &gt; 80</span>
                        </div>
                        <div class="flex-grow flex items-center justify-center py-3">
                            <div class="text-3xl font-bold" id="val-fear">--</div>
                        </div>
                        <div class="flex justify-end text-xs mt-1">
                            <span class="text-green-500/80 font-mono">抄底 &lt; 30</span>
                        </div>
                    </div>
                </div>
                <!-- Puell Multiple -->
                <div class="cyber-card p-4 flex flex-row h-full" id="card-puell">
                    <div class="w-4 h-full bg-slate-900 rounded-full relative mr-4 flex-shrink-0 border border-slate-700 shadow-inner" id="thermo-puell"></div>
                    <div class="flex-grow flex flex-col justify-between">
                        <div class="flex justify-between items-start text-xs mb-1">
                            <span class="text-slate-400 font-bold">普尔倍数 (近况)</span>
                            <span class="text-red-500/80 font-mono">逃顶 &gt; 3.0</span>
                        </div>
                        <div class="flex-grow flex items-center justify-center py-3">
                            <div class="text-3xl font-bold" id="val-puell">--</div>
                        </div>
                        <div class="flex justify-end text-xs mt-1">
                            <span class="text-green-500/80 font-mono">抄底 &lt; 0.5</span>
                        </div>
                    </div>
                </div>
                <!-- MVRV -->
                <div class="cyber-card p-4 flex flex-row h-full" id="card-mvrv">
                    <div class="w-4 h-full bg-slate-900 rounded-full relative mr-4 flex-shrink-0 border border-slate-700 shadow-inner" id="thermo-mvrv"></div>
                    <div class="flex-grow flex flex-col justify-between">
                        <div class="flex justify-between items-start text-xs mb-1">
                            <span class="text-slate-400 font-bold">MVRV 估值</span>
                            <span class="text-red-500/80 font-mono">逃顶 &gt; 3.7</span>
                        </div>
                        <div class="flex-grow flex items-center justify-center py-3">
                            <div class="text-3xl font-bold" id="val-mvrv">--</div>
                        </div>
                        <div class="flex justify-end text-xs mt-1">
                            <span class="text-green-500/80 font-mono">抄底 &lt; 1.0</span>
                        </div>
                    </div>
                </div>
                <!-- NUPL -->
                <div class="cyber-card p-4 flex flex-row h-full" id="card-nupl">
                    <div class="w-4 h-full bg-slate-900 rounded-full relative mr-4 flex-shrink-0 border border-slate-700 shadow-inner" id="thermo-nupl"></div>
                    <div class="flex-grow flex flex-col justify-between">
                        <div class="flex justify-between items-start text-xs mb-1">
                            <span class="text-slate-400 font-bold">NUPL (净未实现利润)</span>
                            <span class="text-red-500/80 font-mono">逃顶 &gt; 0.75</span>
                        </div>
                        <div class="flex-grow flex items-center justify-center py-3">
                            <div class="text-3xl font-bold" id="val-nupl">--</div>
                        </div>
                        <div class="flex justify-end text-xs mt-1">
                            <span class="text-green-500/80 font-mono">抄底 &lt; 0</span>
                        </div>
                    </div>
                </div>
                <!-- SOPR -->
                <div class="cyber-card p-4 flex flex-row h-full" id="card-sopr">
                    <div class="w-4 h-full bg-slate-900 rounded-full relative mr-4 flex-shrink-0 border border-slate-700 shadow-inner" id="thermo-sopr"></div>
                    <div class="flex-grow flex flex-col justify-between">
                        <div class="flex justify-between items-start text-xs mb-1">
                            <span class="text-slate-400 font-bold">SOPR (已花费利润率)</span>
                            <span class="text-slate-500/40 font-mono">无逃顶线</span>
                        </div>
                        <div class="flex-grow flex items-center justify-center py-3">
                            <div class="text-3xl font-bold" id="val-sopr">--</div>
                        </div>
                        <div class="flex justify-end text-xs mt-1">
                            <span class="text-green-500/80 font-mono">抄底 &lt; 1.0</span>
                        </div>
                    </div>
                </div>
                <!-- CBBI -->
                <div class="cyber-card p-4 flex flex-row h-full" id="card-cbbi">
                    <div class="w-4 h-full bg-slate-900 rounded-full relative mr-4 flex-shrink-0 border border-slate-700 shadow-inner" id="thermo-cbbi"></div>
                    <div class="flex-grow flex flex-col justify-between">
                        <div class="flex justify-between items-start text-xs mb-1">
                            <span class="text-slate-400 font-bold">CBBI 牛熊指数</span>
                            <span class="text-red-500/80 font-mono">逃顶 &gt; 80</span>
                        </div>
                        <div class="flex-grow flex items-center justify-center py-3">
                            <div class="text-3xl font-bold" id="val-cbbi">--</div>
                        </div>
                        <div class="flex justify-end text-xs mt-1">
                            <span class="text-green-500/80 font-mono">抄底 &lt; 15</span>
                        </div>
                    </div>
                </div>
                <!-- Pi Cycle Top -->
                <div class="cyber-card p-4 flex flex-col h-full" id="card-pi">
                    <div class="flex justify-between items-start text-xs mb-1">
                        <span class="text-slate-400 font-bold">Pi Cycle Top 预警</span>
                        <span class="text-red-500/80 font-mono">均线交叉即逃顶</span>
                    </div>
                    <div class="flex-grow flex items-center justify-center py-3">
                        <div class="text-3xl font-bold" id="val-pi">安全</div>
                    </div>
                    <div class="flex justify-end text-xs mt-1">
                        <span class="text-slate-500/40 font-mono">无抄底线</span>
                    </div>
                </div>
            </div>
            
            <div class="text-center text-xs text-slate-500 mb-8">更新时间: <span id="update-time"></span><span id="onchain-lag"></span></div>

            <!-- Glossary Section -->
            <div class="cyber-card p-6 mt-8 mb-8">
                <h3 class="text-xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-blue-500 mb-4 flex items-center">
                    <svg class="w-6 h-6 mr-2 text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
                    监控指标百科 (Model Glossary)
                </h3>
                <div class="space-y-4 text-sm text-slate-300">
                    <div class="border-l-2 border-slate-600 pl-4">
                        <h4 class="font-bold text-slate-100 text-base mb-1 flex items-center justify-between">
                            <span>1. 60日均线偏离度 (MA60 Deviation)</span>
                            <a href="https://www.tradingview.com/chart/?symbol=BINANCE:BTCUSDT" target="_blank" class="text-xs text-blue-400 hover:text-blue-300 flex items-center">🔗 查看图表</a>
                        </h4>
                        <p><span class="text-cyan-400">原理：</span>均线是用来算账的。当当下价格大幅度低于60天前的平均持仓成本时，意味着短线情绪彻底崩溃，跌出了“黄金坑”。</p>
                        <p><span class="text-yellow-400">看盘指南：</span>正常震荡市中偏离度在 ±5% 左右。一旦偏离度跌破 -15%，说明价格已处于绝对低位，触发买入信号。</p>
                    </div>
                    <div class="border-l-2 border-slate-600 pl-4">
                        <h4 class="font-bold text-slate-100 text-base mb-1 flex items-center justify-between">
                            <span>2. 恐慌贪婪指数 (Fear & Greed Index)</span>
                            <a href="https://alternative.me/crypto/fear-and-greed-index/" target="_blank" class="text-xs text-blue-400 hover:text-blue-300 flex items-center">🔗 数据源</a>
                        </h4>
                        <p><span class="text-cyan-400">原理：</span>该指数结合了波动率、市场动能、社交媒体等多种数据。巴菲特说过“别人恐惧我贪婪”。</p>
                        <p><span class="text-yellow-400">看盘指南：</span>当指数跌破 30，市场进入极度恐慌的绝望期，适合买入；反之当指数 > 80，市场极度贪婪，风险加剧，触发逃顶预警。</p>
                    </div>
                    <div class="border-l-2 border-slate-600 pl-4">
                        <h4 class="font-bold text-slate-100 text-base mb-1 flex items-center justify-between">
                            <span>3. 普尔倍数 (Puell Multiple)</span>
                            <a href="https://www.lookintobitcoin.com/charts/puell-multiple/" target="_blank" class="text-xs text-blue-400 hover:text-blue-300 flex items-center">🔗 LookIntoBitcoin</a>
                        </h4>
                        <p><span class="text-cyan-400">原理：</span>普尔倍数衡量的是每天比特币产出价值与过去365天平均值的比率。由于矿工有硬性的法币开支（电费、矿机），这是一个底层逻辑极强的矿工指标。</p>
                        <p><span class="text-yellow-400">看盘指南：</span>当指标跌破 0.5 时，意味着全网矿工在痛苦割肉，往往对应周期大底；当指标 > 3.0，矿工暴利，抛压极大，往往对应历史大顶。</p>
                    </div>
                    <div class="border-l-2 border-slate-600 pl-4">
                        <h4 class="font-bold text-slate-100 text-base mb-1 flex items-center justify-between">
                            <span>4. 日线 RSI (14)</span>
                            <a href="https://www.tradingview.com/chart/?symbol=BINANCE:BTCUSDT" target="_blank" class="text-xs text-blue-400 hover:text-blue-300 flex items-center">🔗 查看图表</a>
                        </h4>
                        <p><span class="text-cyan-400">原理：</span>相对强弱指数，反映价格涨跌的动能。像弹簧一样，压得越狠，反弹力越强。</p>
                        <p><span class="text-yellow-400">看盘指南：</span>跌破 35 即进入超卖状态。历史上 90% 的日线级别严重超卖，随后都会迎来 20% 以上的强力反弹。</p>
                    </div>
                    <div class="border-l-2 border-slate-600 pl-4">
                        <h4 class="font-bold text-slate-100 text-base mb-1 flex items-center justify-between">
                            <span>5. MVRV 估值指标 (Market Value to Realized Value)</span>
                            <a href="https://charts.bgeometrics.com/dashboard_trend_dark.html" target="_blank" class="text-xs text-blue-400 hover:text-blue-300 flex items-center">🔗 BGeometrics 图表</a>
                        </h4>
                        <p><span class="text-cyan-400">原理：</span>衡量全网比特币当前总市值与“已实现市值”的比率。它直观反映了市场的平均浮盈/浮亏状态。</p>
                        <p><span class="text-yellow-400">看盘指南：</span>当指标 < 1.0 时，市场整体处于“浮亏”状态，属于长周期极佳定投建仓区；当指标 > 3.7 时，市场浮盈极大，泡沫随时破裂。</p>
                    </div>
                    <div class="border-l-2 border-slate-600 pl-4">
                        <h4 class="font-bold text-slate-100 text-base mb-1 flex items-center justify-between">
                            <span>6. NUPL (Net Unrealized Profit/Loss)</span>
                        </h4>
                        <p><span class="text-cyan-400">原理：</span>衡量全网筹码的净未实现利润与亏损状态，偏向情绪指标。</p>
                        <p><span class="text-yellow-400">看盘指南：</span>跌破 0 意味着大面积亏损，恐慌情绪达到冰点；突破 0.75 意味着市场极度贪婪，进入“亢奋”状态（Euphoria），随时见顶。</p>
                    </div>
                    <div class="border-l-2 border-slate-600 pl-4">
                        <h4 class="font-bold text-slate-100 text-base mb-1 flex items-center justify-between">
                            <span>7. SOPR (Spent Output Profit Ratio)</span>
                            <a href="https://charts.bgeometrics.com/dashboard_trend_dark.html" target="_blank" class="text-xs text-blue-400 hover:text-blue-300 flex items-center">🔗 BGeometrics 图表</a>
                        </h4>
                        <p><span class="text-cyan-400">原理：</span>计算当日在链上转移的 BTC 相比上次移动的盈亏情况。判断抛压是止盈还是割肉。</p>
                        <p><span class="text-yellow-400">看盘指南：</span>持续 < 1 说明人们在割肉。熊市末期极佳建仓区。</p>
                    </div>
                    <div class="border-l-2 border-slate-600 pl-4">
                        <h4 class="font-bold text-slate-100 text-base mb-1 flex items-center justify-between">
                            <span>8. CBBI (综合牛市指数)</span>
                            <a href="https://cbbi.info/" target="_blank" class="text-xs text-blue-400 hover:text-blue-300 flex items-center">🔗 CBBI 官网</a>
                        </h4>
                        <p><span class="text-cyan-400">原理：</span>整合多个顶级链上指标的综合得分 (0-100)，避免单一指标失效。</p>
                        <p><span class="text-yellow-400">看盘指南：</span>< 15 提示深熊极度低估；> 80 提示狂暴牛市见顶风险。</p>
                    </div>
                    <div class="border-l-2 border-slate-600 pl-4">
                        <h4 class="font-bold text-slate-100 text-base mb-1 flex items-center justify-between">
                            <span>9. Pi Cycle Top</span>
                        </h4>
                        <p><span class="text-cyan-400">原理：</span>当短期均线 (111日) 疯狂拉升上穿长期均线乘数 (350日×2) 时，历史周期均在此附近见顶。</p>
                        <p><span class="text-yellow-400">看盘指南：</span>属于纯粹的“危险报警器”，警报响起时应考虑清仓逃顶。</p>
                    </div>
                    <div class="border-l-2 border-slate-600 pl-4">
                        <h4 class="font-bold text-slate-100 text-base mb-1 flex items-center justify-between">
                            <span>10. 山寨季指数 (Altcoin Season Index)</span>
                            <a href="https://www.blockchaincenter.net/en/altcoin-season-index/" target="_blank" class="text-xs text-blue-400 hover:text-blue-300 flex items-center">🔗 官方指数网站</a>
                        </h4>
                        <p><span class="text-cyan-400">原理：</span>衡量排名前20的主流山寨币在过去 90 天内跑赢比特币的比例。</p>
                        <p><span class="text-yellow-400">看盘指南：</span>如果在高位(>75)，说明山寨群魔乱舞，随时可能崩盘，此时有买点也应该买大饼避险；如果在极低的底部(<25)，说明山寨泡沫挤干，此时买入主流山寨币将获得超高的翻倍弹性。</p>
                    </div>
                </div>
            </div>
        </div>
    </div>

    <script>
        async function loadData() {
            try {
                // Add version parameter to bypass old edge cache
                const res = await fetch('/api/data?v=3.2');
                const data = await res.json();
                
                if(data.error) {
                    document.getElementById('loading').innerText = '数据加载失败: ' + data.error;
                    return;
                }

                // Single source of truth: the raw numerics from the backend.
                // A fallback may refresh a raw value; every threshold is then compared
                // exactly once, strictly, mirroring src/calc.ts. No signal is ever
                // derived from the rounded display strings.
                data.raw = data.raw || {};

                // Backward compatibility: a payload still served from the 1h edge cache
                // predates the raw block, so rebuild it from the display values.
                if (Object.keys(data.raw).length === 0) {
                    const asPct = function (v) { return parseFloat(String(v).replace('%', '')) / 100; };
                    data.raw = {
                        rsi: parseFloat(data.rsi14),
                        ma60Deviation: asPct(data.ma60Deviation),
                        fearAndGreed: parseFloat(data.fearAndGreed),
                        puellMultiple: parseFloat(data.puellMultiple),
                        mvrv: parseFloat(data.mvrv),
                        nupl: parseFloat(data.nupl),
                        sopr: parseFloat(data.sopr),
                        cbbi: parseFloat(data.cbbi)
                    };
                }

                // Client-side CBBI fallback (if Cloudflare Worker was blocked)
                if (data.cbbi === '--') {
                    try {
                        const cbbiRes = await fetch('https://colintalkscrypto.com/cbbi/data/latest.json');
                        const cbbiData = await cbbiRes.json();
                        if (cbbiData && cbbiData.Confidence) {
                            const keys = Object.keys(cbbiData.Confidence);
                            const score = Math.round(cbbiData.Confidence[keys[keys.length - 1]] * 100);
                            data.raw.cbbi = score;
                            data.cbbi = score;
                        }
                    } catch(e) {
                        console.error('Frontend CBBI fetch failed', e);
                    }
                }

                // Client-side BGeometrics fallback (if Cloudflare Worker was rate-limited)
                async function fallbackBGeometrics(key) {
                    const shown = data[key];
                    if (!(shown && shown.toString().startsWith('Err:'))) return;
                    try {
                        const res = await fetch('https://api.bgeometrics.com/v1/' + key);
                        if (!res.ok) return;
                        const list = await res.json();
                        if (!list || list.length === 0) return;
                        const latest = list[list.length - 1];
                        const v = latest[key];
                        if (typeof v === 'number' && isFinite(v)) {
                            data.raw[key] = v;
                            data[key] = key === 'sopr' ? v.toFixed(3) : v.toFixed(2);
                        }
                        if (latest.d) {
                            const prev = data.onchainDate;
                            data.onchainDate = prev && prev > latest.d ? prev : latest.d;
                            data.onchainDateOldest = data.onchainDateOldest && data.onchainDateOldest < latest.d
                                ? data.onchainDateOldest : latest.d;
                            const lagMs = Date.now() - Date.parse(data.onchainDate + 'T00:00:00Z');
                            if (isFinite(lagMs)) data.onchainLagDays = Math.max(0, Math.round(lagMs / 86400000));
                        }
                    } catch(e) {
                        console.error('Frontend ' + key + ' fetch failed', e);
                    }
                }

                await fallbackBGeometrics('mvrv');
                await fallbackBGeometrics('nupl');
                await fallbackBGeometrics('sopr');

                const r = data.raw;
                const hasVal = function (v) { return typeof v === 'number' && isFinite(v); };
                const below = function (v, t) { return hasVal(v) && v < t; };
                const above = function (v, t) { return hasVal(v) && v > t; };

                const checks = {
                    rsi: below(r.rsi, 35),
                    ma: below(r.ma60Deviation, -0.15),
                    fear: below(r.fearAndGreed, 30),
                    puell: below(r.puellMultiple, 0.5),
                    mvrv: below(r.mvrv, 1.0),
                    nupl: below(r.nupl, 0),
                    sopr: below(r.sopr, 1.0),
                    cbbiBottom: below(r.cbbi, 15),
                    fearTop: above(r.fearAndGreed, 80),
                    puellTop: above(r.puellMultiple, 3.0),
                    mvrvTop: above(r.mvrv, 3.7),
                    nuplTop: above(r.nupl, 0.75),
                    cbbiTop: above(r.cbbi, 80),
                    piTop: !!data.piCycleTriggered
                };

                const eval = data.evaluation || { details: {} };
                eval.details = Object.assign({}, eval.details, {
                    isRsiTriggered: checks.rsi,
                    isMaTriggered: checks.ma,
                    isFearTriggered: checks.fear,
                    isFearTop: checks.fearTop,
                    isPuellTriggered: checks.puell,
                    isPuellTop: checks.puellTop,
                    isMvrvTriggered: checks.mvrv,
                    isMvrvTop: checks.mvrvTop,
                    isNuplTriggered: checks.nupl,
                    isNuplTop: checks.nuplTop,
                    isSoprTriggered: checks.sopr,
                    isPiCycleTop: checks.piTop,
                    isCbbiTop: checks.cbbiTop,
                    isCbbiBottom: checks.cbbiBottom
                });

                eval.triggers = ['rsi', 'ma', 'fear', 'puell', 'mvrv', 'nupl', 'sopr', 'cbbiBottom']
                    .filter(function (k) { return checks[k]; }).length;
                eval.topWarnings = ['fearTop', 'puellTop', 'mvrvTop', 'nuplTop', 'cbbiTop', 'piTop']
                    .filter(function (k) { return checks[k]; }).length;

                document.getElementById('loading').style.display = 'none';
                document.getElementById('dashboard').classList.remove('hidden');

                // Fill values
                document.getElementById('btc-price').innerText = '$' + data.price.toLocaleString();
                
                // helper to elegantly show error: normal users see "--", devs can hover for error info
                function renderValueOrError(id, valStr) {
                    const el = document.getElementById(id);
                    if (!el) return;
                    if (valStr && valStr.toString().startsWith('Err:')) {
                        let rawErr = valStr.toString().replace('Err: ', '');
                        let displayErr = rawErr;
                        if (rawErr.includes('429')) displayErr = '请求被限流 (' + rawErr + ')';
                        else if (rawErr.includes('401') || rawErr.includes('403')) displayErr = 'API权限受限 (' + rawErr + ')';
                        else if (rawErr.includes('API_KEY Missing')) displayErr = '未配置 API Key';

                        el.innerHTML = '-- ' +
                            '<div class="relative inline-block group ml-2">' +
                            '<span class="text-sm text-red-500/80 font-normal cursor-help">⚠️</span>' +
                            '<div class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block w-max max-w-xs bg-slate-800 text-slate-200 text-xs rounded py-1 px-2 border border-slate-600 shadow-lg z-50">' +
                            displayErr +
                            '</div></div>';
                    } else {
                        el.innerText = valStr;
                    }
                }
                
                function renderThermometer(id, valStr, min, max, bottomThreshold, topThreshold, isBottomTriggered, isTopTriggered) {
                    const container = document.getElementById(id);
                    if (!container) return;

                    const val = parseFloat(valStr);
                    if (isNaN(val) || (valStr && valStr.toString().startsWith('Err:'))) {
                        container.innerHTML = '';
                        return;
                    }

                    const clampPct = function (pct) { return Math.max(0, Math.min(100, pct)); };

                    const clampedVal = Math.max(min, Math.min(max, val));
                    const valPercent = clampPct(((clampedVal - min) / (max - min)) * 100);

                    const bottomPercent = bottomThreshold !== null ? clampPct(((bottomThreshold - min) / (max - min)) * 100) : 0;
                    const topPercent = topThreshold !== null ? clampPct(((max - topThreshold) / (max - min)) * 100) : 0;

                    const bottomHTML = bottomThreshold !== null
                        ? '<div class="absolute bottom-0 left-0 w-full bg-green-500/30" style="height: ' + bottomPercent + '%"></div>'
                        : '';
                    const topHTML = topThreshold !== null
                        ? '<div class="absolute top-0 left-0 w-full bg-red-500/30" style="height: ' + topPercent + '%"></div>'
                        : '';

                    let fillColor = 'from-slate-500 to-slate-400';
                    if (isBottomTriggered) fillColor = 'from-green-500 to-green-400';
                    else if (isTopTriggered) fillColor = 'from-red-500 to-red-400';
                    else if (bottomThreshold === null && topThreshold === null) fillColor = 'from-cyan-500 to-blue-500';

                    container.innerHTML =
                        '<div class="absolute inset-0 rounded-full overflow-hidden">' +
                            '<!-- Safe Bottom Zone -->' +
                            bottomHTML +
                            '<!-- Danger Top Zone -->' +
                            topHTML +
                            '<!-- Value trail -->' +
                            '<div class="absolute bottom-0 left-0 w-full bg-gradient-to-t ' + fillColor + ' opacity-80 transition-all duration-1000" style="height: ' + valPercent + '%"></div>' +
                        '</div>' +
                        '<!-- Current Value Cursor -->' +
                        '<div class="absolute w-5 h-1.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)] rounded-full z-10 transition-all duration-1000 left-1/2 -translate-x-1/2" style="bottom: ' + valPercent + '%; transform: translate(-50%, 50%);"></div>';
                    container.classList.remove('hidden');
                }

                renderValueOrError('val-rsi', data.rsi14);
                renderValueOrError('val-ma', data.ma60Deviation);
                renderValueOrError('val-fear', data.fearAndGreed);
                renderValueOrError('val-puell', data.puellMultiple);
                renderValueOrError('val-mvrv', data.mvrv);
                renderValueOrError('val-nupl', data.nupl);
                renderValueOrError('val-sopr', data.sopr);
                renderValueOrError('val-cbbi', data.cbbi);
                
                // Render thermometers
                renderThermometer('thermo-rsi', data.rsi14, 10, 90, 35, null, checks.rsi, false);
                renderThermometer('thermo-ma', data.ma60Deviation?.replace('%', ''), -30, 30, -15, null, checks.ma, false);
                renderThermometer('thermo-fear', data.fearAndGreed, 0, 100, 30, 80, checks.fear, checks.fearTop);
                renderThermometer('thermo-puell', data.puellMultiple, 0, 4.0, 0.5, 3.0, checks.puell, checks.puellTop);
                renderThermometer('thermo-mvrv', data.mvrv, 0, 5.0, 1.0, 3.7, checks.mvrv, checks.mvrvTop);
                renderThermometer('thermo-nupl', data.nupl, -0.2, 1.0, 0, 0.75, checks.nupl, checks.nuplTop);
                renderThermometer('thermo-sopr', data.sopr, 0.8, 1.2, 1.0, null, checks.sopr, false);
                renderThermometer('thermo-cbbi', data.cbbi, 0, 100, 15, 80, checks.cbbiBottom, checks.cbbiTop);

                const piEl = document.getElementById('val-pi');
                if (piEl) piEl.innerText = checks.piTop ? '⚠️ 危险' : '安全';
                if (checks.piTop) {
                    document.getElementById('val-pi').classList.add('text-red-500');
                    document.getElementById('card-pi').classList.add('glow-red');
                }
                
                document.getElementById('alt-season').innerText = '山寨季指数 (前20): ' + data.altcoinSeasonIndex;
                document.getElementById('update-time').innerText = new Date(data.timestamp).toLocaleString();


                
                // Ratings: the ladder ships from the server, so a level can never
                // start in one place here and another place in src/calc.ts.
                const BOTTOM_FALLBACK = [{ min: 6, label: '强力买入' }, { min: 4, label: '分批定投' }, { min: 3, label: '开始分批' }, { min: 1, label: '保持关注' }, { min: 0, label: '持币观望' }];
                const TOP_FALLBACK = [{ min: 4, label: '极度危险' }, { min: 2, label: '顶部预警' }, { min: 0, label: '安全' }];
                const bottomLadder = Array.isArray(data.ladder) && data.ladder.length > 0 ? data.ladder : BOTTOM_FALLBACK;
                const topLadder = Array.isArray(data.topLadder) && data.topLadder.length > 0 ? data.topLadder : TOP_FALLBACK;

                const pickLabel = function (ladder, n) {
                    for (let i = 0; i < ladder.length; i++) {
                        if (n >= ladder[i].min) return ladder[i].label;
                    }
                    return ladder[ladder.length - 1].label;
                };

                const BOTTOM_TONE = {
                    '强力买入': { cls: 'text-green-400', glow: true },
                    '分批定投': { cls: 'text-yellow-400', glow: true },
                    '开始分批': { cls: 'text-amber-400', glow: false },
                    '保持关注': { cls: 'text-slate-300', glow: false },
                    '持币观望': { cls: 'text-slate-500', glow: false }
                };
                const TOP_TONE = {
                    '极度危险': { cls: 'text-red-600', glow: true },
                    '顶部预警': { cls: 'text-red-400', glow: true },
                    '安全': { cls: 'text-green-500', glow: false }
                };

                eval.bottomRating = pickLabel(bottomLadder, eval.triggers);
                eval.topRating = pickLabel(topLadder, eval.topWarnings);

                const bRatingEl = document.getElementById('bottom-rating');
                const bSignalCard = document.getElementById('bottom-signal-card');
                const bTone = BOTTOM_TONE[eval.bottomRating] || BOTTOM_TONE['持币观望'];
                bRatingEl.innerText = eval.bottomRating;
                bRatingEl.className = 'text-4xl font-black mb-4 uppercase ' + bTone.cls;
                bSignalCard.classList.remove('glow-green');
                if (bTone.glow) bSignalCard.classList.add('glow-green');

                const tRatingEl = document.getElementById('top-rating');
                const tSignalCard = document.getElementById('top-signal-card');
                const tTone = TOP_TONE[eval.topRating] || TOP_TONE['安全'];
                tRatingEl.innerText = eval.topRating;
                tRatingEl.className = 'text-4xl font-black mb-4 uppercase ' + tTone.cls;
                tSignalCard.classList.remove('glow-red');
                if (tTone.glow) tSignalCard.classList.add('glow-red');

                document.getElementById('bottom-trigger-count').innerText = eval.triggers + ' / 8 底部指标达标';
                document.getElementById('top-trigger-count').innerText = eval.topWarnings + ' / 6 逃顶指标触发';

                // On-chain data lag
                const lagEl = document.getElementById('onchain-lag');
                if (lagEl && data.onchainDate) {
                    let lagText = ' ｜ 链上数据截止 ' + data.onchainDate;
                    if (data.onchainDateOldest && data.onchainDateOldest !== data.onchainDate) {
                        lagText += '（最早 ' + data.onchainDateOldest + '）';
                    }
                    if (typeof data.onchainLagDays === 'number') {
                        lagText += '，滞后 ' + data.onchainLagDays + ' 天';
                    }
                    lagEl.textContent = lagText;
                    if (typeof data.onchainLagDays === 'number' && data.onchainLagDays > 2) {
                        lagEl.className = 'text-amber-400';
                    }
                }

                // Altcoin logic
                const altAction = document.getElementById('alt-action');
                if (data.altcoinSeasonIndex > 75) {
                    altAction.innerText = '⚠️ 山寨指数高位：群魔乱舞，优先买入大饼避险！';
                } else if (data.altcoinSeasonIndex < 25) {
                    altAction.innerText = '💡 山寨泡沫挤干：建议重点布局市值前20的主流山寨币！';
                } else {
                    altAction.innerText = '当前为中间震荡区，均衡配置。';
                }

                // Single writer for card glow + value colour, driven by the same checks.
                const applyGlow = function (id, isBottomTriggered, isTopTriggered) {
                    const el = document.getElementById(id);
                    if (!el) return;

                    el.classList.remove('glow-green', 'glow-red');
                    if (isBottomTriggered) el.classList.add('glow-green');
                    else if (isTopTriggered) el.classList.add('glow-red');

                    const valEl = el.querySelector('[id^="val-"]');
                    if (!valEl) return;
                    valEl.classList.remove('text-green-500', 'text-red-500', 'text-white');
                    if (isBottomTriggered) valEl.classList.add('text-green-500');
                    else if (isTopTriggered) valEl.classList.add('text-red-500');
                    else valEl.classList.add('text-white');
                };

                applyGlow('card-rsi', checks.rsi, false);
                applyGlow('card-ma', checks.ma, false);
                applyGlow('card-fear', checks.fear, checks.fearTop);
                applyGlow('card-puell', checks.puell, checks.puellTop);
                applyGlow('card-mvrv', checks.mvrv, checks.mvrvTop);
                applyGlow('card-nupl', checks.nupl, checks.nuplTop);
                applyGlow('card-sopr', checks.sopr, false);
                applyGlow('card-cbbi', checks.cbbiBottom, checks.cbbiTop);

            } catch(e) {
                document.getElementById('loading').innerText = '网络错误';
            }
        }
        loadData();
    </script>
</body>
</html>
  `;
  return c.html(html);
});

export default app;
