/* BL-060 hosting-domain-cost-checker (vanilla JS, client-side only). 参考目安（2026年12月時点） */
(function (root) {
  'use strict';
  var STORAGE_KEY = 'hosting_domain_cost_checker_v1';

  var DEFAULTS = {
    siteType: 'static', commercial: false, years: 3, domainType: 'subdomain',
    registrar: 'onamae', fx: 160.5, fxFee: 3.63,
    domainFirst: null, domainRenew: null, surchargePct: null,
    overrides: {}
  };

  // Domain presets (税込, 円). first = 初年度, renew = 2年目以降の通常更新料(維持調整費前)
  var DOMAINS = {
    onamae:    { label: 'お名前.com', surcharge: 25.5, com: { first: 1408, renew: 1408 }, jp: { first: 1, renew: 3124 } },
    xserver:   { label: 'XServerドメイン', surcharge: 0, com: { first: 1750, renew: 1750 }, jp: { first: 3102, renew: 3102 } },
    cloudflare:{ label: 'Cloudflare Registrar（ドル建て）', surcharge: 0, usd: { com: 11.17 }, com: {}, jp: null }
  };

  // Servers: totals by contract months (税込, 円). null => derive from nearest known term.
  var SERVERS = {
    sakura:   { label: 'さくらのレンタルサーバ スタンダード', group: 'budget', totals: { 12: 6600, 24: 12936, 36: 18000 }, freeDomain: false, wp: true },
    lolilite: { label: 'ロリポップ！ ライト', group: 'budget', totals: { 12: 6468, 36: 11880 }, freeDomain: false, wp: true },
    xserver:  { label: 'エックスサーバー スタンダード', group: 'wp', totals: { 12: 13200, 24: 25080, 36: 35640 }, freeDomain: true, wp: true },
    conoha:   { label: 'ConoHa WING ベーシック', group: 'wp', totals: { 12: 13068, 24: 24684, 36: 34848 }, freeDomain: true, wp: true },
    lolihigh: { label: 'ロリポップ！ ハイスピード', group: 'wp', totals: { 12: 12540, 36: 23760 }, freeDomain: true, wp: true }
  };

  function num(v, def, min) {
    var n = (typeof v === 'string' && v.trim() === '') ? NaN : Number(v);
    if (!isFinite(n)) return def;
    if (min !== undefined && n < min) return def;
    return n;
  }
  function yen(n) { return Math.round(n).toLocaleString('ja-JP') + '円'; }

  function normalize(input) {
    var s = {};
    var i = input || {};
    s.siteType = ['static', 'nextjs_app', 'wordpress'].indexOf(i.siteType) >= 0 ? i.siteType : DEFAULTS.siteType;
    s.commercial = i.commercial === true || i.commercial === 'true';
    var y = Math.round(num(i.years, 3));
    s.years = (y >= 1 && y <= 3) ? y : 3;
    s.domainType = ['subdomain', 'com', 'jp'].indexOf(i.domainType) >= 0 ? i.domainType : 'subdomain';
    s.registrar = DOMAINS[i.registrar] ? i.registrar : 'onamae';
    s.fx = num(i.fx, DEFAULTS.fx, 0);
    s.fxFee = num(i.fxFee, DEFAULTS.fxFee, 0);
    s.domainFirst = i.domainFirst == null || i.domainFirst === '' ? null : num(i.domainFirst, null, 0);
    s.domainRenew = i.domainRenew == null || i.domainRenew === '' ? null : num(i.domainRenew, null, 0);
    s.surchargePct = i.surchargePct == null || i.surchargePct === '' ? null : num(i.surchargePct, null, 0);
    s.overrides = {};
    var ov = i.overrides || {};
    Object.keys(SERVERS).concat(['vercelPro']).forEach(function (k) {
      if (ov[k] != null && ov[k] !== '') { var m = num(ov[k], null, 0); if (m !== null) s.overrides[k] = m; }
    });
    return s;
  }

  function usdToYen(usd, s, round) { return (round ? Math.round : Math.floor)(usd * s.fx * (1 + s.fxFee / 100)); }

  // Per-year domain cost array (length years) for given registrar; null if unsupported
  function domainSchedule(s, registrar, years) {
    if (s.domainType === 'subdomain') { var z = []; for (var a = 0; a < years; a++) z.push(0); return z; }
    var d = DOMAINS[registrar];
    var first, renew, sur;
    if (registrar === 'cloudflare') {
      if (s.domainType !== 'com') return null;
      first = renew = usdToYen(d.usd.com, s, true); sur = 0;
    } else {
      var p = d[s.domainType];
      first = p.first; renew = p.renew; sur = d.surcharge;
    }
    if (registrar === s.registrar) {
      if (s.domainFirst !== null) first = s.domainFirst;
      if (s.domainRenew !== null) renew = s.domainRenew;
      if (s.surchargePct !== null) sur = s.surchargePct;
    }
    var out = [];
    for (var n = 0; n < years; n++) {
      out.push(n === 0 ? Math.round(first) : Math.round(renew * (1 + sur / 100)));
    }
    return out;
  }

  function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }

  function serverTotal(id, s, years) {
    var sv = SERVERS[id];
    if (s.overrides[id] != null) return Math.round(s.overrides[id] * 12 * years);
    var t = sv.totals;
    var months = years * 12;
    if (t[months] != null) return t[months];
    // no exact term: use the 12-month plan repeatedly
    return t[12] * years;
  }

  function vercelProMonthly(s) {
    if (s.overrides.vercelPro != null) return Math.round(s.overrides.vercelPro);
    return usdToYen(20, s);
  }

  function computeRoutes(input) {
    var s = normalize(input);
    var years = s.years;
    var routes = [];
    var sched = domainSchedule(s, s.registrar, years);
    var domainTotal = sched ? sum(sched) : null;
    var domainNote = sched ? '' : '選択したレジストラは当該ドメイン非対応';

    function mk(id, label, serverCost, supported, reason, freeDomain, extra) {
      var dom = domainTotal;
      if (freeDomain && s.domainType === 'com') dom = 0;
      var total = (supported && dom !== null) ? serverCost + dom : null;
      if (supported && dom === null) { supported = false; reason = domainNote; }
      var r = {
        id: id, label: label, serverTotal: serverCost, domainTotal: dom, total: total,
        monthly: total === null ? null : Math.round(total / (years * 12)),
        supported: supported, reason: reason || ''
      };
      if (extra) Object.keys(extra).forEach(function (k) { r[k] = extra[k]; });
      routes.push(r);
    }

    var isWP = s.siteType === 'wordpress';
    var isNext = s.siteType === 'nextjs_app';
    var staticReason = isWP ? 'WordPress非対応（静的出力除く）' : '';

    mk('github', 'GitHub Pages（無料）', 0, !isWP, staticReason, false,
      { note: s.commercial ? '規約上、商用SaaS・eコマース用途は不可（要確認）' : '' });
    mk('cloudflare', 'Cloudflare Pages（無料）', 0, !isWP, staticReason, false);

    var vercelPro = s.commercial;
    var vm = vercelPro ? vercelProMonthly(s) : 0;
    mk('vercel', vercelPro ? 'Vercel Pro（商用自動判定）' : 'Vercel Hobby（非商用）', vm * 12 * years, !isWP, staticReason, false,
      { vercelPlan: vercelPro ? 'pro' : 'hobby', vercelMonthly: vm });

    function best(group, label, id) {
      var cands = Object.keys(SERVERS).filter(function (k) { return SERVERS[k].group === group; }).map(function (k) {
        var st = serverTotal(k, s, years);
        var dom = domainTotal;
        if (SERVERS[k].freeDomain && s.domainType === 'com') dom = 0;
        return { k: k, st: st, tot: dom === null ? Infinity : st + dom };
      }).sort(function (a, b) { return a.tot - b.tot; });
      var c = cands[0];
      var supported = !isNext;
      mk(id, label + '：' + SERVERS[c.k].label, c.st, supported, isNext ? 'Next.js SSR等のNode実行環境は非対応（静的出力のみ可）' : '', SERVERS[c.k].freeDomain,
        { serverId: c.k, options: cands.map(function (x) { return { id: x.k, label: SERVERS[x.k].label, total: x.tot === Infinity ? null : x.tot, serverTotal: x.st }; }) });
    }
    best('budget', '格安レンタルサーバー', 'budget');
    best('wp', 'WordPress定番サーバー', 'wp');

    var ranked = routes.filter(function (r) { return r.supported && r.total !== null; })
      .sort(function (a, b) { return a.total - b.total; });
    var cheapest = ranked.length ? ranked[0] : null;
    var budget = routes.filter(function (r) { return r.id === 'budget' && r.total !== null; })[0];
    var saving = (cheapest && budget && cheapest.id !== 'budget') ? budget.total - cheapest.total : 0;

    return { state: s, routes: routes, ranked: ranked, cheapest: cheapest, savingVsBudget: saving, domainSchedule: sched };
  }

  // Domain registrar 3-year (and longer) comparison with reversal year
  function domainCompare(input, horizon) {
    var s = normalize(input);
    horizon = horizon || 10;
    var regs = ['onamae', 'xserver', 'cloudflare'];
    var rows = regs.map(function (r) {
      var sch = domainSchedule(s, r, horizon);
      if (!sch) return { id: r, label: DOMAINS[r].label, supported: false };
      var cum = [], t = 0;
      sch.forEach(function (v) { t += v; cum.push(t); });
      return { id: r, label: DOMAINS[r].label, supported: true, schedule: sch, cumulative: cum, totalN: cum[s.years - 1], effectiveRenew: sch[1] };
    });
    var a = rows[0], b = rows[1], reversal = null;
    if (a.supported && b.supported) {
      for (var n = 0; n < horizon; n++) if (a.cumulative[n] > b.cumulative[n]) { reversal = n + 1; break; }
    }
    return { rows: rows, reversalYear: reversal, subdomain: s.domainType === 'subdomain' };
  }

  function alerts(input) {
    var s = normalize(input);
    var res = computeRoutes(s);
    var out = [];
    if (s.siteType === 'static') {
      var budget = res.routes.filter(function (r) { return r.id === 'budget'; })[0];
      out.push({ id: 'static_overinvest', level: 'warn',
        text: '静的サイトなら無料静的ホスティング（GitHub Pages / Cloudflare Pages）で足ります。有料レンタルサーバーだと' + s.years + '年で' + yen(budget && budget.serverTotal || 0) + '〜のサーバー代が余計にかかります。' });
    }
    if (s.commercial) {
      out.push({ id: 'vercel_commercial', level: 'danger',
        text: 'Vercel Hobbyは個人・非商用限定です。アフィリエイト・有料商品・SaaS等の商用利用はProプラン（$20/月≒' + yen(vercelProMonthly(s)) + '/月）が必要です。' });
    }
    if (s.siteType === 'wordpress') {
      out.push({ id: 'wp_unsupported', level: 'warn',
        text: 'WordPressはPHP/DBが必要なため、GitHub Pages / Cloudflare Pages / Vercelは非対応（静的出力プラグイン利用を除く）です。' });
    }
    if (s.domainType !== 'subdomain' && s.registrar === 'onamae') {
      var pct = s.surchargePct !== null ? s.surchargePct : DOMAINS.onamae.surcharge;
      out.push({ id: 'maintenance_fee', level: 'warn',
        text: 'お名前.comは2026年10月以降、ドメインにサービス維持調整費' + pct + '%が加算されます（初年度1円等のキャンペーン後の更新料に注意）。' });
    }
    if (s.siteType === 'wordpress') {
      out.push({ id: 'lockin', level: 'warn',
        text: '長期一括契約（36ヶ月等）は途中解約しても残期間の返金が受けられません。運営をやめた・無料ホスティングへ移行した場合は丸ごと損失です。' });
      if (s.years === 1) {
        out.push({ id: 'short_contract', level: 'info',
          text: '1年契約では長期割引や独自ドメイン永久無料特典の効果が小さくなります。更新時の料金改定・自動更新にも注意してください。' });
      }
    }
    return out;
  }

  function checklist(input) {
    var s = normalize(input);
    var r = computeRoutes(s);
    var lines = ['【サーバー・ドメイン契約前チェックリスト】（参考目安（2026年12月時点））'];
    lines.push('□ サイト種別: ' + ({ static: '静的サイト', nextjs_app: 'Next.js等', wordpress: 'WordPress' })[s.siteType] + ' / 商用・収益化: ' + (s.commercial ? 'あり' : 'なし') + ' / 想定期間: ' + s.years + '年');
    if (r.cheapest) lines.push('□ 試算上の最安ルート: ' + r.cheapest.label + '（' + s.years + '年総額 ' + yen(r.cheapest.total) + '）');
    lines.push('□ 無料静的ホスティングで要件を満たせないか確認した');
    lines.push('□ Vercel Hobbyは非商用限定（商用ならPro）を確認した');
    lines.push('□ ドメインの2年目以降の更新料とサービス維持調整費（お名前.com 25.50%等）を確認した');
    lines.push('□ 長期一括契約は途中解約でも返金されない点を確認した');
    lines.push('□ 自動更新・料金改定の時期と更新時の価格を確認した');
    lines.push('□ 各社の公式料金表・キャンペーン条件・為替レートを最終申込前に再確認した');
    lines.push('※概算比較です。最終判断は各社公式情報で行ってください。');
    return lines.join('\n');
  }

  var api = {
    STORAGE_KEY: STORAGE_KEY, DEFAULTS: DEFAULTS, DOMAINS: DOMAINS, SERVERS: SERVERS,
    normalize: normalize, computeRoutes: computeRoutes, domainCompare: domainCompare,
    alerts: alerts, checklist: checklist, yen: yen, vercelProMonthly: vercelProMonthly
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.HostingChecker = api;

  // ---------- UI ----------
  if (typeof document === 'undefined') return;
  var $ = function (id) { return document.getElementById(id); };

  function readForm() {
    var ov = {};
    document.querySelectorAll('[data-ov]').forEach(function (el) { ov[el.getAttribute('data-ov')] = el.value; });
    return {
      siteType: $('siteType').value, commercial: $('commercial').checked, years: $('years').value,
      domainType: $('domainType').value, registrar: $('registrar').value,
      fx: $('fx').value, fxFee: $('fxFee').value,
      domainFirst: $('domainFirst').value, domainRenew: $('domainRenew').value, surchargePct: $('surchargePct').value,
      overrides: ov
    };
  }
  function writeForm(s) {
    if (!s) return;
    ['siteType', 'years', 'domainType', 'registrar', 'fx', 'fxFee', 'domainFirst', 'domainRenew', 'surchargePct'].forEach(function (k) {
      if (s[k] != null && $(k)) $(k).value = s[k];
    });
    $('commercial').checked = !!s.commercial;
    document.querySelectorAll('[data-ov]').forEach(function (el) {
      var v = s.overrides && s.overrides[el.getAttribute('data-ov')];
      if (v != null) el.value = v;
    });
  }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }

  function render() {
    var form = readForm();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(form)); } catch (e) {}
    var res = computeRoutes(form);
    var html = '';
    res.routes.forEach(function (r) {
      var isBest = res.cheapest && res.cheapest.id === r.id;
      html += '<div class="route' + (isBest ? ' best' : '') + (r.supported ? '' : ' ng') + '">' +
        '<div class="rt">' + esc(r.label) + (isBest ? ' <span class="chip">最安</span>' : '') + '</div>' +
        (r.supported && r.total !== null
          ? '<div class="rv">' + res.state.years + '年実質総額 <b>' + yen(r.total) + '</b>（月換算 ' + yen(r.monthly) + '）</div>' +
            '<div class="rs">サーバー等 ' + yen(r.serverTotal) + ' ＋ ドメイン ' + yen(r.domainTotal) + '</div>'
          : '<div class="rv">非対応／算出不可: ' + esc(r.reason) + '</div>') +
        (r.note ? '<div class="rs">' + esc(r.note) + '</div>' : '') + '</div>';
    });
    $('routes').innerHTML = html;
    $('saving').textContent = res.cheapest && res.savingVsBudget > 0
      ? '無料／低コスト構成にした場合、格安レンタルサーバー比で ' + yen(res.savingVsBudget) + ' 削減'
      : '';

    var dc = domainCompare(form, 10);
    var dh = '';
    if (dc.subdomain) dh = '<p>無料サブドメインを選択中（ドメイン費0円）。</p>';
    else {
      dh = '<table><tr><th>レジストラ</th><th>' + res.state.years + '年累計</th><th>2年目以降/年</th></tr>';
      dc.rows.forEach(function (r) {
        dh += r.supported ? '<tr><td>' + esc(r.label) + '</td><td>' + yen(r.totalN) + '</td><td>' + yen(r.effectiveRenew) + '</td></tr>'
          : '<tr><td>' + esc(r.label) + '</td><td colspan="2">非対応</td></tr>';
      });
      dh += '</table>';
      if (dc.reversalYear) dh += '<p>お名前.comの累計は ' + dc.reversalYear + '年目でXServerドメインを上回ります（維持調整費の影響）。</p>';
    }
    $('domainCard').innerHTML = dh;

    $('alerts').innerHTML = alerts(form).map(function (a) {
      return '<div class="alert ' + a.level + '" data-alert="' + a.id + '">' + esc(a.text) + '</div>';
    }).join('');
    $('checklistText').textContent = checklist(form);
  }

  function init() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) {}
    writeForm(saved);
    document.querySelectorAll('input,select').forEach(function (el) { el.addEventListener('input', render); el.addEventListener('change', render); });
    $('copyBtn').addEventListener('click', function () {
      var t = $('checklistText').textContent;
      var done = function () { $('copyMsg').textContent = 'コピーしました'; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () { $('copyMsg').textContent = 'コピー失敗'; });
      else { var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) {} document.body.removeChild(ta); }
    });
    $('resetBtn').addEventListener('click', function () {
      try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
      location.reload();
    });
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(typeof window !== 'undefined' ? window : globalThis);
