/* Shared rules for the hidden member profile page; also exercised by Node's offline test runner. */
(function (root) {
    'use strict';
    var SESSION_KEY = 'bkg-member-session-v1';
    var MAX_PHOTO_BYTES = 10 * 1024 * 1024;
    var ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    var MESSAGES = {
        invalid_request: 'That didn\'t look right. Check ur entries and try again.',
        invalid_code: 'Wrong or expired code. Check the newest email, or get a fresh code.',
        sign_in_required: 'Ur sign-in ran out. Sign in again.',
        rate_limited: 'Whoa, slow down!! Too many tries. Give it a few minutes.',
        member_login_unavailable: 'Member sign-in isn\'t switched on yet. Check back soon.',
        origin_not_allowed: 'This page isn\'t allowed to talk to the member server yet.',
        version_conflict: 'Ur profile changed somewhere else. Reload it and try saving again.',
        validation_error: 'Check the highlighted fields and try again.',
        email_in_use: 'That email address is already linked to another BKG membership.',
        photo_upload_unavailable: 'Photo uploads aren\'t turned on yet. Check back soon.',
        payload_too_large: 'That file or request is too large. Photos must be 10 MB or smaller.',
        not_found: 'We couldn\'t find ur membership record.',
        network: 'Couldn\'t reach the member server. Check ur connection and try again.'
    };
    var PASSTHROUGH_CODES = {
        validation_error: true,
        version_conflict: true,
        invalid_request: true,
        email_in_use: true,
        photo_upload_unavailable: true
    };

    function message(code, serverMessage) {
        if (PASSTHROUGH_CODES[code] && serverMessage) return String(serverMessage);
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

    // Matches the exact shape logs.js reads/writes under bkg-member-session-v1.
    function session(value) {
        var member = value && value.member;
        if (!value || typeof value.token !== 'string' || !/^[A-Za-z0-9._~%+\/=-]{20,512}$/.test(value.token)) return null;
        if (!member || typeof member.callsign !== 'string' || !member.callsign) return null;
        var expires = Date.parse(value.expiresAt);
        if (!isFinite(expires)) return null;
        return {
            token: value.token,
            expiresAt: new Date(expires).toISOString(),
            member: {
                callsign: member.callsign,
                bkgNumber: typeof member.bkgNumber === 'number' ? member.bkgNumber : null,
                name: typeof member.name === 'string' ? member.name : ''
            }
        };
    }

    function expired(stored, now) {
        return !stored || Date.parse(stored.expiresAt) <= now.getTime();
    }

    function normalizeName(value) {
        return String(value || '').trim().replace(/\s+/g, ' ');
    }

    function isVerifiedQrzName(profile, value) {
        var normalized = normalizeName(value);
        if (!normalized || !profile || !Array.isArray(profile.qrzNameOptions)) return false;
        return profile.qrzNameOptions.indexOf(normalized) !== -1;
    }

    function normalizeGrid(value) {
        var text = String(value || '').trim().toUpperCase();
        if (!text) return '';
        return /^[A-R]{2}[0-9]{2}(?:[A-X]{2}(?:[0-9]{2})?)?$/.test(text) ? text.slice(0, 6) : null;
    }

    function validatePhotoFile(file) {
        if (!file) return 'Choose an image file to upload.';
        var size = typeof file.size === 'number' ? file.size : 0;
        if (size <= 0) return 'That image file looks empty.';
        if (size > MAX_PHOTO_BYTES) return 'Photos must be 10 MB or smaller.';
        var type = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
        if (type && ALLOWED_PHOTO_TYPES.indexOf(type) === -1) {
            return 'Use a JPG, PNG, WebP, or GIF image.';
        }
        return '';
    }

    function buildPatch(profile, form) {
        var name = normalizeName(form.name);
        if (!name || name.length > 120) {
            return { error: 'Enter ur display name (1–120 characters).' };
        }
        var qth = String(form.qth || '').trim();
        if (qth.length > 120) {
            return { error: 'QTH must be 120 characters or less.' };
        }
        var mapMode = form.mapMode;
        if (mapMode !== 'automatic' && mapMode !== 'manual' && mapMode !== 'hidden') {
            return { error: 'Choose how ur map pin should work.' };
        }
        var grid = '';
        if (mapMode === 'manual') {
            grid = normalizeGrid(form.grid);
            if (!grid) {
                return { error: 'Enter a valid 4- or 6-character Maidenhead grid (like FN41 or FN41pr).' };
            }
        }
        var photoMode = form.photoMode;
        if (photoMode !== 'automatic' && photoMode !== 'hidden' && photoMode !== 'keep-manual') {
            return { error: 'Choose how ur roster photo should work.' };
        }

        var patch = {
            memberVersion: profile.memberVersion,
            publicationVersion: profile.publicationVersion
        };
        var changed = false;
        var immediateChanged = false;

        if (name !== profile.name) {
            patch.name = name;
            changed = true;
            if (isVerifiedQrzName(profile, name)) immediateChanged = true;
        }
        if (qth !== profile.qth) {
            patch.qth = qth;
            changed = true;
            immediateChanged = true;
        }
        if (mapMode !== profile.map.mode) {
            patch.mapMode = mapMode;
            if (mapMode === 'manual') patch.grid = grid;
            changed = true;
            immediateChanged = true;
        } else if (mapMode === 'manual' && grid !== (profile.map.manualGrid || '')) {
            patch.mapMode = 'manual';
            patch.grid = grid;
            changed = true;
            immediateChanged = true;
        }
        if (photoMode !== 'keep-manual' && photoMode !== profile.photo.mode) {
            patch.photoMode = photoMode;
            changed = true;
            immediateChanged = true;
        }

        return { patch: patch, changed: changed, immediateChanged: immediateChanged, error: '' };
    }

    function saveSummary(queued, immediateChanged) {
        var list = Array.isArray(queued) ? queued : [];
        var hasQueuedName = list.indexOf('name') !== -1;
        if (hasQueuedName && immediateChanged) {
            return 'Saved!! Immediate changes appear on the roster & map within ~5 minutes. Ur custom display name was queued for officer review.';
        }
        if (hasQueuedName) {
            return 'Custom display name submitted for officer review!! Ur current roster name stays live until it\'s approved.';
        }
        return 'Saved!! Changes appear on the public roster and map within about 5 minutes.';
    }

    var api = {
        SESSION_KEY: SESSION_KEY,
        MAX_PHOTO_BYTES: MAX_PHOTO_BYTES,
        ALLOWED_PHOTO_TYPES: ALLOWED_PHOTO_TYPES,
        message: message,
        email: email,
        code: code,
        session: session,
        expired: expired,
        normalizeName: normalizeName,
        isVerifiedQrzName: isVerifiedQrzName,
        normalizeGrid: normalizeGrid,
        validatePhotoFile: validatePhotoFile,
        buildPatch: buildPatch,
        saveSummary: saveSummary
    };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.BkgProfile = api;
}(typeof globalThis === 'object' ? globalThis : this));
