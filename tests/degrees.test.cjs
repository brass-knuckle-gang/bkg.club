const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const rules = require('../assets/degrees-core.js');
const root = path.join(__dirname, '..');

// N0A jumped in N0B and N0C; N0B jumped in N0D; N0D jumped in N0E; N0C jumped in N0F.
function member(call, num, sponsor, lat, lon) {
    const m = { call, name: 'Op ' + call, num, sponsor: sponsor || null, date: '2026-03-' + String(num).padStart(2, '0'), state: 'AL', dx: null };
    if (lat !== undefined) { m.lat = lat; m.lon = lon; }
    return m;
}
const gang = [
    member('N0A', 1, null, 40.7, -111.9),
    member('N0B', 2, 'N0A', 34.0, -86.0),
    member('N0C', 3, 'N0A', 33.7, -84.4),
    member('N0D', 4, 'N0B'),
    member('N0E', 5, 'N0D', 27.9, -82.5),
    member('N0F', 6, 'N0C', 33.7, -84.4),
];

test('the chain between two members climbs to the shared sponsor and back down', () => {
    const graph = rules.buildGraph(gang);
    assert.deepEqual(rules.trace(graph, 'N0E', 'N0F'), ['N0E', 'N0D', 'N0B', 'N0A', 'N0C', 'N0F']);
    assert.deepEqual(rules.trace(graph, 'N0F', 'N0E'), ['N0F', 'N0C', 'N0A', 'N0B', 'N0D', 'N0E']);
    assert.deepEqual(rules.trace(graph, 'N0B', 'N0B'), ['N0B']);
    assert.equal(rules.trace(graph, 'N0B', 'NOPE'), null);

    const steps = rules.chain(graph, rules.trace(graph, 'N0E', 'N0F'));
    assert.deepEqual(steps.map(step => step.link && step.link.kind), ['up', 'up', 'up', 'down', 'down', null]);
    assert.deepEqual(steps.map(step => step.top), [false, false, false, true, false, false]);
    // A Jump In carries the recruit's date whichever way the chain crosses it.
    assert.equal(steps[0].link.date, '2026-03-05');
    assert.equal(steps[3].link.date, '2026-03-03');
});

test('a straight line down one downline has no meeting point', () => {
    const graph = rules.buildGraph(gang);
    const steps = rules.chain(graph, rules.trace(graph, 'N0A', 'N0E'));
    assert.deepEqual(steps.map(step => step.member.call), ['N0A', 'N0B', 'N0D', 'N0E']);
    assert.ok(steps.every(step => !step.top));
});

test('members with no sponsor link stay unconnected, and logged QSOs can add shortcuts', () => {
    const loner = member('N0Z', 9, null);
    assert.equal(rules.trace(rules.buildGraph(gang.concat(loner)), 'N0Z', 'N0A'), null);
    const graph = rules.buildGraph(gang, [{ a: 'N0E', b: 'N0F' }, { a: 'N0E', b: 'GHOST' }]);
    assert.deepEqual(rules.trace(graph, 'N0E', 'N0F'), ['N0E', 'N0F']);
    assert.equal(rules.chain(graph, ['N0E', 'N0F'])[0].link.kind, 'qso');
});

test('members are found by callsign in any case or by BKG number', () => {
    const graph = rules.buildGraph(gang);
    for (const query of [' n0c ', '#3', 'bkg 3', 'BKG #003', '3']) assert.equal(rules.findMember(graph, query).call, 'N0C');
    for (const query of ['', 'N0', '#99', 'N0C extra']) assert.equal(rules.findMember(graph, query), null);
});

test('the map shares a pin for one spot and marks a leg that skips an unmapped member', () => {
    const graph = rules.buildGraph(gang);
    const route = rules.route(rules.chain(graph, rules.trace(graph, 'N0E', 'N0F')));
    // N0E, (N0D unmapped), N0B, N0A, N0C + N0F together in Atlanta
    assert.deepEqual(route.stops.map(stop => stop.steps), [[1], [3], [4], [5, 6]]);
    assert.deepEqual(route.legs.map(leg => leg.gap), [true, false, false]);
    assert.ok(route.miles > 3000 && route.miles < 4200, String(route.miles));
    assert.deepEqual(rules.route(rules.chain(graph, ['N0D'])), { stops: [], legs: [], miles: 0 });
});

