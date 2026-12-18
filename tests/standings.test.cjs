const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const rules = require('../assets/standings-core.js');

const feed = () => ({
    generatedAt: '2026-12-17T18:00:00.000Z', asOf: '2026-12-17', qsos: 41,
    turf: {
        holders: ['N9HO'],
        sizes: { N9HO: 3, KI7QCF: 2, N1RWJ: 2, K5MME: 1 },
        grids: {
            EM63: { status: 'owned', owners: ['N9HO'], held: { N9HO: 4, K5MME: 1 }, worked: 5 },
            EM64: { status: 'owned', owners: ['N9HO'], held: { N9HO: 2, N1RWJ: 1 }, worked: 3 },
            EM73: { status: 'contested', owners: ['N9HO', 'K5MME'], held: { N9HO: 1, K5MME: 1 }, worked: 2 },
            DN40: { status: 'owned', owners: ['KI7QCF'], held: { KI7QCF: 3 }, worked: 3 },
            DN41: { status: 'contested', owners: ['N1RWJ', 'KI7QCF'], held: { KI7QCF: 1, N1RWJ: 1 }, worked: 2 },
            FN42: { status: 'owned', owners: ['N1RWJ'], held: { N1RWJ: 2 }, worked: 2 },
        },
        titleChanges: [{ at: '2026-12-10T02:14:00.000Z', from: ['KI7QCF'], to: ['N9HO'] }, { at: '2026-12-01T00:00:00.000Z', from: [], to: ['KI7QCF'] }],
    },
    awards: {
        N9HO: { throwdown: 'Throwdown 5', throwdownMembers: 7, portable: true, gridFighter: 10, grids: 12, roadwork: true, portableGrids: 4, orbitalJab: true },
        KI7QCF: { throwdown: 'Throwdown 15', throwdownMembers: 19, grids: 9, roadWarrior: 'Road Warrior 15', portableGrids: 16, cornerPocket: true },
        K5MME: { throwdown: 'Throwdown 1', throwdownMembers: 2, grids: 2 },
    },
});

test('a 4-character grid maps to its 2 by 1 degree square', () => {
    assert.deepEqual(rules.gridBounds('EM63'), [[33, -88], [34, -86]]);
    assert.deepEqual(rules.gridBounds('DN40'), [[40, -112], [41, -110]]);
    assert.deepEqual(rules.gridBounds('AA00'), [[-90, -180], [-89, -178]]);
    assert.deepEqual(rules.gridBounds('RR99'), [[89, 178], [90, 180]]);
    for (const bad of ['', 'EM6', 'EM63ab', 'SM63', 'em63', 'E163']) assert.equal(rules.gridBounds(bad), null);
});

