// Turf Wars: the grid map, the title and the leaderboard, drawn from the member
// server's public standings feed (assets/standings-core.js reads and checks it).
(function () {
    'use strict';
    const rules = window.BkgStandings;
    const el = function (id) { return document.getElementById(id); };
    const BOARD_SHORT = 10;
    const HOT_SHORT = 8;
    const HOT_PINK = '#FF1493';
    const US_VIEW = [[24, -125], [50, -66]];
    let standings = null;
    let map = null;
    let showAll = false;
    let showAllHot = false;
    const layers = new Map();   // grid -> Leaflet rectangle
    let chosen = '';            // callsign picked in the lookup, highlighted on the map

    function node(tag, className, text) {
        const made = document.createElement(tag);
        if (className) made.className = className;
        if (text !== undefined) made.textContent = text;
        return made;
    }
    function swatch(call) {
        const mark = node('span', 'sw');
        mark.style.background = rules.callColor(call);
        return mark;
    }
    const plural = function (n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); };
    function status(text) {
        el('turfStatus').textContent = text;
        el('turfStatus').hidden = !text;
    }

    // ---- the belt -------------------------------------------------------
    function renderBelt() {
        const holders = standings.turf.holders;
        el('beltHolder').textContent = holders.length ? rules.names(holders) : 'UP FOR GRABS';
        el('beltNote').textContent = holders.length === 0 ? 'Nobody holds any turf. First one in takes it.'
            : holders.length > 1 ? 'CONTESTED!! Tied for the biggest turf at ' + plural(standings.turf.sizes[holders[0]] || 0, 'grid') + ' each.'
            : 'Running ' + plural(standings.turf.sizes[holders[0]] || 0, 'grid') + '. Come and take it.';
        const risk = rules.titleRisk(standings);
        el('beltRisk').hidden = !risk;
        if (risk) {
            el('beltRisk').textContent = '⚠ TITLE ON THE LINE: ' + rules.names(risk.challengers)
                + (risk.gap === 0 ? (risk.challengers.length > 1 ? ' are' : ' is') + ' level on turf. One more grid takes it.'
                    : (risk.challengers.length > 1 ? ' are' : ' is') + ' 1 grid back.');
        }
    }
    function riskLine(risk) {
        return risk.kind === 'tied' ? rules.names(risk.owners) + ' are tied'
            : risk.owners[0] + ' leads ' + rules.names(risk.chasers) + ' by 1 sub-grid';
    }

    // ---- the map --------------------------------------------------------
    function stripes(svg, grid, owners) {
        const ns = 'http://www.w3.org/2000/svg';
        let defs = svg.querySelector('defs');
        if (!defs) { defs = document.createElementNS(ns, 'defs'); svg.insertBefore(defs, svg.firstChild); }
        const id = 'turf-stripes-' + grid;
        if (!defs.querySelector('#' + id)) {
            const pattern = document.createElementNS(ns, 'pattern');
            pattern.setAttribute('id', id);
            pattern.setAttribute('patternUnits', 'userSpaceOnUse');
            pattern.setAttribute('width', '12');
            pattern.setAttribute('height', '12');
            pattern.setAttribute('patternTransform', 'rotate(45)');
            [0, 1].forEach(function (half) {
                const band = document.createElementNS(ns, 'rect');
                band.setAttribute('x', String(half * 6));
                band.setAttribute('y', '0');
                band.setAttribute('width', '6');
                band.setAttribute('height', '12');
                band.setAttribute('fill', rules.callColor(owners[half % owners.length]));
                pattern.appendChild(band);
            });
            defs.appendChild(pattern);
        }
        return 'url(#' + id + ')';
    }
    function paint(grid) {
        const layer = layers.get(grid);
        const view = rules.gridView(standings, grid);
        const mine = chosen && view.owners.indexOf(chosen) >= 0;
        const close = rules.gridRisk(standings, grid).kind === 'close';
        layer.setStyle({
            color: mine ? '#ffffff' : close ? HOT_PINK : view.title ? '#FFD700' : '#000000',
            weight: mine ? 3 : close || view.title ? 2 : 1,
            dashArray: close ? '6 4' : null,
            fillColor: rules.callColor(view.owners[0]),
            fillOpacity: chosen && !mine ? 0.25 : 0.78
        });
        // Leaflet resets the fill on every restyle, so contested stripes go back on last.
        const path = layer.getElement();
        if (path && view.status === 'contested') path.setAttribute('fill', stripes(path.ownerSVGElement, grid, view.owners));
        if (mine || close || view.title) layer.bringToFront();
    }
    function popup(grid) {
        const view = rules.gridView(standings, grid);
        const box = node('div', 'turf-pop');
        box.append(node('b', '', grid), node('div', '', view.status === 'contested'
            ? 'CONTESTED: ' + rules.names(view.owners) : 'Held by ' + view.owners[0] + (view.title ? ' 👑' : '')));
        view.rows.forEach(function (row) {
            const line = node('div', 'row');
            const who = node('span', '');
            who.append(swatch(row.call), row.call);
            line.append(who, node('span', '', plural(row.held, 'sub-grid')));
            box.append(line);
        });
        box.append(node('div', '', plural(view.worked, 'sub-grid') + ' worked in here'));
        const risk = rules.gridRisk(standings, grid);
        if (risk.kind === 'close') box.append(node('div', 'warn', '⚠ ' + rules.names(risk.chasers) + (risk.chasers.length > 1 ? ' are' : ' is') + ' 1 sub-grid back'));
        return box;
    }
    function renderMap() {
        if (!window.L) { el('turfMapWrap').hidden = true; return; }
        if (!map) {
            map = window.L.map('turfMap', { minZoom: 2, maxZoom: 10, zoomSnap: 0.5, worldCopyJump: false });
            window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                maxZoom: 19,
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            }).addTo(map);
            map.fitBounds(US_VIEW);
        }
        layers.forEach(function (layer) { layer.remove(); });
        layers.clear();
        Object.keys(standings.turf.grids).forEach(function (grid) {
            const layer = window.L.rectangle(rules.gridBounds(grid));
            layer.bindPopup(function () { return popup(grid); });
            layer.addTo(map);
            layers.set(grid, layer);
        });
        layers.forEach(function (_, grid) { paint(grid); });
    }

    // ---- leaderboard, report, lookup -------------------------------------
    function renderBoard() {
        const rows = rules.turfBoard(standings);
        const list = el('boardList');
        list.replaceChildren();
        if (!rows.length) {
            const empty = node('div', 'kingpin-row');
            empty.append(node('span', 'kingpin-name', 'All open territory. Nobody holds a grid yet.'));
            list.append(empty);
        }
        rows.slice(0, showAll ? rows.length : BOARD_SHORT).forEach(function (row) {
            const line = node('div', 'kingpin-row');
            line.tabIndex = 0;
            line.setAttribute('role', 'button');
            const call = node('span', 'kingpin-call', row.call);
            line.append(node('span', 'kingpin-rank', row.holder ? '👑' : row.place + '.'), swatch(row.call), call,
                node('span', 'kingpin-name', row.holder ? 'TITLE HOLDER' : ''),
                node('span', 'kingpin-count', plural(row.size, 'grid')));
            const pick = function () { el('lookupCall').value = row.call; find(true); };
            line.addEventListener('click', pick);
            line.addEventListener('keydown', function (event) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(); } });
            list.append(line);
        });
        el('moreBoard').hidden = showAll || rows.length <= BOARD_SHORT;
    }
    function showGrid(grid) {
        const layer = layers.get(grid);
        if (!map || !layer) return;
        map.fitBounds(window.L.latLngBounds(rules.gridBounds(grid)).pad(1.5), { maxZoom: 7 });
        layer.openPopup();
        el('turfMap').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    function renderHot() {
        const zones = rules.hotZones(standings);
        const list = el('hotList');
        list.replaceChildren();
        if (!zones.length) list.append(node('div', 'report-row', 'All quiet. Nobody is within a sub-grid of anybody.'));
        zones.slice(0, showAllHot ? zones.length : HOT_SHORT).forEach(function (risk) {
            const line = node('div', 'report-row');
            line.tabIndex = 0;
            line.setAttribute('role', 'button');
            line.style.cursor = 'pointer';
            line.append(node('span', 'hl', risk.grid + '  '), riskLine(risk));
            const go = function () { showGrid(risk.grid); };
            line.addEventListener('click', go);
            line.addEventListener('keydown', function (event) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); go(); } });
            list.append(line);
        });
        el('moreHot').hidden = showAllHot || zones.length <= HOT_SHORT;
    }
    function renderReport() {
        const list = el('reportList');
        list.replaceChildren();
        const changes = standings.turf.titleChanges;
        if (!changes.length) { list.append(node('div', 'report-row', 'No title fights yet.')); return; }
        changes.forEach(function (change) {
            const took = rules.titleStory(change);
            const line = node('div', 'report-row');
            line.append(node('span', 'hl', rules.day(change.at) + '  '), took);
            list.append(line);
        });
    }
    function appendWatch(out, call) {
        const watch = rules.memberWatch(standings, call);
        if (watch.defend.length) {
            const line = node('div', 'watch');
            line.append(node('b', '', '⚠ DEFEND UR TURF: '), watch.defend.map(function (item) {
                return item.grid + ' (' + (item.kind === 'tied' ? 'tied with ' + rules.names(item.rivals) : rules.names(item.rivals) + ' 1 sub-grid back') + ')';
            }).join(', '));
            out.append(line);
        }
        if (watch.reach.length) {
            const line = node('div', 'watch reach');
            line.append(node('b', '', '🎯 IN REACH: '), watch.reach.map(function (item) {
                return item.grid + ' (1 sub-grid behind ' + rules.names(item.owners) + ')';
            }).join(', '));
            out.append(line);
        }
    }
    function find(scroll) {
        const out = el('lookupOut');
        const result = rules.memberTurf(standings, el('lookupCall').value);
        chosen = result.kind === 'found' ? result.call : '';
        if (map) map.closePopup();
        layers.forEach(function (_, grid) { paint(grid); });
        out.replaceChildren();
        if (result.kind === 'empty') return;
        if (result.kind === 'none') {
            out.textContent = result.call + ' holds no turf right now. Get on the air and take some!!';
            appendWatch(out, result.call);
            return;
        }
        out.append(node('strong', 'hl', result.call), ': ' + plural(result.size, 'grid')
            + (result.holder ? ', and the title!! 👑' : ', #' + result.place + ' on the board.'));
        if (result.owned.length) out.append(node('div', '', 'Holds: ' + result.owned.join(', ')));
        if (result.contested.length) out.append(node('div', '', 'Contested: ' + result.contested.join(', ')));
        appendWatch(out, result.call);
        const mine = result.owned.concat(result.contested);
        if (map && mine.length) {
            let bounds = null;
            mine.forEach(function (grid) {
                const box = window.L.latLngBounds(rules.gridBounds(grid));
                bounds = bounds ? bounds.extend(box) : box;
            });
            map.fitBounds(bounds.pad(0.6), { maxZoom: 7 });
            if (scroll) el('turfMap').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }
    el('lookupGo').addEventListener('click', function () { if (standings) find(true); });
    el('lookupCall').addEventListener('keydown', function (event) { if (event.key === 'Enter' && standings) find(true); });
    el('moreBoard').addEventListener('click', function () { showAll = true; renderBoard(); });
    el('moreHot').addEventListener('click', function () { showAllHot = true; renderHot(); });

    // ---- start ----------------------------------------------------------
    const meta = document.querySelector('meta[name="bkg-member-api"]');
    const url = rules.feedUrl(meta && meta.content);
    if (!url) return;   // Not open yet: the page keeps its "soon" note and calls nothing.
    status('Loading the turf…');
    fetch(url, { credentials: 'omit' })
        .then(function (response) { if (!response.ok) throw new Error('returned ' + response.status); return response.json(); })
        .then(function (json) {
            standings = rules.read(json);
            if (!standings) throw new Error('unreadable');
            el('turfLive').hidden = false;
            status(Object.keys(standings.turf.grids).length ? '' : 'All open territory!! Nobody has claimed a grid yet. Send in a log and be first.');
            renderBelt();
            renderMap();
            renderBoard();
            renderHot();
            renderReport();
            el('turfStamp').textContent = plural(standings.qsos, 'QSO') + ' on the books'
                + (standings.generatedAt ? ' · scored ' + rules.day(standings.generatedAt) : '');
        })
        .catch(function () { status("Couldn't load the turf right now. Try again in a bit."); });
}());
