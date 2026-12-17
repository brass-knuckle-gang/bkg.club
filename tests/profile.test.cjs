'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../assets/profile-core.js');

const SAMPLE_PROFILE = {
    id: 'member-1',
    bkgNumber: 256,
    callsign: 'N1RWJ',
    name: 'Robert Jackson',
    qth: 'RI',
    memberVersion: 3,
    publicationVersion: 5,
    map: { mode: 'automatic', grid: 'FN41PR', manualGrid: null },
    photo: { mode: 'automatic', hasPhoto: true },
};

test('uses the same localStorage session key and shape as Log Drop', () => {
    assert.equal(rules.SESSION_KEY, 'bkg-member-session-v1');
    const valid = rules.session({
        token: 'a'.repeat(32),
        expiresAt: '2026-12-31T00:00:00.000Z',
        member: { callsign: 'N1RWJ', bkgNumber: 256, name: 'Rob' },
    });
    assert.deepEqual(valid, {
        token: 'a'.repeat(32),
        expiresAt: '2026-12-31T00:00:00.000Z',
        member: { callsign: 'N1RWJ', bkgNumber: 256, name: 'Rob' },
    });
    assert.equal(rules.session({ token: 'short', expiresAt: '2026-12-31T00:00:00Z', member: { callsign: 'N1RWJ' } }), null);
    assert.equal(rules.expired(valid, new Date('2026-12-30T00:00:00Z')), false);
    assert.equal(rules.expired(valid, new Date('2027-01-01T00:00:00Z')), true);
});

test('normalizes emails, 6-digit codes, and Maidenhead grid squares', () => {
    assert.equal(rules.email('  CQ@N1RWJ.Radio '), 'cq@n1rwj.radio');
    assert.equal(rules.email('not-an-email'), null);
    assert.equal(rules.code(' 123-456 '), '123456');
    assert.equal(rules.code('12345'), null);
    assert.equal(rules.normalizeGrid('fn41pr'), 'FN41PR');
    assert.equal(rules.normalizeGrid('fn41pr12'), 'FN41PR');
    assert.equal(rules.normalizeGrid('fn41'), 'FN41');
    assert.equal(rules.normalizeGrid('ZZ99'), null);
});

test('buildPatch sends only changed allowlisted fields and detects no-op saves', () => {
    const noop = rules.buildPatch(SAMPLE_PROFILE, {
        name: 'Robert Jackson',
        qth: 'RI',
        mapMode: 'automatic',
        grid: '',
        photoMode: 'automatic',
    });
    assert.equal(noop.error, '');
    assert.equal(noop.changed, false);
    assert.deepEqual(noop.patch, { memberVersion: 3, publicationVersion: 5 });

    const edit = rules.buildPatch(SAMPLE_PROFILE, {
        name: 'Rob Jackson',
        qth: 'MA',
        mapMode: 'manual',
        grid: 'fn42ab',
        photoMode: 'hidden',
    });
    assert.equal(edit.error, '');
    assert.equal(edit.changed, true);
    assert.deepEqual(edit.patch, {
        memberVersion: 3,
        publicationVersion: 5,
        name: 'Rob Jackson',
        qth: 'MA',
        mapMode: 'manual',
        grid: 'FN42AB',
        photoMode: 'hidden',
    });
});

test('buildPatch preserves officer-managed manual photo unless changed and rejects invalid input', () => {
    const manualPhotoProfile = {
        ...SAMPLE_PROFILE,
        photo: { mode: 'manual', hasPhoto: true },
    };
    const preserved = rules.buildPatch(manualPhotoProfile, {
        name: 'Rob Jackson',
        qth: 'RI',
        mapMode: 'automatic',
        grid: '',
        photoMode: 'keep-manual',
    });
    assert.equal(preserved.error, '');
    assert.equal(preserved.changed, true);
    assert.equal('photoMode' in preserved.patch, false);

    assert.match(rules.buildPatch(SAMPLE_PROFILE, {
        name: '   ',
        qth: 'RI',
        mapMode: 'automatic',
        grid: '',
        photoMode: 'automatic',
    }).error, /display name/i);

    assert.match(rules.buildPatch(SAMPLE_PROFILE, {
        name: 'Rob',
        qth: 'RI',
        mapMode: 'manual',
        grid: 'bogus',
        photoMode: 'automatic',
    }).error, /grid/i);
});
