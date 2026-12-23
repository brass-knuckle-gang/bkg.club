// Six Degrees of BKG: pick two members, see the chain of Jump Ins between
// them on a map and as a list. The chain math is in assets/degrees-core.js.
(function () {
    'use strict';
    const rules = window.BkgDegrees;
    const el = function (id) { return document.getElementById(id); };
    // The build leaves its START/END comment markers inside the data block.
    let members = [];
    try {
        members = JSON.parse(el('bkg-degrees-data').textContent.replace(/<!--[\s\S]*?-->/g, '').trim() || '[]');
    } catch (e) { members = []; }
    const graph = rules.buildGraph(members);
    const US_VIEW = [[24, -125], [50, -66]];
    let map = null;
    let drawn = null;

    function node(tag, className, text) {
        const made = document.createElement(tag);
        if (className) made.className = className;
        if (text !== undefined) made.textContent = text;
        return made;
    }
    function place(member) {
        const where = member.state || member.dx || '';
        return where ? (member.flag ? member.flag + ' ' : '') + where : '';
    }
    function status(text, isError) {
        el('dgStatus').textContent = text;
        el('dgStatus').classList.toggle('is-error', !!isError);
    }

    // ---- the map (the page still works if Leaflet is down) ---------------
    if (typeof L !== 'undefined') {
        map = L.map('dgMap', { worldCopyJump: false, scrollWheelZoom: false });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 12,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(map);
        map.fitBounds(US_VIEW);
        drawn = L.layerGroup().addTo(map);
    } else {
        el('dgMap').hidden = true;
    }

    function drawMap(steps) {
        if (!map) return;
        drawn.clearLayers();
        const route = rules.route(steps);
        if (!route.stops.length) { map.fitBounds(US_VIEW); return; }
        route.legs.forEach(function (leg) {
            L.polyline(leg.points, { className: 'dg-leg-glow', interactive: false }).addTo(drawn);
            L.polyline(leg.points, { className: leg.gap ? 'dg-leg dg-leg-gap' : 'dg-leg', interactive: false }).addTo(drawn);
        });
        const last = steps.length;
        route.stops.forEach(function (stop) {
            const ends = stop.steps.indexOf(1) !== -1 ? ' dg-pin-from' : stop.steps.indexOf(last) !== -1 ? ' dg-pin-to' : '';
            const label = stop.steps.join('·');
            const pin = node('div', 'dg-pin' + ends, label);
            const size = Math.max(30, 14 + label.length * 9);
            const popup = node('div', 'dg-popup');
            stop.steps.forEach(function (number) {
                const m = steps[number - 1].member;
                const line = node('div');
                line.appendChild(node('strong', '', number + '. ' + m.call));
                line.appendChild(document.createTextNode(' ' + m.name + (place(m) ? ' · ' + place(m) : '')));
                popup.appendChild(line);
            });
            L.marker([stop.lat, stop.lon], {
                icon: L.divIcon({ className: 'dg-pin-wrap', html: pin.outerHTML, iconSize: [size, 30], iconAnchor: [size / 2, 15] }),
                title: stop.steps.map(function (number) { return steps[number - 1].member.call; }).join(', '),
            }).bindPopup(popup).addTo(drawn);
        });
        const corners = route.stops.map(function (stop) { return [stop.lat, stop.lon]; });
        route.legs.forEach(function (leg) { leg.points.forEach(function (point) { corners.push(point); }); });
        map.fitBounds(corners, { padding: [36, 36], maxZoom: 9 });
        return route;
    }

    // ---- the chain list ---------------------------------------------------
    function linkLine(step, after) {
        const date = step.link.date ? ' · ' + step.link.date : '';
        if (step.link.kind === 'up') return '▲ jumped in by ' + after.member.call + date;
        if (step.link.kind === 'down') return '▼ jumped in ' + after.member.call + date;
        return '↔ worked ' + after.member.call;
    }
    function drawChain(steps) {
        const list = el('dgChain');
        list.textContent = '';
        steps.forEach(function (step, i) {
            const m = step.member;
            const row = node('li', 'dg-step' + (i === 0 ? ' is-from' : i === steps.length - 1 ? ' is-to' : ''));
            row.appendChild(node('span', 'dg-step-n', String(i + 1)));
            const who = node('div', 'dg-step-who');
            const call = node('a', 'dg-step-call', m.call);
            call.href = 'https://www.qrz.com/db/' + encodeURIComponent(m.call);
            call.target = '_blank';
            call.rel = 'noopener';
            who.appendChild(call);
            who.appendChild(node('span', 'dg-step-name', m.name));
            who.appendChild(node('span', 'dg-step-meta', 'BKG #' + String(m.num).padStart(3, '0') + (place(m) ? ' · ' + place(m) : '')
                + (rules.located(m) ? '' : ' · not on the map')));
            if (step.top) who.appendChild(node('span', 'dg-step-tag', 'WHERE THE LINES MEET'));
            row.appendChild(who);
            list.appendChild(row);
            if (step.link) list.appendChild(node('li', 'dg-link dg-link-' + step.link.kind, linkLine(step, steps[i + 1])));
        });
    }

    // ---- running a trace --------------------------------------------------
    function show(from, to, quiet) {
        const path = rules.trace(graph, from.call, to.call);
        el('dgResult').hidden = !path;
        if (!path) { status('No chain between ' + from.call + ' and ' + to.call + '. That should not happen. Tell an officer!!', true); return; }
        const steps = rules.chain(graph, path);
        const degrees = path.length - 1;
        el('dgPair').textContent = from.call + ' ⟷ ' + to.call;
        el('dgCount').textContent = degrees + (degrees === 1 ? ' DEGREE' : ' DEGREES');
        el('dgVerdict').textContent = rules.verdict(degrees);
        el('dgResult').classList.toggle('is-tight', degrees > 0 && degrees <= 6);
        drawChain(steps);
        const route = drawMap(steps);
        const off = steps.filter(function (step) { return !rules.located(step.member); }).length;
        el('dgMiles').textContent = (route && route.legs.length ? route.miles.toLocaleString('en-US') + ' miles of brass, QTH to QTH.' : '')
            + (off ? ' ' + off + (off === 1 ? ' member has' : ' members have') + ' no spot on the map, so the line skips ahead (dotted).' : '');
        status('');
        el('dgFrom').value = from.call;
        el('dgTo').value = to.call;
        const hash = '#' + from.call + ',' + to.call;
        if (!quiet && location.hash !== hash) history.replaceState(null, '', hash);
    }
    function run(quiet) {
        const from = rules.findMember(graph, el('dgFrom').value);
        const to = rules.findMember(graph, el('dgTo').value);
        if (!from || !to) {
            const missing = !from ? el('dgFrom').value : el('dgTo').value;
            status(missing.trim() ? '"' + missing.trim() + '" is not on the roster. Use a callsign or a BKG number.' : 'Put in two callsigns (or BKG numbers).', true);
            return;
        }
        show(from, to, quiet);
    }

    const calls = el('dgCalls');
    members.forEach(function (m) {
        const option = document.createElement('option');
        option.value = m.call;
        option.label = m.name + ' · #' + m.num;
        calls.appendChild(option);
    });
    el('dgForm').addEventListener('submit', function (event) { event.preventDefault(); run(false); });
    el('dgSwap').addEventListener('click', function () {
        const from = el('dgFrom').value;
        el('dgFrom').value = el('dgTo').value;
        el('dgTo').value = from;
        if (from.trim() && el('dgFrom').value.trim()) run(false);
    });
    el('dgRandom').addEventListener('click', function () {
        if (members.length < 2) return;
        const a = Math.floor(Math.random() * members.length);
        let b = Math.floor(Math.random() * (members.length - 1));
        if (b >= a) b++;
        show(members[a], members[b], false);
    });
    function fromHash() {
        const pair = decodeURIComponent(location.hash.slice(1)).split(',');
        if (pair.length !== 2) return;
        el('dgFrom').value = pair[0];
        el('dgTo').value = pair[1];
        run(true);
    }
    window.addEventListener('hashchange', fromHash);
    fromHash();
}());
