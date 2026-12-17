(function () {
    'use strict';
    const rules = window.BkgProfile;
    // The member server's address lives in <meta name="bkg-member-api">.
    // While it is empty the page shows "not open yet" and never calls anything.
    const apiMeta = document.querySelector('meta[name="bkg-member-api"]');
    const API = ((apiMeta && apiMeta.content) || '').trim().replace(/\/+$/, '');
    const SESSION_KEY = rules.SESSION_KEY;
    const el = function (id) { return document.getElementById(id); };
    const errorBox = el('formError');
    let session = null;
    let profile = null;
    let pendingEmail = '';
    let busy = false;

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

    function show(id, visible) {
        const node = el(id);
        if (node) node.hidden = !visible;
    }

    function error(text) {
        errorBox.textContent = text;
        errorBox.classList.toggle('show', Boolean(text));
        if (text) errorBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function showSaved(text) {
        const box = el('saveResult');
        if (!text) {
            box.hidden = true;
            return;
        }
        el('saveResultText').textContent = text;
        box.hidden = false;
    }

    function focus(id) {
        const node = el(id);
        if (node) node.focus({ preventScroll: false });
    }

    function working(button, label) {
        if (!button.dataset.label) button.dataset.label = button.textContent;
        busy = Boolean(label);
        button.disabled = busy;
        button.textContent = label || button.dataset.label;
    }

    async function call(method, path, options) {
        const headers = {};
        if (options && options.auth && session) headers.Authorization = 'Bearer ' + session.token;
        let body;
        if (options && options.json !== undefined) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(options.json);
        }
        let response;
        try {
            response = await fetch(API + path, {
                method: method,
                headers: headers,
                body: body,
                cache: 'no-store',
                credentials: 'omit'
            });
        } catch (_) {
            return { ok: false, status: 0, code: 'network', serverMessage: '', data: null };
        }
        let data = null;
        try { data = await response.json(); } catch (_) { /* Treated as server fault below. */ }
        const code = response.ok ? '' : (data && data.error && data.error.code) || 'internal_error';
        const serverMessage = response.ok ? '' : (data && data.error && data.error.message) || '';
        if (response.status === 401 && options && options.auth) {
            signedOut(rules.message('sign_in_required'));
        }
        return { ok: response.ok, status: response.status, code: code, serverMessage: serverMessage, data: data };
    }

    function showSignIn(step) {
        show('profilePanel', false);
        show('signInPanel', true);
        show('emailForm', step !== 'code');
        show('codeForm', step === 'code');
    }

    function signedOut(text) {
        store(null);
        profile = null;
        showSaved('');
        showSignIn('email');
        error(text || '');
    }

    function syncGridVisibility() {
        const mode = el('mapMode').value;
        show('manualGridRow', mode === 'manual');
        el('manualGrid').required = mode === 'manual';
    }

    function renderProfile(next) {
        profile = next;
        const badge = 'BKG #' + next.bkgNumber + ' · ' + next.callsign;
        el('whoHeading').textContent = badge;
        el('metaBkg').textContent = 'BKG #' + next.bkgNumber;
        el('metaCallsign').textContent = next.callsign;
        el('metaJoinDate').textContent = next.qsoDate || '—';
        el('metaSponsor').textContent = next.sponsor
            ? 'BKG #' + next.sponsor.bkgNumber + ' (' + next.sponsor.callsign + ')'
            : '—';

        show('metaFormerRow', next.formerCallsigns.length > 0);
        el('metaFormer').textContent = next.formerCallsigns.join(', ');

        show('metaOgRow', next.ogDesignations.length > 0);
        el('metaOg').textContent = next.ogDesignations.join(', ');

        show('metaGroupsRow', next.groups.length > 0);
        el('metaGroups').textContent = next.groups.join(', ');

        el('profileName').value = next.name || '';
        el('profileQth').value = next.qth || '';
        el('mapMode').value = next.map.mode;
        el('manualGrid').value = next.map.manualGrid || next.map.grid || '';
        syncGridVisibility();

        const mapStatus = next.map.mode === 'hidden'
            ? 'Currently hidden from the map and nearby list.'
            : next.map.grid
                ? 'Currently publishing grid ' + next.map.grid + ' (grid center only).'
                : 'No grid published yet (waiting for QRZ match or manual grid).';
        el('mapStatusHint').textContent = mapStatus;

        const manualOption = el('photoModeKeepManual');
        if (next.photo.mode === 'manual') {
            manualOption.hidden = false;
            manualOption.disabled = false;
            el('photoMode').value = 'keep-manual';
        } else {
            manualOption.hidden = true;
            manualOption.disabled = true;
            el('photoMode').value = next.photo.mode;
        }
        el('photoStatusHint').textContent = next.photo.mode === 'hidden'
            ? 'Roster photo is currently hidden.'
            : next.photo.hasPhoto
                ? 'A roster photo is currently published.'
                : 'No roster photo is currently published.';

        show('signInPanel', false);
        show('profilePanel', true);
    }

    async function loadProfile() {
        el('profileLoading').hidden = false;
        el('profileForm').hidden = true;
        show('signInPanel', false);
        show('profilePanel', true);
        const res = await call('GET', '/v1/profile', { auth: true });
        el('profileLoading').hidden = true;
        if (!res.ok) {
            if (res.status !== 401) {
                error(rules.message(res.code, res.serverMessage));
                el('profileForm').hidden = false;
            }
            return;
        }
        renderProfile(res.data.profile);
        el('profileForm').hidden = false;
    }

    el('emailForm').addEventListener('submit', async function (event) {
        event.preventDefault();
        if (busy) return;
        const addr = rules.email(el('email').value);
        if (!addr) {
            error('Enter the email address on ur BKG membership.');
            focus('email');
            return;
        }
        error('');
        const button = el('sendCode');
        working(button, 'SENDING…');
        const res = await call('POST', '/v1/login/code', { json: { email: addr } });
        working(button, '');
        if (!res.ok) {
            error(rules.message(res.code, res.serverMessage));
            return;
        }
        pendingEmail = addr;
        el('codeTarget').textContent = addr;
        el('code').value = '';
        showSignIn('code');
        focus('code');
    });

    el('changeEmail').addEventListener('click', function () {
        if (busy) return;
        error('');
        showSignIn('email');
        focus('email');
    });

    el('codeForm').addEventListener('submit', async function (event) {
        event.preventDefault();
        if (busy) return;
        const digits = rules.code(el('code').value);
        if (!digits) {
            error('Enter the 6-digit code from ur email.');
            focus('code');
            return;
        }
        error('');
        const button = el('verifyCode');
        working(button, 'CHECKING…');
        const res = await call('POST', '/v1/login/verify', { json: { email: pendingEmail, code: digits } });
        working(button, '');
        if (!res.ok) {
            error(rules.message(res.code, res.serverMessage));
            focus('code');
            return;
        }
        const saved = rules.session(res.data);
        if (!saved) {
            error(rules.message('internal_error'));
            return;
        }
        store(saved);
        await loadProfile();
        focus('whoHeading');
    });

    el('mapMode').addEventListener('change', syncGridVisibility);

    el('reloadProfile').addEventListener('click', async function () {
        if (busy) return;
        error('');
        showSaved('');
        await loadProfile();
    });

    el('profileForm').addEventListener('submit', async function (event) {
        event.preventDefault();
        if (busy || !profile) return;
        error('');
        showSaved('');

        const built = rules.buildPatch(profile, {
            name: el('profileName').value,
            qth: el('profileQth').value,
            mapMode: el('mapMode').value,
            grid: el('manualGrid').value,
            photoMode: el('photoMode').value
        });
        if (built.error) {
            error(built.error);
            return;
        }
        if (!built.changed) {
            showSaved('No changes to save — everything already matches ur live profile.');
            return;
        }

        const button = el('saveProfile');
        working(button, 'SAVING…');
        const res = await call('PATCH', '/v1/profile', { auth: true, json: built.patch });
        working(button, '');
        if (!res.ok) {
            if (res.status !== 401) {
                error(rules.message(res.code, res.serverMessage));
            }
            return;
        }

        const updated = res.data.profile;
        renderProfile(updated);
        if (session && session.member.name !== updated.name) {
            store({
                token: session.token,
                expiresAt: session.expiresAt,
                member: {
                    callsign: updated.callsign,
                    bkgNumber: updated.bkgNumber,
                    name: updated.name
                }
            });
        }
        showSaved('Saved!! Changes appear on the public roster and map within about 5 minutes.');
    });

    el('signOut').addEventListener('click', async function () {
        if (busy) return;
        if (session) await call('POST', '/v1/logout', { auth: true });
        signedOut('');
        focus('signInHeading');
    });

    // ---- startup --------------------------------------------------------
    if (!API) {
        show('closedNote', true);
        return;
    }

    const stored = readStored();
    if (stored && !rules.expired(stored, new Date())) {
        session = stored;
        void loadProfile();
    } else {
        store(null);
        showSignIn('email');
    }
}());
