#!/usr/bin/env node
// Bus Affair Wrapped: turns an encounters CSV export into shareable PNG cards.
// Usage: node scripts/wrapped/generate.mjs <encounters.csv> [--year 2026] [--out wrapped-out] [--size 1080x1350]
// See scripts/wrapped/export.sql for the query that produces the CSV.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync as fileExists, copyFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';

// ---------- args ----------
const args = process.argv.slice(2);
const opt = (name, def) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : def;
};
const csvPath = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1]?.startsWith('--') !== true);
if (!csvPath) {
	console.error('Usage: node generate.mjs <encounters.csv> [--year 2026] [--out dir] [--size 1080x1350]');
	process.exit(1);
}
const YEAR = Number(opt('year', new Date().getFullYear()));
const VIDEO = args.includes('--video'); // render an animated 9:16 reel instead of PNG posts
const OUT = resolve(opt('out', 'wrapped-out'), VIDEO ? 'video' : '.');
const MAXM = Number(opt('max-month', 11)); // exclude months after this one (default: December is left out)
const [W, H] = opt('size', VIDEO ? '1080x1920' : '1080x1350').split('x').map(Number);
const CHROME =
	process.env.CHROME ||
	['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
if (!CHROME) {
	console.error('Chrome not found. Set CHROME=/path/to/chrome');
	process.exit(1);
}

// ---------- csv ----------
function parseCsv(text) {
	const rows = [];
	let row = [], field = '', q = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (q) {
			if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
			else if (c === '"') q = false;
			else field += c;
		} else if (c === '"') q = true;
		else if (c === ',') { row.push(field); field = ''; }
		else if (c === '\n' || c === '\r') {
			if (c === '\r' && text[i + 1] === '\n') i++;
			row.push(field); field = '';
			if (row.length > 1 || row[0] !== '') rows.push(row);
			row = [];
		} else field += c;
	}
	if (field !== '' || row.length) { row.push(field); rows.push(row); }
	const [head, ...body] = rows;
	// the Supabase export writes missing values as the text "null"
	const val = (v) => (v == null || /^null$/i.test(v.trim()) ? '' : v);
	return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), val(r[i] ?? '')])));
}

const all = parseCsv(readFileSync(csvPath, 'utf8')).map((r) => {
	const ts = (r.local_time || r.created_at || '').replace('T', ' ');
	const modelLabel = r.model ? `${r.year_introduced} ${r.manufacturer} ${r.model}` : null;
	return {
		ts,
		date: ts.slice(0, 10),
		month: Number(ts.slice(5, 7)),
		year: Number(ts.slice(0, 4)),
		bus: r.bus_number,
		agency: r.agency,
		ridden: r.type === 'boarded',
		route: r.route || null,
		routeName: r.route_name || null,
		model: modelLabel,
		mfr: r.manufacturer || null,
		fuel: r.fuel_type || null,
		len: Number(r.length_ft) || null
	};
});
const data = all.filter((r) => r.year === YEAR && r.month <= MAXM).sort((a, b) => a.ts.localeCompare(b.ts));
if (!data.length) { console.error(`No encounters in ${YEAR}`); process.exit(1); }
const rides = data.filter((r) => r.ridden);
const seen = data.filter((r) => !r.ridden);

// ---------- stats helpers ----------
const rangeSets = new Map();
for (const r of data) {
	if (!r.model) continue;
	const prefix = r.bus.length > 2 ? `${r.bus.slice(0, -2)}XX` : r.bus;
	(rangeSets.get(r.model) || rangeSets.set(r.model, new Set()).get(r.model)).add(prefix);
}
const modelRange = (m) => {
	const p = [...(rangeSets.get(m) || [])].sort((a, b) => parseInt(a) - parseInt(b));
	return p.length > 3 ? `${p.slice(0, 3).join('/')}…` : p.join('/');
};
const fm = (m) => (m ? `${m} (${modelRange(m)})` : m);
const count = (rows, key) => {
	const m = new Map();
	for (const r of rows) { const k = key(r); if (k != null && k !== '') m.set(k, (m.get(k) || 0) + 1); }
	return [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true }));
};
const top = (rows, key) => count(rows, key)[0] || null;
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const fmtDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const routeName = new Map(data.filter((r) => r.route).map((r) => [r.route, r.routeName]));

