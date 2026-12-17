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
    let pendingNewEmail = '';
    let busy = false;
    let currentPhotoUrl = '';
    let pendingPhotoUrl = '';
    let photoLoadSeq = 0;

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

    function showResult(boxId, textId, text) {
        const box = el(boxId);
        if (!box) return;
        if (!text) {
            box.hidden = true;
            return;
        }
        el(textId).textContent = text;
        box.hidden = false;
    }

    function showSaved(text) {
        showResult('saveResult', 'saveResultText', text);
    }

    function showPhotoResult(text) {
        showResult('photoUploadResult', 'photoUploadResultText', text);
    }

    function showEmailResult(text) {
        showResult('emailChangeResult', 'emailChangeResultText', text);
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

    function clearPhotoPreviews() {
        photoLoadSeq += 1;
        if (currentPhotoUrl) {
            URL.revokeObjectURL(currentPhotoUrl);
            currentPhotoUrl = '';
        }
        if (pendingPhotoUrl) {
            URL.revokeObjectURL(pendingPhotoUrl);
            pendingPhotoUrl = '';
        }
        const currentImg = el('currentPhotoImg');
        const pendingImg = el('pendingPhotoImg');
        if (currentImg) currentImg.removeAttribute('src');
        if (pendingImg) pendingImg.removeAttribute('src');
        show('currentPhotoWrap', false);
        show('pendingPhotoWrap', false);
        show('photoPreviews', false);
    }

    async function fetchPhotoBlobUrl(path) {
        if (!session) return '';
        try {
            const response = await fetch(API + path, {
                method: 'GET',
                headers: { Authorization: 'Bearer ' + session.token },
                cache: 'no-store',
                credentials: 'omit'
            });
            if (!response.ok) return '';
            const blob = await response.blob();
            return URL.createObjectURL(blob);
        } catch (_) {
            return '';
        }
    }

    async function loadPhotoPreviews(next) {
        clearPhotoPreviews();
        const wantCurrent = Boolean(next.photo && next.photo.hasPhoto && next.photo.mode !== 'hidden');
        const wantPending = Boolean(next.photo && next.photo.hasPendingPhoto);
        if (!wantCurrent && !wantPending) return;

        const seq = photoLoadSeq;
        const [curUrl, pendUrl] = await Promise.all([
            wantCurrent ? fetchPhotoBlobUrl('/v1/profile/photo') : Promise.resolve(''),
            wantPending ? fetchPhotoBlobUrl('/v1/profile/photo?pending=1') : Promise.resolve('')
        ]);

        if (seq !== photoLoadSeq) {
            if (curUrl) URL.revokeObjectURL(curUrl);
            if (pendUrl) URL.revokeObjectURL(pendUrl);
            return;
        }

        if (curUrl) {
            currentPhotoUrl = curUrl;
            el('currentPhotoImg').src = curUrl;
            show('currentPhotoWrap', true);
        }
        if (pendUrl) {
            pendingPhotoUrl = pendUrl;
            el('pendingPhotoImg').src = pendUrl;
            show('pendingPhotoWrap', true);
        }
        show('photoPreviews', Boolean(curUrl || pendUrl));
    }

    async function call(method, path, options) {
        const headers = {};
        if (options && options.auth && session) headers.Authorization = 'Bearer ' + session.token;
        let body;
        if (options && options.formData !== undefined) {
            body = options.formData;
        } else if (options && options.json !== undefined) {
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
        if (response.status === 401 && options && options.auth && !(options && options.keepSessionOn401)) {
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

    function resetEmailChangeUi() {
        pendingNewEmail = '';
        el('newEmail').value = '';
        el('emailChangeCode').value = '';
        show('emailChangeStartForm', true);
        show('emailChangeVerifyForm', false);
    }

    function signedOut(text) {
        store(null);
        profile = null;
        clearPhotoPreviews();
        showSaved('');
        showPhotoResult('');
        showEmailResult('');
        resetEmailChangeUi();
        showSignIn('email');
        error(text || '');
    }

    function syncGridVisibility() {
        const mode = el('mapMode').value;
        show('manualGridRow', mode === 'manual');
        el('manualGrid').required = mode === 'manual';
    }

    function updateNamePolicyHint() {
        const hint = el('namePolicyHint');
        if (!profile || !hint) return;
        const normalized = rules.normalizeName(el('profileName').value);
        if (!normalized || normalized === profile.name) {
            hint.textContent = 'How ur name appears on the public roster card.';
        } else if (rules.isVerifiedQrzName(profile, normalized)) {
            hint.textContent = 'Matches ur verified QRZ name — applies immediately when u save.';
        } else {
            hint.textContent = 'Custom display names go to officer review before appearing on the public roster.';
        }

        const buttons = el('qrzNameButtons').querySelectorAll('button');
        for (let i = 0; i < buttons.length; i += 1) {
            buttons[i].classList.toggle('is-selected', buttons[i].dataset.qrzName === normalized);
        }
    }

    function renderQrzNamePicks(next) {
        const wrap = el('qrzNamePicks');
        const container = el('qrzNameButtons');
        container.textContent = '';
        const options = Array.isArray(next.qrzNameOptions) ? next.qrzNameOptions : [];
        if (options.length === 0) {
            wrap.hidden = true;
            return;
        }
        for (let i = 0; i < options.length; i += 1) {
            const option = options[i];
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'profile-qrz-chip';
            btn.dataset.qrzName = option;
            btn.textContent = option;
            btn.addEventListener('click', function () {
                el('profileName').value = option;
                updateNamePolicyHint();
            });
            container.appendChild(btn);
        }
        wrap.hidden = false;
    }

    function renderStatusBanner(id, field, pending, recentDecision) {
        const node = el(id);
        if (!node) return;
        node.className = 'profile-status-banner';
        if (pending) {
            node.classList.add('is-pending');
            node.textContent = field === 'name'
                ? '⏳ Pending officer review: "' + pending.value + '". Your current name stays live until approved.'
                : '⏳ Your uploaded photo is pending officer review. Your current photo stays live until approved.';
            node.hidden = false;
            return;
        }
        if (recentDecision && recentDecision.status === 'rejected') {
            node.classList.add('is-rejected');
            const suffix = recentDecision.note ? ': ' + recentDecision.note : '.';
            node.textContent = field === 'name'
                ? '❌ Name request ("' + recentDecision.value + '") wasn\'t approved' + suffix
                : '❌ Photo upload wasn\'t approved' + suffix;
            node.hidden = false;
            return;
        }
        if (recentDecision && recentDecision.status === 'approved') {
            node.classList.add('is-approved');
            node.textContent = field === 'name'
                ? '✅ Recent name request ("' + recentDecision.value + '") was approved.'
                : '✅ Recent custom photo upload was approved.';
            node.hidden = false;
            return;
        }
        node.hidden = true;
        node.textContent = '';
    }

    function renderProfile(next) {
        profile = next;
        const badge = 'BKG #' + next.bkgNumber + ' · ' + next.callsign;
        el('whoHeading').textContent = badge;
        el('metaBkg').textContent = 'BKG #' + next.bkgNumber;
        el('metaCallsign').textContent = next.callsign;
        el('metaEmail').textContent = next.email || '—';
        el('currentEmailDisplay').textContent = next.email || '—';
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
        renderQrzNamePicks(next);
        updateNamePolicyHint();

        const pending = next.pendingRequests || {};
        const decisions = next.recentDecisions || {};
        renderStatusBanner('nameStatusBanner', 'name', pending.name, decisions.name);
        renderStatusBanner('photoStatusBanner', 'photo', pending.photo, decisions.photo);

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

        show('photoUploadWrap', Boolean(next.photo && next.photo.uploadEnabled));
        void loadPhotoPreviews(next);

        show('signInPanel', false);
        show('profilePanel', true);
    }

    async function loadProfile() {
        el('profileLoading').hidden = false;
        el('profileContent').hidden = true;
        show('signInPanel', false);
        show('profilePanel', true);
        const res = await call('GET', '/v1/profile', { auth: true });
        el('profileLoading').hidden = true;
        if (!res.ok) {
            if (res.status !== 401) {
                error(rules.message(res.code, res.serverMessage));
                el('profileContent').hidden = false;
            }
            return;
        }
        renderProfile(res.data.profile);
        el('profileContent').hidden = false;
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

    el('profileName').addEventListener('input', updateNamePolicyHint);
    el('mapMode').addEventListener('change', syncGridVisibility);

    el('reloadProfile').addEventListener('click', async function () {
        if (busy) return;
        error('');
        showSaved('');
        showPhotoResult('');
        showEmailResult('');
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
        showSaved(rules.saveSummary(res.data.queued, built.immediateChanged));
    });

    el('uploadPhotoBtn').addEventListener('click', async function () {
        if (busy || !profile) return;
        error('');
        showPhotoResult('');
        const input = el('photoFile');
        const file = input && input.files && input.files[0];
        const validationError = rules.validatePhotoFile(file);
        if (validationError) {
            error(validationError);
            focus('photoFile');
            return;
        }
        const formData = new FormData();
        formData.append('image', file);
        const button = el('uploadPhotoBtn');
        working(button, 'UPLOADING…');
        const res = await call('POST', '/v1/profile/photo', { auth: true, formData: formData });
        working(button, '');
        if (!res.ok) {
            if (res.status !== 401) {
                error(rules.message(res.code, res.serverMessage));
            }
            return;
        }
        input.value = '';
        renderProfile(res.data.profile);
        showPhotoResult('Photo uploaded for officer review!! Ur current roster photo stays live until it\'s approved.');
    });

    el('emailChangeStartForm').addEventListener('submit', async function (event) {
        event.preventDefault();
        if (busy || !profile) return;
        error('');
        showEmailResult('');
        const nextEmail = rules.email(el('newEmail').value);
        if (!nextEmail) {
            error('Enter a valid new email address.');
            focus('newEmail');
            return;
        }
        if (profile.email && nextEmail === profile.email.trim().toLowerCase()) {
            error('That\'s already the email address on ur BKG membership.');
            focus('newEmail');
            return;
        }
        const button = el('sendEmailChangeCode');
        working(button, 'SENDING…');
        const res = await call('POST', '/v1/profile/email/code', { auth: true, json: { email: nextEmail } });
        working(button, '');
        if (!res.ok) {
            if (res.status !== 401) {
                error(rules.message(res.code, res.serverMessage));
            }
            return;
        }
        pendingNewEmail = nextEmail;
        el('emailChangeTarget').textContent = nextEmail;
        el('emailChangeCode').value = '';
        show('emailChangeStartForm', false);
        show('emailChangeVerifyForm', true);
        focus('emailChangeCode');
    });

    el('cancelEmailChange').addEventListener('click', function () {
        if (busy) return;
        error('');
        resetEmailChangeUi();
        focus('newEmail');
    });

    el('emailChangeVerifyForm').addEventListener('submit', async function (event) {
        event.preventDefault();
        if (busy || !profile || !pendingNewEmail) return;
        error('');
        showEmailResult('');
        const digits = rules.code(el('emailChangeCode').value);
        if (!digits) {
            error('Enter the 6-digit verification code sent to ' + pendingNewEmail + '.');
            focus('emailChangeCode');
            return;
        }
        const button = el('verifyEmailChange');
        working(button, 'VERIFYING…');
        const res = await call('POST', '/v1/profile/email/verify', {
            auth: true,
            keepSessionOn401: true,
            json: { email: pendingNewEmail, code: digits }
        });
        working(button, '');
        if (!res.ok) {
            if (res.status === 401 && res.code === 'sign_in_required') {
                signedOut(rules.message('sign_in_required'));
                return;
            }
            error(rules.message(res.code, res.serverMessage));
            focus('emailChangeCode');
            return;
        }
        const updatedEmail = res.data.profile.email;
        resetEmailChangeUi();
        renderProfile(res.data.profile);
        showEmailResult('Login email updated to ' + updatedEmail + '!! Use this address next time u sign in.');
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