test('only callsigns, grids, counts and known award names survive reading the feed', () => {
    const dirty = feed();
    dirty.turf.sizes['<img src=x>'] = 9;
    dirty.turf.grids['EM63ab'] = { owners: ['N9HO'], held: {}, worked: 1 };
    dirty.turf.grids.EM99 = { owners: ['<b>'], held: {}, worked: 1 };
    dirty.turf.grids.EM63.held['x"y'] = 3;
    dirty.turf.holders.push('not a call');
    dirty.awards['<script>'] = { throwdownMembers: 99 };
    dirty.awards.K5MME.throwdown = '<i>Throwdown 99</i>';
    dirty.turf.titleChanges.push({ at: 'never', from: [], to: ['N9HO'] });
    const clean = rules.read(dirty);
    assert.deepEqual(Object.keys(clean.turf.sizes).sort(), ['K5MME', 'KI7QCF', 'N1RWJ', 'N9HO']);
    assert.deepEqual(Object.keys(clean.turf.grids).sort(), ['DN40', 'DN41', 'EM63', 'EM64', 'EM73', 'FN42']);
    assert.deepEqual(clean.turf.grids.EM63.held, { N9HO: 4, K5MME: 1 });
    assert.deepEqual(clean.turf.holders, ['N9HO']);
    assert.deepEqual(Object.keys(clean.awards).sort(), ['K5MME', 'KI7QCF', 'N9HO']);
    assert.equal(clean.awards.K5MME.throwdown, null);
    assert.equal(clean.turf.titleChanges.length, 2);
    assert.doesNotMatch(JSON.stringify(clean), /[<>"]\w*[<>]|script/);
    for (const bad of [null, [], {}, { turf: {} }, { awards: {} }, 'x']) assert.equal(rules.read(bad), null);
    // An empty but well-formed feed is fine: nobody has uploaded yet.
    assert.deepEqual(rules.read({ generatedAt: 'x', qsos: 0, turf: { holders: [], sizes: {}, grids: {} }, awards: {} }).turf,
        { holders: [], sizes: {}, grids: {}, titleChanges: [] });
});

test('the leaderboard ranks by turf size, shares places on ties and marks the title holder', () => {
    const board = rules.turfBoard(rules.read(feed()));
    assert.deepEqual(board.map((r) => [r.place, r.call, r.size, r.holder]), [
        [1, 'N9HO', 3, true], [2, 'KI7QCF', 2, false], [2, 'N1RWJ', 2, false], [4, 'K5MME', 1, false],
    ]);
});

test('a grid and a member each report who holds what', () => {
    const s = rules.read(feed());
    assert.deepEqual(rules.gridView(s, 'EM63'), { grid: 'EM63', status: 'owned', owners: ['N9HO'],
        rows: [{ call: 'N9HO', held: 4 }, { call: 'K5MME', held: 1 }], worked: 5, title: true });
    assert.equal(rules.gridView(s, 'DN41').status, 'contested');
    assert.equal(rules.gridView(s, 'DN41').title, false);
    assert.equal(rules.gridView(s, 'ZZ00'), null);
    assert.deepEqual(rules.memberTurf(s, ' n9ho '), { kind: 'found', call: 'N9HO', size: 3, place: 1, holder: true,
        owned: ['EM63', 'EM64'], contested: ['EM73'] });
    assert.deepEqual(rules.memberTurf(s, 'W1AW'), { kind: 'none', call: 'W1AW' });
    assert.deepEqual(rules.memberTurf(s, '  '), { kind: 'empty' });
});

test('log-based awards come out as leaderboards, holder counts and one member\'s badges', () => {
    const s = rules.read(feed());
    const boards = rules.awardBoards(s);
    assert.deepEqual(boards.throwdown.map((r) => [r.call, r.count, r.tier]),
        [['KI7QCF', 19, 'Throwdown 15'], ['N9HO', 7, 'Throwdown 5'], ['K5MME', 2, 'Throwdown 1']]);
    assert.deepEqual(boards.gridFighter.map((r) => [r.call, r.count, r.tier]), [['N9HO', 12, 10], ['KI7QCF', 9, null], ['K5MME', 2, null]]);
    assert.deepEqual(boards.roadWarrior.map((r) => r.call), ['KI7QCF', 'N9HO']);
    assert.deepEqual(boards.holders, { 'Throwdown 1': 1, 'Throwdown 5': 1, 'Throwdown 15': 1, 'Whole Gang': 0,
        'Grid Fighter': 1, 'Roadwork': 1, 'Road Warrior': 1, 'Mad Max': 0, 'Corner Pocket': 1, 'Orbital Jab': 1 });
    assert.deepEqual(rules.memberAwards(s, 'n9ho'), { badges: ['THROWDOWN 5', 'PORTABLE', 'GRID FIGHTER 10', 'ROADWORK', 'ORBITAL JAB'],
        members: 7, grids: 12, portableGrids: 4 });
    assert.equal(rules.memberAwards(s, 'W1AW'), null);
});

test('colours are steady per callsign and the feed address is only built from a plain https origin', () => {
    assert.equal(rules.callColor('N9HO'), rules.callColor('N9HO'));
    assert.notEqual(rules.callColor('N9HO'), rules.callColor('KI7QCF'));
    assert.match(rules.callColor('N9HO'), /^hsl\(\d{1,3}, \d{2}%, \d{2}%\)$/);
    assert.equal(rules.feedUrl(' https://bkg-member-api.example.workers.dev/ '), 'https://bkg-member-api.example.workers.dev/v1/standings');
    for (const bad of ['', 'http://x.example', 'javascript:alert(1)', 'https://x.example/path', '//x.example']) assert.equal(rules.feedUrl(bad), '');
    assert.equal(rules.names([]), 'NOBODY');
    assert.equal(rules.names(['N9HO', 'KI7QCF']), 'N9HO + KI7QCF');
    assert.equal(rules.day('2026-12-10T02:14:00.000Z'), '2026-12-10 02:14z');
});

test('grids one sub-grid from a tie are flagged for the holder and the chaser', () => {
    const s = rules.read(feed());
    // N9HO leads K5MME 4 to 1 in EM63: nothing to worry about.
    assert.deepEqual(rules.gridRisk(s, 'EM63'), { grid: 'EM63', kind: 'safe', owners: ['N9HO'], chasers: [] });
    // N9HO leads N1RWJ 2 to 1 in EM64: one more sub-grid for N1RWJ ties it.
    assert.deepEqual(rules.gridRisk(s, 'EM64'), { grid: 'EM64', kind: 'close', owners: ['N9HO'], chasers: ['N1RWJ'] });
    assert.deepEqual(rules.gridRisk(s, 'EM73'), { grid: 'EM73', kind: 'tied', owners: ['K5MME', 'N9HO'], chasers: [] });
    // A grid held alone is safe however thinly it is held.
    assert.equal(rules.gridRisk(s, 'FN42').kind, 'safe');
    assert.equal(rules.gridRisk(s, 'ZZ00'), null);
    assert.deepEqual(rules.hotZones(s).map((r) => [r.grid, r.kind]), [['DN41', 'tied'], ['EM73', 'tied'], ['EM64', 'close']]);
    assert.deepEqual(rules.memberWatch(s, 'n9ho'), {
        defend: [{ grid: 'EM73', kind: 'tied', rivals: ['K5MME'] }, { grid: 'EM64', kind: 'close', rivals: ['N1RWJ'] }], reach: [] });
    assert.deepEqual(rules.memberWatch(s, 'N1RWJ'), {
        defend: [{ grid: 'DN41', kind: 'tied', rivals: ['KI7QCF'] }], reach: [{ grid: 'EM64', owners: ['N9HO'] }] });
    assert.deepEqual(rules.memberWatch(s, 'W1AW'), { defend: [], reach: [] });
});

test('the title is flagged only when a challenger is level or one grid back', () => {
    const s = rules.read(feed());
    assert.deepEqual(rules.titleRisk(s), { gap: 1, challengers: ['KI7QCF', 'N1RWJ'] });
    s.turf.sizes.KI7QCF = 3;
    assert.deepEqual(rules.titleRisk(s), { gap: 0, challengers: ['KI7QCF'] });
    s.turf.sizes = { N9HO: 5, KI7QCF: 3 };
    assert.equal(rules.titleRisk(s), null);
    s.turf.sizes = { N9HO: 5 };
    assert.equal(rules.titleRisk(s), null);
    s.turf.holders = [];
    assert.equal(rules.titleRisk(s), null);
});

test('title changes read as what happened', () => {
    const story = (from, to) => rules.titleStory({ from, to });
    assert.equal(story([], ['N9HO']), 'N9HO took the title.');
    assert.equal(story([], ['KI7QCF', 'N9HO']), 'KI7QCF + N9HO took the title.');
    assert.equal(story(['KI7QCF'], ['N9HO']), 'N9HO took the title from KI7QCF!!');
    assert.equal(story(['KI7QCF', 'N9HO'], ['KI7QCF']), 'KI7QCF pulled ahead of N9HO and holds the title alone.');
    assert.equal(story(['N9HO'], []), 'The title went back up for grabs.');
});

test('both pages stay unlisted, read a valid server address, and do not link to the Log Drop', () => {
    for (const page of ['awards.html', 'turf.html']) {
        const html = fs.readFileSync(path.join(__dirname, '..', page), 'utf8');
        assert.match(html, /<meta name="robots" content="noindex, nofollow">/, page);
        const address = /<meta name="bkg-member-api" content="([^"]*)">/.exec(html)[1];
        assert.ok(address === '' || rules.feedUrl(address) === address + '/v1/standings', page);
        assert.ok(html.indexOf('assets/standings-core.js') > 0, page);
        assert.doesNotMatch(html, /logs\.html/, page);
    }
    for (const page of fs.readdirSync(path.join(__dirname, '..')).filter((f) => f.endsWith('.html') && !['awards.html', 'turf.html', 'logs.html'].includes(f))) {
        const html = fs.readFileSync(path.join(__dirname, '..', page), 'utf8');
        assert.doesNotMatch(html, /(awards|turf|logs)\.html/, page + ' must not link to the unannounced pages');
    }
});