const days = new Set(data.map((r) => r.date));
const uniqueBuses = new Set(data.map((r) => `${r.agency}:${r.bus}`));
const dates = data.map((r) => r.date).sort();

// busiest day by rides (fallback: all encounters)
const dayRows = rides.length ? rides : data;
const [busiestDate, busiestN] = top(dayRows, (r) => r.date);
const busiestRoutes = count(dayRows.filter((r) => r.date === busiestDate), (r) => r.route).map(([r]) => r);

// once-only lines and bus types
const busCounts = count(data, (r) => `${r.agency}:${r.bus}`);
const onceKeys = new Set(busCounts.filter(([, n]) => n === 1).map(([k]) => k));
const onlyOnce = (rows, key) => count(rows, key).filter(([, n]) => n === 1).map(([k]) => k);

// your bus
const [yourBus, yourBusN] = busCounts[0];
const yourBusId = yourBus.split(':')[1];
const yourBusModel = data.find((r) => `${r.agency}:${r.bus}` === yourBus)?.model;

// fun facts
const withModel = data.filter((r) => r.fuel);
const pct = (n, d) => (d ? Math.round((100 * n) / d) : 0);
const electricPct = pct(withModel.filter((r) => r.fuel === 'Electric').length, withModel.length);
const bendyPct = pct(data.filter((r) => r.len === 60).length, data.filter((r) => r.len).length);
const modelsSeen = new Set(data.map((r) => r.model).filter(Boolean)).size;

// longest daily streak
let streak = 0, best = 0, prev = null;
for (const d of [...days].sort()) {
	const cur = new Date(d + 'T12:00:00').getTime();
	streak = prev && cur - prev === 86400000 ? streak + 1 : 1;
	best = Math.max(best, streak);
	prev = cur;
}

// ---------- design ----------
const THEMES = [
	['#1b0b3a', '#6d28d9', '#f0abfc'],
	['#052e2b', '#0d9488', '#fde047'],
	['#3b0a1d', '#e11d48', '#fecdd3'],
	['#0a1f44', '#2563eb', '#a5f3fc'],
	['#2b1405', '#ea580c', '#fef08a'],
	['#102a12', '#16a34a', '#d9f99d'],
	['#1f1235', '#c026d3', '#fcd34d'],
	['#0b1a2e', '#0891b2', '#fda4af']
];
const s = (px) => Math.round((px * W) / 1080); // scale type to canvas width

