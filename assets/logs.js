(function () {
    'use strict';
    const rules = window.BkgLogs;
    // The member server's address lives in the page's <meta name="bkg-member-api">.
    // While it is empty the page shows "not open yet" and never calls anything.
    const apiMeta = document.querySelector('meta[name="bkg-member-api"]');
    const API = ((apiMeta && apiMeta.content) || '').trim().replace(/\/+$/, '');
    const SESSION_KEY = 'bkg-member-session-v1';
    const PAGE_SIZE = 25;
    const el = function (id) { return document.getElementById(id); };
    const errorBox = el('formError');
    let session = null;
    let pendingEmail = '';
    let busy = false;
    // One upload key per chosen file, kept until the server gives a final
    // answer, so a retry after a dropped connection can't store the log twice.
    let attempt = null;
    let nextCursor = null;

    function readStored() {
        try { return rules.session(JSON.parse(window.localStorage.getItem(SESSION_KEY) || 'null')); } catch (_) { return null; }
    }
    function store(value) {
        session = value;
        try {
            if (value) window.localStorage.setItem(SESSION_KEY, JSON.stringify(value));
            else window.localStorage.removeItem(SESSION_KEY);
        } catch (_) { /* Private browsing: stay signed in for this visit only. */ }
    }
    function error(text) {
        errorBox.textContent = text;
        errorBox.classList.toggle('show', Boolean(text));
        if (text) errorBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    function show(id, visible) { el(id).hidden = !visible; }
    function focus(id) { const node = el(id); if (node) node.focus({ preventScroll: false }); }
    function working(button, label) {
        if (!button.dataset.label) button.dataset.label = button.textContent;
        busy = Boolean(label);
        button.disabled = busy;
        button.textContent = label || button.dataset.label;
    }
    function node(tag, className, text) {
        const made = document.createElement(tag);
        if (className) made.className = className;
        if (text !== undefined) made.textContent = text;
        return made;
    }
    function uuid() {
        if (window.crypto.randomUUID) return window.crypto.randomUUID();
        const b = window.crypto.getRandomValues(new Uint8Array(16));
        b[6] = (b[6] & 0x0f) | 0x40;
        b[8] = (b[8] & 0x3f) | 0x80;
        const hex = Array.from(b, function (x) { return x.toString(16).padStart(2, '0'); }).join('');
        return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
    }

    /** One call to the member server. Never throws: a failed connection comes back as code "network". */
    async function call(method, path, options) {
        const headers = Object.assign({}, (options && options.headers) || {});
        if (options && options.auth && session) headers.authorization = 'Bearer ' + session.token;
        let body = options && options.body;
        if (options && options.json) {
            headers['content-type'] = 'application/json';
            body = JSON.stringify(options.json);
        }
        let response;
        try {
            response = await fetch(API + path, { method: method, headers: headers, body: body, cache: 'no-store', credentials: 'omit' });
        } catch (_) {
            return { ok: false, status: 0, code: 'network', data: null };
        }
        let data = null;
        try { data = await response.json(); } catch (_) { /* Not JSON: treated as a server fault below. */ }
        const code = response.ok ? '' : (data && data.error && data.error.code) || 'internal_error';
        if (response.status === 401 && options && options.auth) signedOut(rules.message('sign_in_required'));
        return { ok: response.ok, status: response.status, code: code, data: data };
    }

    // ---- signing in -----------------------------------------------------
    function showSignIn(step) {
        show('memberPanel', false);
        show('signInPanel', true);
        show('emailForm', step !== 'code');
        show('codeForm', step === 'code');
    }
    function signedOut(text) {
        store(null);
        attempt = null;
        showSignIn('email');
        error(text || '');
        focus('signInHeading');
    }
    el('emailForm').addEventListener('submit', async function (event) {
        event.preventDefault();
        if (busy) return;
        const address = rules.email(el('email').value);
        if (!address) { error('That email doesn\'t look right.'); el('email').focus(); return; }
        error('');
        working(el('sendCode'), 'SENDING…');
        const result = await call('POST', '/v1/login/code', { json: { email: address } });
        working(el('sendCode'), '');
        if (!result.ok) { error(rules.message(result.code)); return; }
        pendingEmail = address;
        // The server answers the same whether or not the address is on the roster.
        el('codeSentTo').textContent = 'If ' + address + ' is the email on ur membership, a code is on its way.';
        el('code').value = '';
        showSignIn('code');
        el('code').focus();
    });
    el('codeForm').addEventListener('submit', async function (event) {
        event.preventDefault();
        if (busy) return;
        const digits = rules.code(el('code').value);
        if (!digits) { error('The code is 6 digits.'); el('code').focus(); return; }
        error('');
        working(el('verifyCode'), 'CHECKING…');
        const result = await call('POST', '/v1/login/verify', { json: { email: pendingEmail, code: digits } });
        working(el('verifyCode'), '');
        const fresh = result.ok ? rules.session(result.data) : null;
        if (!fresh) {
            error(rules.message(result.ok ? 'internal_error' : result.code));
            el('code').select();
            return;
        }
        el('code').value = '';
        pendingEmail = '';
        store(fresh);
        showMember();
        focus('whoHeading');
    });
    el('changeEmail').addEventListener('click', function () {
        error('');
        showSignIn('email');
        el('email').focus();
    });
    el('signOut').addEventListener('click', async function () {
        if (busy) return;
        const leaving = session;
        signedOut('');
        // Best effort: the sign-in is already gone from this device.
        if (leaving) {
            try {
                await fetch(API + '/v1/logout', { method: 'POST', headers: { authorization: 'Bearer ' + leaving.token }, credentials: 'omit' });
            } catch (_) { /* It expires on its own. */ }
        }
    });

    // ---- signed in ------------------------------------------------------
    function showMember() {
        const member = session.member;
        el('whoHeading').textContent = '🤜 ' + member.callsign + (member.bkgNumber ? ' · BKG #' + member.bkgNumber : '');
        show('signInPanel', false);
        show('memberPanel', true);
        show('uploadResult', false);
        loadLogbook();
    }
    el('logFile').addEventListener('change', function () { attempt = null; error(''); });
    el('uploadForm').addEventListener('submit', async function (event) {
        event.preventDefault();
        if (busy) return;
        const file = el('logFile').files[0];
        const issue = rules.fileIssue(file);
        if (issue) { error(issue); return; }
        error('');
        working(el('uploadBtn'), 'SENDING…');
        let bytes;
        try { bytes = await file.arrayBuffer(); } catch (_) { bytes = null; }
        if (!bytes) { working(el('uploadBtn'), ''); error('Couldn\'t read that file. Pick it again.'); return; }
        if (!attempt || attempt.file !== file) attempt = { file: file, key: uuid() };
        const result = await call('POST', '/v1/logs', { auth: true, body: bytes,
            headers: { 'content-type': 'text/plain', 'idempotency-key': attempt.key } });
        working(el('uploadBtn'), '');
        // Keep the key only while the outcome is unknown (no answer, or a server fault).
        if (result.status !== 0 && result.status < 500) attempt = null;
        if (!result.ok) {
            if (result.status !== 401) error(rules.message(result.code));
            return;
        }
        let parsed = [];
        try { parsed = rules.records(new TextDecoder().decode(bytes)); } catch (_) { /* Numbers alone still work. */ }
        showResult(result.data, parsed);
        el('uploadForm').reset();
        loadLogbook();
    });
    function showResult(receipt, parsed) {
        const lines = rules.rejects(receipt, parsed);
        el('resultHeading').textContent = rules.headline(receipt);
        el('resultLead').textContent = lines.length === 0
            ? 'Every QSO in that log is on the books. 73!!'
            : lines.length + (lines.length === 1 ? ' QSO' : ' QSOs') + ' didn\'t count. Fix the log and send it again; the good ones won\'t double up.';
        const list = el('rejectList');
        list.replaceChildren();
        lines.forEach(function (line) {
            const row = node('li', 'log-row');
            row.append(node('span', 'log-main', line.label), node('span', 'log-why', line.reason));
            list.append(row);
        });
        el('uploadResult').classList.toggle('log-result-bad', receipt.accepted === 0);
        show('uploadResult', true);
        focus('resultHeading');
    }

    // ---- the member's own records --------------------------------------
    /** A button that asks once more before it acts: first tap arms it, second tap goes. */
    function confirmButton(label, act) {
        const button = node('button', 'log-del', label);
        button.type = 'button';
        let timer = null;
        button.addEventListener('click', async function () {
            if (busy) return;
            if (!button.classList.contains('armed')) {
                button.classList.add('armed');
                button.textContent = 'SURE?';
                timer = window.setTimeout(function () {
                    button.classList.remove('armed');
                    button.textContent = label;
                }, 4000);
                return;
            }
            window.clearTimeout(timer);
            button.disabled = true;
            button.textContent = '…';
            await act();
        });
        return button;
    }
    async function remove(path) {
        error('');
        const result = await call('DELETE', path, { auth: true });
        // Already gone counts as done.
        if (!result.ok && result.status !== 404) {
            if (result.status !== 401) error(rules.message(result.code));
        }
        if (session) await loadLogbook();
    }
    function recordRow(record) {
        const row = node('li', 'log-row');
        const main = node('span', 'log-main');
        main.append(node('strong', '', record.call), ' · ' + rules.stamp(record.at) + ' · ' + rules.bandLabel(record.band));
        row.append(main, node('span', 'log-why', record.myGrid + ' → ' + record.theirGrid),
            confirmButton('✕ DELETE', function () { return remove('/v1/logs/qsos/' + encodeURIComponent(record.id)); }));
        return row;
    }
    function uploadRow(upload) {
        const row = node('li', 'log-row');
        const turned = upload.records - upload.accepted;
        row.append(node('span', 'log-main', rules.stamp(upload.receivedAt)),
            node('span', 'log-why', upload.records + ' in the file · ' + upload.accepted + ' counted'
                + (turned ? ' · ' + turned + ' turned away' : '') + ' · ' + upload.stored + ' still on file'));
        if (upload.stored > 0) {
            row.append(confirmButton('✕ DELETE ITS QSOS', function () { return remove('/v1/logs/' + encodeURIComponent(upload.receipt)); }));
        }
        return row;
    }
    async function loadRecords(reset) {
        const query = '?limit=' + PAGE_SIZE + (!reset && nextCursor ? '&cursor=' + encodeURIComponent(nextCursor) : '');
        const result = await call('GET', '/v1/logs/qsos' + query, { auth: true });
        if (!result.ok || !result.data || !Array.isArray(result.data.qsos)) return false;
        const list = el('recordList');
        if (reset) list.replaceChildren();
        result.data.qsos.forEach(function (record) { list.append(recordRow(record)); });
        nextCursor = result.data.next || null;
        show('moreRecords', Boolean(nextCursor));
        show('recordEmpty', list.children.length === 0);
        return true;
    }
    async function loadLogbook() {
        // A server that can't list records yet just leaves this section out.
        const uploads = await call('GET', '/v1/logs', { auth: true });
        if (!session) return;
        if (!uploads.ok || !uploads.data || !Array.isArray(uploads.data.uploads)) { show('logbook', false); return; }
        const shown = await loadRecords(true);
        if (!session) return;
        const list = el('uploadList');
        list.replaceChildren();
        uploads.data.uploads.slice(0, 10).forEach(function (upload) { list.append(uploadRow(upload)); });
        show('logbook', shown);
    }
    el('moreRecords').addEventListener('click', async function () {
        if (busy) return;
        working(el('moreRecords'), 'LOADING…');
        await loadRecords(false);
        working(el('moreRecords'), '');
    });

    // ---- start ----------------------------------------------------------
    if (!API) {
        show('closedNote', true);
        return;
    }
    const stored = readStored();
    if (rules.expired(stored, new Date())) {
        store(null);
        showSignIn('email');
        return;
    }
    session = stored;
    showMember();
    // Confirm the stored sign-in still stands; a 401 here sends the member back to sign in.
    call('GET', '/v1/session', { auth: true }).then(function (result) {
        const current = result.ok ? rules.session(Object.assign({ token: stored.token }, result.data)) : null;
        if (current && session) { store(current); el('whoHeading').textContent = '🤜 ' + current.member.callsign + (current.member.bkgNumber ? ' · BKG #' + current.member.bkgNumber : ''); }
    });
}());
