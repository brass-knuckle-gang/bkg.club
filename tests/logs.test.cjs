const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const rules = require('../assets/logs-core.js');

const adif = (...records) => `Exported by a logger\n<ADIF_VER:5>3.1.7<EOH>\n${records.join('')}`;
const qso = (fields) => Object.entries(fields).map(([k, v]) => `<${k}:${v.length}>${v}`).join('') + '<EOR>\n';

test('sign-in input accepts what people actually type and rejects the rest', () => {
    assert.equal(rules.email('  N9HO@Example.com '), 'n9ho@example.com');
    for (const bad of ['', 'n9ho', 'a@', '@b', 'a b@c.com', 'a@b@c']) assert.equal(rules.email(bad), null);
    for (const good of ['123456', ' 123456 ', '123 456', '123-456']) assert.equal(rules.code(good), '123456');
    for (const bad of ['', '12345', '1234567', '12345a', 'abcdef']) assert.equal(rules.code(bad), null);
});

test('files are checked before they are sent', () => {
    assert.equal(rules.fileIssue({ name: 'pota.adi', size: 900 }), '');
    assert.equal(rules.fileIssue({ name: 'LOG.ADIF', size: rules.MAX_BYTES }), '');
    assert.match(rules.fileIssue(null), /Pick an ADIF/);
    assert.match(rules.fileIssue({ name: 'log.csv', size: 10 }), /\.adi/);
    assert.match(rules.fileIssue({ name: 'log.adi', size: 0 }), /empty/);
    assert.match(rules.fileIssue({ name: 'log.adi', size: rules.MAX_BYTES + 1 }), /2 MB/);
});

test('a stored sign-in is used only when it is whole and unexpired', () => {
    const good = { token: 'x'.repeat(40), expiresAt: '2027-01-16T00:00:00.000Z',
        member: { callsign: 'N9HO', bkgNumber: 2, name: 'Justin', id: 'private-id' } };
    assert.deepEqual(rules.session(good), { token: good.token, expiresAt: good.expiresAt,
        member: { callsign: 'N9HO', bkgNumber: 2, name: 'Justin' } });
    for (const bad of [null, {}, { ...good, token: 'short' }, { ...good, token: 'has spaces in the token value' },
        { ...good, member: null }, { ...good, member: { callsign: '' } }, { ...good, expiresAt: 'soon' }]) {
        assert.equal(rules.session(bad), null);
    }
    assert.equal(rules.expired(rules.session(good), new Date('2027-01-15T23:59:59Z')), false);
    assert.equal(rules.expired(rules.session(good), new Date('2027-01-16T00:00:00Z')), true);
    assert.equal(rules.expired(null, new Date()), true);
});

test('rejected QSOs are named from the file when its records line up with the receipt', () => {
    const text = adif(
        qso({ CALL: 'w1abc', QSO_DATE: '20261125', TIME_ON: '140000', MODE: 'CW' }),
        qso({ CALL: 'K2XYZ/P', QSO_DATE: '20261125', TIME_ON: '1505', MODE: 'SSB' }),
        qso({ MODE: 'CW' }),
    );
    const parsed = rules.records(text);
    assert.deepEqual(parsed, [
        { call: 'W1ABC', date: '20261125', time: '140000' },
        { call: 'K2XYZ/P', date: '20261125', time: '1505' },
        { call: '', date: '', time: '' },
    ]);
    const receipt = { records: 3, accepted: 1, rejected: [{ index: 2, reason: 'not CW' }, { index: 3, reason: 'missing or invalid CALL' }] };
    assert.deepEqual(rules.rejects(receipt, parsed), [
        { label: 'QSO #2 (K2XYZ/P, 2026-11-25 15:05z)', reason: 'not CW' },
        { label: 'QSO #3', reason: 'missing or invalid CALL' },
    ]);
    // A count that disagrees with the server means the numbering can't be trusted: show numbers only.
    assert.deepEqual(rules.rejects({ ...receipt, records: 4 }, parsed)[0], { label: 'QSO #2', reason: 'not CW' });
    assert.deepEqual(rules.rejects({ records: 1, accepted: 1, rejected: [] }, parsed), []);
    // No header, lower-case tags, typed fields and stray text between records.
    assert.deepEqual(rules.records('<call:5:S>N0NEW<qso_date:8:D>20261201<time_on:4>0001<eor> junk <CALL:4>AA1A<EOR>').map((r) => r.call), ['N0NEW', 'AA1A']);
    assert.deepEqual(rules.records('not a log'), []);
});

test('results and errors read plainly', () => {
    assert.equal(rules.headline({ records: 12, accepted: 12 }), 'ALL 12 QSOS COUNTED!!');
    assert.equal(rules.headline({ records: 1, accepted: 1 }), 'ALL 1 QSO COUNTED!!');
    assert.equal(rules.headline({ records: 12, accepted: 9 }), '9 OF 12 QSOS COUNTED');
    assert.equal(rules.headline({ records: 3, accepted: 0 }), 'NONE OF THE 3 QSOS COUNTED');
    assert.equal(rules.bandLabel('2m'), '2M');
    assert.equal(rules.bandLabel('sat-linear-vu'), 'SAT');
    assert.equal(rules.stamp('2026-11-25T14:00:00.000Z'), '2026-11-25 14:00z');
    assert.match(rules.message('invalid_code'), /code/i);
    assert.match(rules.message('never-heard-of-it'), /Try again/);
});

test('the page stays unlisted, points at the member server, wires its scripts, and keeps codes out of browser history', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'logs.html'), 'utf8');
    // Beta: reachable by address only. Search engines are told to skip it.
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
    assert.match(html, /<meta name="bkg-member-api" content="(https:\/\/[a-z0-9.-]+)?">/);
    const profile = fs.readFileSync(path.join(__dirname, '..', 'profile.html'), 'utf8');
    const address = (page) => /<meta name="bkg-member-api" content="([^"]*)">/.exec(page)[1];
    assert.equal(address(html), address(profile), 'Log Drop and the profile page share one sign-in, so one server');
    assert.match(html, /autocomplete="one-time-code"/);
    assert.match(html, /inputmode="numeric"/);
    assert.ok(html.indexOf('assets/logs-core.js') < html.indexOf('assets/logs.js'));
    assert.doesNotMatch(html, /<form[^>]*method="get"/i);
    // The help is plain page text: readable before sign-in and while the page is switched off.
    const help = html.slice(html.indexOf('<details class="log-help">'), html.indexOf('</details>'));
    for (const word of ['6 characters', 'STX_STRING', 'SRX_STRING', 'Full ADIF Export', 'Export ADI']) assert.ok(help.includes(word), word);
    assert.doesNotMatch(help, /<a\b|<script/i);
    const script = fs.readFileSync(path.join(__dirname, '..', 'assets', 'logs.js'), 'utf8');
    assert.doesNotMatch(script, /innerHTML/);
    assert.doesNotMatch(script, /console\.log/);
});