function card(i, inner, theme = THEMES[i % THEMES.length]) {
	const [bg, mid, accent] = theme;
	return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
html,body{width:${W}px;height:${H}px;overflow:hidden}
body{font-family:"Avenir Next","Helvetica Neue",Helvetica,Arial,sans-serif;color:#fff;--accent:${accent};--mid:${mid};--bg:${bg};
 background:radial-gradient(120% 90% at 85% 8%,${mid} 0%,transparent 60%),radial-gradient(90% 70% at 0% 100%,${mid}88 0%,transparent 60%),${bg};
 padding:${H / W > 1.6 ? 230 : s(90)}px ${s(80)}px ${H / W > 1.6 ? 260 : s(90)}px;display:flex;flex-direction:column;position:relative}
.brand{font-weight:800;letter-spacing:.18em;text-transform:uppercase;font-size:${s(26)}px;opacity:.85;display:flex;align-items:center;gap:${s(14)}px}
.brand i{display:inline-block;width:${s(34)}px;height:${s(20)}px;border-radius:${s(6)}px;background:${accent}}
.foot{margin-top:auto;font-size:${s(24)}px;opacity:.6;letter-spacing:.08em;font-weight:600}
.body{flex:1;display:flex;flex-direction:column;justify-content:center;gap:${s(26)}px}
.kicker{font-size:${s(38)}px;font-weight:700;opacity:.9}
.big{font-size:${s(210)}px;font-weight:900;line-height:.95;letter-spacing:-.03em;color:${accent}}
.huge{font-size:${s(150)}px;font-weight:900;line-height:1;letter-spacing:-.03em;color:${accent}}
.title{font-size:${s(110)}px;font-weight:900;line-height:1.02;letter-spacing:-.025em}
.sub{font-size:${s(40)}px;font-weight:600;opacity:.85;line-height:1.25}
.small{font-size:${s(30)}px;opacity:.75;font-weight:600}
.row{display:flex;gap:${s(30)}px}
.panel{flex:1;background:#ffffff16;border:2px solid #ffffff22;border-radius:${s(36)}px;padding:${s(36)}px}
.body>.panel,.col .panel{flex:none}
.panel .label{font-size:${s(26)}px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;opacity:.7}
.panel .val{font-size:${s(84)}px;font-weight:900;color:${accent};line-height:1.05;margin-top:${s(10)}px;letter-spacing:-.02em}
.panel .val.t{font-size:${s(46)}px;line-height:1.15}
.panel .meta{font-size:${s(30)}px;font-weight:600;opacity:.8;margin-top:${s(8)}px}
.donut{border-radius:50%;-webkit-mask:radial-gradient(circle,transparent 57%,#000 58%)}
.legend{display:flex;flex-direction:column;gap:${s(14)}px}
.legend div{display:flex;align-items:center;gap:${s(18)}px;font-size:${s(36)}px;font-weight:700}
.legend i{width:${s(30)}px;height:${s(30)}px;border-radius:50%;flex:none}
.legend b{margin-left:auto;font-weight:900}
.legend span{opacity:.7;font-weight:600;font-size:${s(30)}px}
.chips{display:flex;flex-wrap:wrap;gap:${s(14)}px}
.chip{background:${accent};color:${bg};font-weight:900;font-size:${s(40)}px;padding:${s(8)}px ${s(24)}px;border-radius:${s(60)}px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:${s(20)}px}
.cell{background:#ffffff16;border:2px solid #ffffff22;border-radius:${s(28)}px;padding:${s(24)}px ${s(26)}px}
.cell .m{font-size:${s(24)}px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;opacity:.65}
.cell .r{font-size:${s(64)}px;font-weight:900;color:${accent};line-height:1.1}
.cell .c{font-size:${s(24)}px;opacity:.7;font-weight:600}
</style></head><body>
<div class="brand"><i></i>Bus Affair Wrapped ${YEAR}</div>
<div class="body">${inner}</div>
<div class="foot">BUSAFFAIR · SAN DIEGO MTS</div>
</body></html>`;
}

// Optional photos (scripts/wrapped/photos, see CREDITS.md). Skipped when the file is missing.
const CREDIT = 'Photo: Evan0512 / Wikimedia Commons, CC BY-SA 4.0';
const photo = (name, h, pos = 'center 60%', { credit = CREDIT, label = '', row = false, zoom = 1 } = {}) => {
	const f = new URL(`./photos/${name}`, import.meta.url);
	if (!fileExists(f)) return '';
	return `<div style="position:relative;height:${s(h)}px;border-radius:${s(row ? 28 : 36)}px;overflow:hidden;${row ? 'flex:1 1 0;min-width:0' : 'flex:none'}">
 <img data-zoom="${zoom}" src="${f.href}" style="width:100%;height:100%;object-fit:cover;object-position:${pos};transform:scale(${zoom});transform-origin:${pos}">
 <div style="position:absolute;left:${s(18)}px;bottom:${s(16)}px;font-size:${s(row ? 17 : 20)}px;font-weight:600;background:#000b;padding:${s(5)}px ${s(14)}px;border-radius:${s(20)}px">${credit}</div>${label ? `<div style="position:absolute;left:${s(16)}px;top:${s(14)}px;font-size:${s(22)}px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;background:var(--accent,#fff);color:#111;padding:${s(5)}px ${s(16)}px;border-radius:${s(20)}px">${label}</div>` : ''}</div>`;
};

const rl = (r) => (r ? `Route ${esc(r)}` : '–');
const topRide = top(rides, (r) => r.route);
const topSeenRoute = top(seen, (r) => r.route);
const topRideModel = top(rides, (r) => r.model);
const topSeenModel = top(seen, (r) => r.model);

const cards = [];

// 1 intro
cards.push(`<div class="kicker">${fmtDate(dates[0]).split(',')[1].trim()} → ${fmtDate(dates.at(-1)).split(',')[1].trim()}</div>
<div class="title">Your year<br>in buses.</div>
<div class="sub">${data.length} buses. ${days.size} days. One very specific hobby.</div>`);

// 1b where it started
const firstSeen = data[0];
const firstRide = rides[0] || firstSeen;
cards.push(`<div class="kicker">You started tracking on</div>
<div class="title" style="font-size:${s(88)}px">${esc(fmtDate(firstSeen.date))}</div>
<div class="panel"><div class="label">Your first ride · ${esc(fmtDate(firstRide.date))}</div>
 <div class="val t">Bus #${esc(firstRide.bus)}${firstRide.route ? ` on Route ${esc(firstRide.route)}` : ''}</div>
 <div class="meta">${esc([firstRide.routeName, fm(firstRide.model)].filter(Boolean).join(' · '))}</div></div>`);

// 2 totals
cards.push(`<div class="kicker">This year you logged</div>
<div class="big">${data.length}</div>
<div class="sub">bus encounters across ${uniqueBuses.size} different vehicles</div>
<div class="row">
 <div class="panel"><div class="label">Rode</div><div class="val">${rides.length}</div></div>
 <div class="panel"><div class="label">Spotted</div><div class="val">${seen.length}</div></div>
 <div class="panel"><div class="label">Days</div><div class="val">${days.size}</div></div>
</div>`);

// 3 top line
cards.push(`${photo('sdmts-1211-rapid-215.jpg', 380)}
<div class="kicker">Your #1 line</div>
<div class="huge">${rl(topRide?.[0])}</div>
<div class="sub">${esc(routeName.get(topRide?.[0]) || '')}</div>
<div class="small">Ridden ${topRide?.[1] ?? 0} times</div>
<div class="panel"><div class="label">Most spotted line</div>
 <div class="val">${rl(topSeenRoute?.[0])}</div>
 <div class="meta">${esc(routeName.get(topSeenRoute?.[0]) || '')} · seen ${topSeenRoute?.[1] ?? 0}×</div></div>`);

// 4 by month
const monthCells = MONTHS.slice(0, MAXM).map((m, idx) => {
	const t = top(rides.filter((r) => r.month === idx + 1), (r) => r.route);
	return t
		? `<div class="cell"><div class="m">${m}</div><div class="r">${esc(t[0])}</div><div class="c">${t[1]} rides</div></div>`
		: `<div class="cell" style="opacity:.55"><div class="m">${m}</div><div class="r">–</div><div class="c">0 rides</div></div>`;
});
cards.push(`<div class="kicker">Your line, month by month</div>
<div class="grid">${monthCells.join('')}</div>`);

// 5 top bus type
const typePhotos = [
	photo('sdmts-1216-balboa.jpg', 300, '38% 52%', { credit: 'Evan0512 · Wikimedia · CC BY-SA 4.0', label: 'Rode', row: true, zoom: 1.7 }),
	photo('sdmts-2025-xn40-route12.jpg', 300, 'center 60%', { credit: 'Thatsocalguy · Wikimedia · CC BY-SA 4.0', label: 'Spotted', row: true })
];
cards.push(`<div class="kicker">Your #1 bus type</div>
${typePhotos.every(Boolean) ? `<div class="row" style="flex:none">${typePhotos.join('')}</div>` : ''}
<div class="row col" style="flex-direction:column">
 <div class="panel"><div class="label">Rode the most</div><div class="val t">${esc(fm(topRideModel?.[0]) ?? '–')}</div><div class="meta">${topRideModel?.[1] ?? 0} rides</div></div>
 <div class="panel"><div class="label">Spotted the most</div><div class="val t">${esc(fm(topSeenModel?.[0]) ?? '–')}</div><div class="meta">${topSeenModel?.[1] ?? 0} sightings</div></div>
</div>
<div class="small">${modelsSeen} different bus models logged this year</div>`);

// 5b manufacturer split (donut)
const mfrCounts = count(data.filter((r) => r.mfr), (r) => r.mfr);
const mfrTotal = mfrCounts.reduce((a, [, n]) => a + n, 0);
const mainMfrs = mfrCounts.slice(0, 2);
const otherN = mfrTotal - mainMfrs.reduce((a, [, n]) => a + n, 0);
const slices = [...mainMfrs.map(([name, n], i) => [name, n, i === 0 ? 'var(--accent)' : '#ffffff']), ...(otherN ? [['Other', otherN, '#ffffff55']] : [])];
const pctOf = (n) => Math.round((100 * n) / mfrTotal);
const donutSegs = slices.map(([, n, c]) => [(100 * n) / mfrTotal, c]);
const conic = (k) => {
	let acc = 0;
	return `conic-gradient(from 0deg, ${donutSegs.map(([p, c]) => { const a = acc, b = (acc += p * k); return `${c} ${a}% ${b}%`; }).join(', ')}${'' /* rest transparent */}, transparent ${acc}% 100%)`;
};
const rideMfr = count(rides.filter((r) => r.mfr), (r) => r.mfr);
const rideMfrTotal = rideMfr.reduce((a, [, n]) => a + n, 0);
const topRideMfr = rideMfr[0];
cards.push(`<div class="kicker">${esc(mainMfrs[0][0])} vs ${esc(mainMfrs[1]?.[0] ?? 'the rest')}</div>
<div style="position:relative;width:${s(420)}px;height:${s(420)}px;align-self:center;flex:none">
 <div class="donut" data-segs='${esc(JSON.stringify(donutSegs)).replace(/&quot;/g, '"').replace(/'/g, '&#39;')}' style="width:100%;height:100%;background:${conic(1)}"></div>
 <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center"><div class="val" style="font-size:${s(96)}px;font-weight:900;color:var(--accent);line-height:1">${mfrTotal}</div><div class="small">buses logged</div></div>
</div>
<div class="legend">${slices.map(([name, n, c]) => `<div><i style="background:${c}"></i>${esc(name)}<b>${pctOf(n)}%</b><span>${n}</span></div>`).join('')}</div>
${topRideMfr ? `<div class="panel"><div class="label">Rode the most</div><div class="val t">${esc(topRideMfr[0])}</div><div class="meta">${topRideMfr[1]} of ${rideMfrTotal} rides · ${pct(topRideMfr[1], rideMfrTotal)}%${rideMfr[1] ? ` (${esc(rideMfr[1][0])}: ${pct(rideMfr[1][1], rideMfrTotal)}%)` : ''}</div></div>` : ''}`);

// 6 busiest day
cards.push(`<div class="kicker">Your busiest day</div>
<div class="title" style="font-size:${s(88)}px">${esc(fmtDate(busiestDate))}</div>
<div class="big" style="font-size:${s(190)}px">${busiestN}</div>
<div class="sub">${rides.length ? 'rides' : 'buses'} in a single day</div>
<div class="chips">${busiestRoutes.slice(0, 8).map((r) => `<span class="chip">${esc(r)}</span>`).join('')}</div>`);

// 7 one-hit wonder: a single bus you rode exactly once (prefers one with a photo)
const BUS_PHOTOS = { 1302: 'sdmts-1302-route7.jpg' }; // bus number -> file in scripts/wrapped/photos
const onceBuses = rides.filter((r) => onceKeys.has(`${r.agency}:${r.bus}`));
const featured = onceBuses.find((r) => BUS_PHOTOS[r.bus] && fileExists(new URL(`./photos/${BUS_PHOTOS[r.bus]}`, import.meta.url))) || onceBuses[0];
const SHOW_SINGLE_BUS = false; // set true to bring back the single-bus (#1302) slide
if (SHOW_SINGLE_BUS && featured) {
	const fmtDay = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
	cards.push(`${photo(BUS_PHOTOS[featured.bus] || '', 400, 'center 60%')}
<div class="kicker">The one-hit wonder</div>
<div class="huge">#${esc(featured.bus)}</div>
<div class="sub">Ridden exactly once: ${esc(fmtDay(featured.date))}${featured.route ? ` on Route ${esc(featured.route)}` : ''}</div>
<div class="small">${esc(fm(featured.model) || '')}</div>
<div class="small" style="opacity:.55">…and ${onceBuses.length - 1} other buses you only rode once</div>`);
}

// 7b a whole bus type you rode only once (oldest one wins)
const FLEET_OLDEST_YEAR = 2011; // earliest model year in the fleet data
const typesOnce = onlyOnce(rides, (r) => r.model).sort((x, y) => parseInt(x) - parseInt(y));
const oneType = typesOnce[0];
if (oneType) {
	const ride = rides.find((r) => r.model === oneType);
	const alsoSeen = seen.filter((r) => r.model === oneType).length;
	const day = new Date(ride.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
	cards.push(`${photo('', 0)}<div class="kicker">${parseInt(oneType) === FLEET_OLDEST_YEAR ? 'The oldest bus type in the fleet' : 'A bus type you rode only once'}</div>
<div class="title" style="font-size:${s(84)}px">${esc(fm(oneType))}</div>
<div class="sub">You rode it exactly once.</div>
<div class="panel"><div class="label">Your one ride</div><div class="val">${esc(day)}</div>
 <div class="meta">Bus #${esc(ride.bus)}${ride.route ? ` on Route ${esc(ride.route)}` : ''}${alsoSeen ? ` · spotted ${alsoSeen} other time${alsoSeen > 1 ? 's' : ''}` : ' · never spotted again'}</div></div>`);
}

// 8 your bus + fun facts
cards.push(`${photo('sdmts-1216-balboa.jpg', 380, 'center 55%')}
<div class="kicker">The bus you couldn't escape</div>
<div class="huge">#${esc(yourBusId)}</div>
<div class="sub">${yourBusN} encounters${yourBusModel ? ` · ${esc(fm(yourBusModel))}` : ''}</div>
<div class="row">
 <div class="panel"><div class="label">Electric</div><div class="val">${electricPct}%</div></div>
 <div class="panel"><div class="label">Bendy</div><div class="val">${bendyPct}%</div></div>
 <div class="panel"><div class="label">Streak</div><div class="val">${best}d</div></div>
</div>`);

// 9 ad (brand blue, uses the app icon)
const icon = `data:image/svg+xml;base64,${readFileSync(new URL('../../static/icon.svg', import.meta.url)).toString('base64')}`;
const AD_THEME = ['#0a1f44', '#2563eb', '#ffffff'];
const adIndex = cards.length;
cards.push(`<img src="${icon}" style="width:${s(190)}px;height:${s(190)}px;border-radius:${s(44)}px">
<div class="title" style="font-size:${s(96)}px">Start tracking your bus rides.</div>
<div class="sub">Log every San Diego MTS bus you ride or spot.</div>
<div class="chips"><span class="chip" style="font-size:${s(64)}px;padding:${s(14)}px ${s(40)}px">busaffair.com</span></div>`);

// ---------- render ----------
mkdirSync(OUT, { recursive: true });
cards.forEach((inner, i) => {
	const n = String(i + 1).padStart(2, '0');
	const html = join(OUT, `card-${n}.html`);
	const png = join(OUT, `bus-affair-wrapped-${YEAR}-${n}.png`);
	writeFileSync(html, card(i, inner, i === adIndex ? AD_THEME : undefined));
	if (VIDEO) return;
	execFileSync(
		CHROME,
		['--headless=new', '--disable-gpu', '--hide-scrollbars', `--window-size=${W},${H}`, '--force-device-scale-factor=1', `--screenshot=${png}`, `file://${html}`],
		{ stdio: 'ignore' }
	);
	console.log('wrote', png);
});

// ---------- video (reel) ----------
if (VIDEO) {
	const SLOW = Number(opt('slow', 1.4)); // >1 stretches the reel (pass --slow 1 for the original pace)
	const AUDIO = args.includes('--audio') ? opt('audio') : null; // optional music: slides and transitions snap to its beat
	const FPS = 30;
	let FADE = 0.45 * (1 + (SLOW - 1) / 2), ANIM_END = 2.4 * SLOW, START0 = 0.2 * SLOW, STEPMAX = 0.16 * SLOW; // transition length, entrance timing
	let durations = cards.map((_, i) => (({ 0: 2.8, 4: 4.2, [adIndex]: 4.4 })[i] ?? 3.6) * SLOW);
	let music = null;
	if (AUDIO) {
		const { analyze } = await import('./beats.mjs');
		const a = analyze(AUDIO, Number(opt('analyze-from', 40)), 60, Number(opt('lowpass', 0))); // analyse a steady section of the track
		const beat = a.beat, phase0 = a.firstBeat % beat;
		const startAt = Number(opt('start', 8)); // earliest point in the track to start from, in seconds
		const S = phase0 + Math.ceil((startAt - phase0) / beat) * beat; // snap the audio start to a beat
		const beats = durations.map((d) => Math.max(6, Math.round(d / beat / 2) * 2)); // whole pairs of beats per slide
		const cuts = [];
		beats.reduce((acc, b) => (cuts.push(acc + b * beat), acc + b * beat), 0);
		FADE = beat; ANIM_END = 5 * beat; START0 = FADE / 2; STEPMAX = beat / 2; // cut = middle of each transition, on a beat
		durations = beats.map((_, k) => (k === 0 ? cuts[0] + FADE / 2 : k === beats.length - 1 ? cuts[k] - cuts[k - 1] + FADE / 2 : cuts[k] - cuts[k - 1] + FADE));
		music = { file: AUDIO, S, total: cuts.at(-1), bpm: a.bpm, beats };
		console.log(`music: ${a.bpm} BPM, ${music.total.toFixed(1)}s, beats per slide: ${beats.join(',')}`);
	}

	// Runs inside each card page: staggered fade/slide-in plus count-up for plain numbers.
	const animScript = `(() => {
	  const targets = [];
	  for (const el of document.querySelectorAll('.body > *')) {
	    if (el.matches('.grid, .chips, .row')) targets.push(...el.children); else targets.push(el);
	  }
	  const items = targets.map((el, i) => {
	    const num = el.matches('.big,.huge,.val') ? el : el.querySelector('.val');
	    const m = num && num.textContent.trim().match(/^(\\d+)(%|d)?$/);
	    return { el, i, num: m ? num : null, end: m ? +m[1] : 0, suffix: m?.[2] || '' };
	  });
	  const ease = (p) => 1 - Math.pow(1 - p, 3);
	  const step = Math.min(${STEPMAX}, (${ANIM_END} - ${START0} - 0.6 * ${SLOW}) / Math.max(1, items.length - 1)); // keep long lists inside the animation window
	  window.__setT = (t) => {
	    for (const it of items) {
	      const start = ${START0} + it.i * step, p = Math.min(1, Math.max(0, (t - start) / (0.6 * ${SLOW}))), e = ease(p);
	      it.el.style.opacity = e;
	      it.el.style.transform = 'translateY(' + (1 - e) * 70 + 'px) scale(' + (0.96 + 0.04 * e) + ')';
	      for (const img of it.el.querySelectorAll('img')) img.style.transform = 'scale(' + (+img.dataset.zoom || 1) * (1 + 0.06 * Math.min(1, t / (3.5 * ${SLOW}))) + ')';
	      const dn = it.el.querySelector('.donut');
	      if (dn) {
	        const k = ease(Math.min(1, Math.max(0, (t - start) / (1.3 * ${SLOW})))), segs = JSON.parse(dn.dataset.segs);
	        let acc = 0;
	        dn.style.background = 'conic-gradient(from 0deg, ' + segs.map(([p, c]) => { const a = acc, b = (acc += p * k); return c + ' ' + a + '% ' + b + '%'; }).join(', ') + ', transparent ' + acc + '% 100%)';
	      }
	      if (it.num) it.num.textContent = Math.round(it.end * ease(Math.min(1, Math.max(0, (t - start) / (1.3 * ${SLOW}))))) + it.suffix;
	    }
	  };
	  window.__setT(0);
	})()`;

	const tmp = mkdtempSync(join(tmpdir(), 'busaffair-chrome-'));
	const port = 9300 + Math.floor(Math.random() * 500);
	const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${tmp}`, `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
	try {
		let target;
		for (let i = 0; i < 50 && !target; i++) {
			await new Promise((r) => setTimeout(r, 200));
			try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page'); } catch {}
		}
		if (!target) throw new Error('Could not connect to Chrome');
		const ws = new WebSocket(target.webSocketDebuggerUrl);
		await new Promise((r) => (ws.onopen = r));
		let id = 0;
		const pending = new Map();
		ws.onmessage = (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id); };
		const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
		await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

		const clips = [];
		for (let c = 0; c < cards.length; c++) {
			const n = String(c + 1).padStart(2, '0');
			const dir = join(OUT, `frames-${n}`);
			rmSync(dir, { recursive: true, force: true });
			mkdirSync(dir, { recursive: true });
			await send('Page.navigate', { url: `file://${join(OUT, `card-${n}.html`)}` });
			for (let i = 0; i < 50; i++) {
				const r = await send('Runtime.evaluate', { expression: 'document.readyState' });
				if (r.result?.result?.value === 'complete') break;
				await new Promise((r) => setTimeout(r, 100));
			}
			await send('Runtime.evaluate', { expression: animScript });
			const total = Math.round(durations[c] * FPS), animFrames = Math.min(total, Math.ceil(ANIM_END * FPS));
			const file = (f) => join(dir, `${String(f).padStart(4, '0')}.jpg`);
			for (let f = 0; f < animFrames; f++) {
				await send('Runtime.evaluate', { expression: `window.__setT(${f / FPS})` });
				const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
				writeFileSync(file(f), Buffer.from(shot.result.data, 'base64'));
			}
			for (let f = animFrames; f < total; f++) copyFileSync(file(animFrames - 1), file(f)); // settled: reuse last frame
			const clip = join(OUT, `clip-${n}.mp4`);
			execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(dir, '%04d.jpg'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', clip]);
			rmSync(dir, { recursive: true, force: true });
			clips.push(clip);
			console.log('clip', n, `${durations[c]}s`);
		}
		ws.close();

		// stitch with a rotating set of transitions (one per cut)
	const TRANSITIONS = ['circleopen', 'slideup', 'zoomin', 'wipeup', 'fade', 'slidedown', 'circleclose', 'squeezev', 'wipedown', 'fadeblack']; // nothing that moves left/right
		let chain = '', last = '[0:v]', acc = durations[0];
		for (let k = 1; k < clips.length; k++) {
			const out = k === clips.length - 1 ? '[v]' : `[x${k}]`;
			chain += `${last}[${k}:v]xfade=transition=${TRANSITIONS[(k - 1) % TRANSITIONS.length]}:duration=${FADE.toFixed(3)}:offset=${(acc - FADE).toFixed(3)}${out};`;
			last = out;
			acc += durations[k] - FADE;
		}
		const final = join(OUT, `bus-affair-wrapped-${YEAR}.mp4`);
		const audioIn = music ? ['-ss', music.S.toFixed(3), '-t', music.total.toFixed(3), '-i', music.file] : [];
		const audioChain = music ? `;[${clips.length}:a]afade=t=in:st=0:d=0.4,afade=t=out:st=${(music.total - 2.4).toFixed(3)}:d=2.4,volume=0.9[a]` : '';
		execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...clips.flatMap((c) => ['-i', c]), ...audioIn, '-filter_complex', chain.slice(0, -1) + audioChain, '-map', '[v]', ...(music ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '192k'] : []), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-r', String(FPS), '-movflags', '+faststart', final]);
		clips.forEach((c) => rmSync(c));
		console.log('wrote', final, `(${acc.toFixed(1)}s)`);
	} finally {
		chrome.kill();
		rmSync(tmp, { recursive: true, force: true });
	}
}
