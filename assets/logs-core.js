/* Shared rules for the log upload page; also exercised by Node's offline test runner. */
(function (root) {
    'use strict';
    var MAX_BYTES = 2 * 1024 * 1024;
    var MAX_RECORDS = 2000;
    var MESSAGES = {
        invalid_request: 'That didn\'t look right. Check it and try again.',
        invalid_code: 'Wrong or expired code. Check the newest email, or get a fresh code.',
        sign_in_required: 'Ur sign-in ran out. Sign in again.',
        rate_limited: 'Whoa, slow down!! Too many tries. Give it a few minutes.',
        member_login_unavailable: 'Member sign-in isn\'t switched on yet. Check back soon.',
        logs_unavailable: 'Log uploads aren\'t switched on yet. Check back soon.',
        origin_not_allowed: 'This page isn\'t allowed to talk to the member server yet.',
        unsupported_media_type: 'That file isn\'t an ADIF log.',
        payload_too_large: 'That log is over 2 MB. Split it up and send it in pieces.',
        too_many_records: 'That log has more than 2,000 QSOs. Split it up and send it in pieces.',
        invalid_adif: 'No QSOs found in that file. Export it as ADIF (.adi) and try again.',
        idempotency_conflict: 'That upload got tangled with an earlier one. Pick the file again.',
        not_found: 'That one is already gone.',
        network: 'Couldn\'t reach the member server. Check ur connection and try again.'
    };
    function message(code) {
        return MESSAGES[code] || 'Something broke on our end. Try again in a bit.';
    }
    function email(value) {
        var text = String(value || '').trim().toLowerCase();
        return /^[^\s@]{1,64}@[^\s@]{1,255}$/.test(text) && text.length <= 254 ? text : null;
    }
    // People paste codes with spaces or dashes ("123 456"); the server wants six digits.
    function code(value) {
        var digits = String(value || '').replace(/[\s-]/g, '');
        return /^[0-9]{6}$/.test(digits) ? digits : null;
    }
    function fileIssue(file) {
        if (!file) return 'Pick an ADIF file first.';
        if (!/\.(adi|adif|txt)$/i.test(file.name || '')) return 'That doesn\'t look like an ADIF file. It should end in .adi or .adif.';
        if (file.size === 0) return 'That file is empty.';
        if (file.size > MAX_BYTES) return message('payload_too_large');
        return '';
    }
    // A stored sign-in is only trusted when it has the shape this page wrote.
    function session(value) {
        var member = value && value.member;
        if (!value || typeof value.token !== 'string' || !/^[A-Za-z0-9._~%+\/=-]{20,512}$/.test(value.token)) return null;
        if (!member || typeof member.callsign !== 'string' || !member.callsign) return null;
        var expires = Date.parse(value.expiresAt);
        if (!isFinite(expires)) return null;
        return { token: value.token, expiresAt: new Date(expires).toISOString(), member: {
            callsign: member.callsign, bkgNumber: typeof member.bkgNumber === 'number' ? member.bkgNumber : null,
            name: typeof member.name === 'string' ? member.name : ''
        } };
    }
    function expired(stored, now) {
        return !stored || Date.parse(stored.expiresAt) <= now.getTime();
    }
    /**
     * The QSOs in an ADIF file, in file order, so a rejected record number can
     * be shown as "W1ABC, Nov 25 14:00". Only CALL, QSO_DATE and TIME_ON are
     * read. Field lengths count bytes in most loggers and characters in some;
     * these three fields are plain ASCII, so either way reads them right.
     */
    function records(text) {
        var body = String(text || '');
        var head = /<eoh>/i.exec(body);
        if (head) body = body.slice(head.index + head[0].length);
        var out = [];
        body.split(/<eor>/i).forEach(function (chunk) {
            var fields = {};
            var tag = /<([A-Za-z0-9_]+):([0-9]+)(?::[A-Za-z])?>/g;
            var found;
            var any = false;
            while ((found = tag.exec(chunk))) {
                any = true;
                var name = found[1].toUpperCase();
                if (name === 'CALL' || name === 'QSO_DATE' || name === 'TIME_ON') {
                    fields[name] = chunk.substr(tag.lastIndex, Number(found[2])).trim();
                }
            }
            if (any) out.push({ call: (fields.CALL || '').toUpperCase(), date: fields.QSO_DATE || '', time: fields.TIME_ON || '' });
        });
        return out;
    }
    function when(record) {
        var d = /^(\d{4})(\d{2})(\d{2})$/.exec(record.date);
        var t = /^(\d{2})(\d{2})/.exec(record.time);
        if (!d) return '';
        return d[1] + '-' + d[2] + '-' + d[3] + (t ? ' ' + t[1] + ':' + t[2] + 'z' : '');
    }
    /** Lines for the result panel: one per rejected QSO, naming it when the file's records line up. */
    function rejects(receipt, parsed) {
        var aligned = parsed && parsed.length === receipt.records;
        return (receipt.rejected || []).map(function (item) {
            var record = aligned ? parsed[item.index - 1] : null;
            var label = 'QSO #' + item.index;
            if (record && record.call) label += ' (' + record.call + (when(record) ? ', ' + when(record) : '') + ')';
            return { label: label, reason: String(item.reason) };
        });
    }
    function headline(receipt) {
        var all = receipt.records;
        var good = receipt.accepted;
        if (good === all) return 'ALL ' + all + ' QSO' + (all === 1 ? '' : 'S') + ' COUNTED!!';
        if (good === 0) return 'NONE OF THE ' + all + ' QSO' + (all === 1 ? '' : 'S') + ' COUNTED';
        return good + ' OF ' + all + ' QSOS COUNTED';
    }
    function bandLabel(band) {
        return band === 'sat-linear-vu' ? 'SAT' : band === '2m' ? '2M' : String(band).toUpperCase();
    }
    function stamp(iso) {
        var match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(iso));
        return match ? match[1] + ' ' + match[2] + 'z' : String(iso);
    }
    var api = { MAX_BYTES: MAX_BYTES, MAX_RECORDS: MAX_RECORDS, message: message, email: email, code: code,
        fileIssue: fileIssue, session: session, expired: expired, records: records, rejects: rejects,
        headline: headline, bandLabel: bandLabel, stamp: stamp };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.BkgLogs = api;
}(typeof globalThis === 'object' ? globalThis : this));