test('a line across the Pacific keeps going the short way instead of wrapping the map', () => {
    const points = rules.arc([35.7, 139.7], [21.3, -157.9], 16);
    assert.equal(points.length, 17);
    assert.ok(points.every((point, i) => i === 0 || Math.abs(point[1] - points[i - 1][1]) < 20));
    assert.ok(Math.abs(points[16][1] - 202.1) < 0.001);
    const japan = member('JA1', 7, null, 35.7, 139.7), hawaii = member('KH6', 8, 'JA1', 21.3, -157.9), utah = member('N7', 9, 'KH6', 40.7, -111.9);
    const graph = rules.buildGraph([japan, hawaii, utah]);
    const route = rules.route(rules.chain(graph, ['JA1', 'KH6', 'N7']));
    assert.deepEqual(route.stops.map(stop => Math.round(stop.lon)), [140, 202, 248]);
    assert.deepEqual(rules.arc([10, 20], [10, 20], 8), [[10, 20], [10, 20]]);
});

test('the verdict only brags at six or less', () => {
    assert.match(rules.verdict(1), /ONE DEGREE/);
    assert.match(rules.verdict(6), /SIX DEGREES OR LESS/);
    assert.match(rules.verdict(7), /^Over six/);
    assert.match(rules.verdict(0), /same op/);
});

// ---- the page itself, with a stand-in document and no map ----------------
function page(hash) {
    const html = fs.readFileSync(path.join(root, 'degrees.html'), 'utf8');
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
    function element() {
        return {
            value: '', textContent: '', hidden: false, children: [], listeners: {}, className: '', href: '',
            classList: { flags: {}, toggle(name, on) { this.flags[name] = on; } },
            appendChild(child) { this.children.push(child); return child; },
            addEventListener(name, callback) { this.listeners[name] = callback; },
        };
    }
    const elements = new Map(ids.map(id => [id, element()]));
    elements.get('bkg-degrees-data').textContent = '<!-- DEGREES_DATA:START -->' + JSON.stringify(gang) + '<!-- DEGREES_DATA:END -->';
    const location = { hash: hash || '' };
    const window = { BkgDegrees: rules, addEventListener() {} };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'assets/degrees.js'), 'utf8'), {
        window, document: { getElementById: id => elements.get(id), createElement: element, createTextNode: text => ({ textContent: text }) },
        location, history: { replaceState(_a, _b, next) { location.hash = next; } }, decodeURIComponent, encodeURIComponent,
    });
    const text = item => item.textContent + item.children.map(text).join(' ');
    return {
        el: id => elements.get(id),
        location,
        chain: () => elements.get('dgChain').children.map(text),
        submit(from, to) {
            elements.get('dgFrom').value = from;
            elements.get('dgTo').value = to;
            elements.get('dgForm').listeners.submit({ preventDefault() {} });
        },
    };
}

test('the page lists the chain, counts the degrees and still works with no map', () => {
    const view = page();
    assert.equal(view.el('dgMap').hidden, true);
    view.submit('n0e', '#6');
    assert.equal(view.el('dgCount').textContent, '5 DEGREES');
    assert.equal(view.el('dgPair').textContent, 'N0E ⟷ N0F');
    assert.equal(view.el('dgResult').classList.flags['is-tight'], true);
    const chain = view.chain();
    assert.equal(chain.length, 11);
    assert.match(chain[0], /1 .*N0E/);
    assert.match(chain[1], /▲ jumped in by N0D · 2026-03-05/);
    assert.match(chain[2], /N0D.*not on the map/);
    assert.match(chain[6], /N0A.*WHERE THE LINES MEET/);
    assert.match(chain[7], /▼ jumped in N0C · 2026-03-03/);
    assert.equal(view.location.hash, '#N0E,N0F');
    assert.match(view.el('dgMiles').textContent, /1 member has no spot on the map/);
});

test('a bad callsign gets a plain message and a shared link opens its chain', () => {
    const view = page();
    view.submit('N0E', 'W1AW');
    assert.match(view.el('dgStatus').textContent, /"W1AW" is not on the roster/);
    assert.equal(view.el('dgStatus').classList.flags['is-error'], true);
    view.submit('', '');
    assert.match(view.el('dgStatus').textContent, /two callsigns/);

    const shared = page('#N0B,N0C');
    assert.equal(shared.el('dgCount').textContent, '2 DEGREES');
    assert.equal(shared.el('dgFrom').value, 'N0B');
});

test('the page loads its data and scripts in order, and every page links it in the nav', () => {
    const html = fs.readFileSync(path.join(root, 'degrees.html'), 'utf8');
    assert.match(html, /<script id="bkg-degrees-data" type="application\/json"><!-- DEGREES_DATA:START -->\[\]<!-- DEGREES_DATA:END --><\/script>/);
    assert.ok(html.indexOf('assets/degrees-core.js') < html.indexOf('assets/degrees.js'));
    assert.ok(html.indexOf('leaflet.js') < html.indexOf('assets/degrees.js'));
    for (const file of fs.readdirSync(root).filter(name => name.endsWith('.html'))) {
        assert.ok(fs.readFileSync(path.join(root, file), 'utf8').includes('<a href="degrees.html"'), file);
    }
});
