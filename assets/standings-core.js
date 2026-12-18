/* Shared reading of the member server's public standings feed (awards and Turf Wars).
   Used by awards.html and turf.html; also exercised by Node's offline test runner. */
(function (root) {
    'use strict';
    var CALL = /^[A-Z0-9]{3,12}$/;
    var GRID = /^[A-R]{2}[0-9]{2}$/;
    var THROWDOWN = ['Throwdown 1', 'Throwdown 5', 'Throwdown 15', 'Whole Gang'];
    var ROAD_WARRIOR = ['Road Warrior 15', 'Road Warrior 75', 'Mad Max'];

    function calls(list) {
        return Array.isArray(list) ? list.filter(function (c) { return typeof c === 'string' && CALL.test(c); }) : [];
    }
    function count(value) {
        return typeof value === 'number' && isFinite(value) && value >= 0 ? Math.floor(value) : 0;
    }
    function own(object) {
        return object && typeof object === 'object' && !Array.isArray(object) ? Object.keys(object) : [];
    }
    /**
     * The feed as these pages use it, or null when it isn't a standings feed.
     * Everything is rebuilt from scratch so that only callsigns, 4-character
     * grids, counts and known award names ever reach the page.
     */
    function read(json) {
        if (!json || typeof json !== 'object' || !json.turf || typeof json.turf !== 'object' || !json.awards) return null;
        var sizes = {};
        own(json.turf.sizes).forEach(function (call) {
            if (CALL.test(call) && count(json.turf.sizes[call]) > 0) sizes[call] = count(json.turf.sizes[call]);
        });
        var grids = {};
        own(json.turf.grids).forEach(function (grid) {
            var info = json.turf.grids[grid];
            var owners = calls(info && info.owners);
            if (!GRID.test(grid) || !owners.length) return;
            var held = {};
            own(info.held).forEach(function (call) { if (CALL.test(call) && count(info.held[call]) > 0) held[call] = count(info.held[call]); });
            grids[grid] = { status: owners.length > 1 ? 'contested' : 'owned', owners: owners.slice().sort(), held: held, worked: count(info.worked) };
        });
        var awards = {};
        own(json.awards).forEach(function (call) {
            var a = json.awards[call] || {};
            if (!CALL.test(call)) return;
            awards[call] = {
                throwdown: THROWDOWN.indexOf(a.throwdown) >= 0 ? a.throwdown : null,
                throwdownMembers: count(a.throwdownMembers), portable: a.portable === true,
                gridFighter: count(a.gridFighter) || null, grids: count(a.grids),
                roadwork: a.roadwork === true,
                roadWarrior: ROAD_WARRIOR.indexOf(a.roadWarrior) >= 0 ? a.roadWarrior : null,
                portableGrids: count(a.portableGrids), cornerPocket: a.cornerPocket === true, orbitalJab: a.orbitalJab === true
            };
        });
        var changes = (Array.isArray(json.turf.titleChanges) ? json.turf.titleChanges : []).map(function (change) {
            var at = Date.parse(change && change.at);
            return isFinite(at) ? { at: new Date(at).toISOString(), from: calls(change.from), to: calls(change.to) } : null;
        }).filter(Boolean);
        var generated = Date.parse(json.generatedAt);
        return { generatedAt: isFinite(generated) ? new Date(generated).toISOString() : null, qsos: count(json.qsos),
            turf: { holders: calls(json.turf.holders).sort(), sizes: sizes, grids: grids, titleChanges: changes }, awards: awards };
    }

    /** Corners of a 4-character grid square as [[south, west], [north, east]] in degrees. */
    function gridBounds(grid) {
        if (!GRID.test(grid)) return null;
        var west = (grid.charCodeAt(0) - 65) * 20 - 180 + Number(grid[2]) * 2;
        var south = (grid.charCodeAt(1) - 65) * 10 - 90 + Number(grid[3]);
        return [[south, west], [south + 1, west + 2]];
    }
    /** A steady colour per callsign, spread around the wheel and kept bright enough for a dark map. */
    function callColor(call) {
        var hash = 2166136261;
        for (var i = 0; i < call.length; i++) hash = Math.imul(hash ^ call.charCodeAt(i), 16777619);
        var hue = (hash >>> 0) % 360;
        return 'hsl(' + hue + ', ' + (70 + ((hash >>> 9) & 15)) + '%, ' + (58 + ((hash >>> 14) & 7)) + '%)';
    }
    /** Members by turf size, biggest first; equal turf shares a place. */
    function turfBoard(standings) {
        var holders = standings.turf.holders;
        var rows = Object.keys(standings.turf.sizes).map(function (call) {
            return { call: call, size: standings.turf.sizes[call], holder: holders.indexOf(call) >= 0 };
        }).sort(function (a, b) { return b.size - a.size || (b.holder - a.holder) || (a.call < b.call ? -1 : 1); });
        rows.forEach(function (row, index) {
            row.place = index > 0 && rows[index - 1].size === row.size ? rows[index - 1].place : index + 1;
        });
        return rows;
    }
    function gridView(standings, grid) {
        var info = standings.turf.grids[grid];
        if (!info) return null;
        var rows = Object.keys(info.held).map(function (call) { return { call: call, held: info.held[call] }; })
            .sort(function (a, b) { return b.held - a.held || (a.call < b.call ? -1 : 1); });
        return { grid: grid, status: info.status, owners: info.owners, rows: rows, worked: info.worked,
            title: info.owners.some(function (call) { return standings.turf.holders.indexOf(call) >= 0; }) };
    }
    /**
     * How hard a grid is being pressed. "tied" is a contested grid. "close" is
     * a grid whose holder leads a rival by a single sub-grid, so one more
     * sub-grid for the rival ties it. Anything else is "safe". The feed only
     * says how many sub-grids each op holds in a grid, so this is as fine as
     * the warning can get.
     */
    function gridRisk(standings, grid) {
        var view = gridView(standings, grid);
        if (!view) return null;
        var top = view.rows.length ? view.rows[0].held : 0;
        var chasers = view.rows.filter(function (row) { return view.owners.indexOf(row.call) < 0 && row.held === top - 1 && row.held > 0; })
            .map(function (row) { return row.call; });
        var kind = view.status === 'contested' ? 'tied' : chasers.length ? 'close' : 'safe';
        return { grid: grid, kind: kind, owners: view.owners, chasers: chasers };
    }
    /** Every grid that is tied or one sub-grid from tied: tied first, then by name. */
    function hotZones(standings) {
        return Object.keys(standings.turf.grids).sort().map(function (grid) { return gridRisk(standings, grid); })
            .filter(function (risk) { return risk.kind !== 'safe'; })
            .sort(function (a, b) { return (a.kind === 'tied' ? 0 : 1) - (b.kind === 'tied' ? 0 : 1) || (a.grid < b.grid ? -1 : 1); });
    }
    /** For one member: the turf they need to defend and the grids they are one sub-grid from tying. */
    function memberWatch(standings, input) {
        var call = normCall(input);
        var defend = [], reach = [];
        hotZones(standings).forEach(function (risk) {
            if (risk.owners.indexOf(call) >= 0) {
                defend.push({ grid: risk.grid, kind: risk.kind,
                    rivals: risk.kind === 'tied' ? risk.owners.filter(function (c) { return c !== call; }) : risk.chasers });
            } else if (risk.chasers.indexOf(call) >= 0) {
                reach.push({ grid: risk.grid, owners: risk.owners });
            }
        });
        return { defend: defend, reach: reach };
    }
    /**
     * Whether the title is within one grid of changing hands. It takes a
     * strictly bigger turf to take it, so a challenger level with the holder
     * needs one more grid and a challenger one grid back needs two.
     */
    function titleRisk(standings) {
        var holders = standings.turf.holders;
        if (!holders.length) return null;
        var held = standings.turf.sizes[holders[0]] || 0;
        var best = 0, challengers = [];
        Object.keys(standings.turf.sizes).sort().forEach(function (call) {
            if (holders.indexOf(call) >= 0) return;
            var size = standings.turf.sizes[call];
            if (size > best) { best = size; challengers = [call]; } else if (size === best) challengers.push(call);
        });
        var gap = held - best;
        return challengers.length && gap <= 1 ? { gap: gap, challengers: challengers } : null;
    }
    function normCall(value) {
        return String(value == null ? '' : value).toUpperCase().replace(/[^A-Z0-9]/g, '');
    }
    /** One member's turf: what they own outright, what they share, and where they stand. */
    function memberTurf(standings, input) {
        var call = normCall(input);
        if (!call) return { kind: 'empty' };
        var owned = [], contested = [];
        Object.keys(standings.turf.grids).sort().forEach(function (grid) {
            var info = standings.turf.grids[grid];
            if (info.owners.indexOf(call) < 0) return;
            (info.status === 'owned' ? owned : contested).push(grid);
        });
        var row = turfBoard(standings).filter(function (r) { return r.call === call; })[0];
        if (!row) return { kind: 'none', call: call };
        return { kind: 'found', call: call, size: row.size, place: row.place, holder: row.holder, owned: owned, contested: contested };
    }
    function ranked(standings, field, tierField) {
        return Object.keys(standings.awards).map(function (call) {
            return { call: call, count: standings.awards[call][field], tier: standings.awards[call][tierField] };
        }).filter(function (row) { return row.count > 0; })
            .sort(function (a, b) { return b.count - a.count || (a.call < b.call ? -1 : 1); });
    }
    /** Leaderboards and holder counts for the awards scored from uploaded logs. */
    function awardBoards(standings) {
        var all = Object.keys(standings.awards);
        var have = function (test) { return all.filter(function (call) { return test(standings.awards[call]); }).sort(); };
        return {
            throwdown: ranked(standings, 'throwdownMembers', 'throwdown'),
            gridFighter: ranked(standings, 'grids', 'gridFighter'),
            roadWarrior: ranked(standings, 'portableGrids', 'roadWarrior'),
            holders: {
                'Throwdown 1': have(function (a) { return a.throwdown === 'Throwdown 1'; }).length,
                'Throwdown 5': have(function (a) { return a.throwdown === 'Throwdown 5'; }).length,
                'Throwdown 15': have(function (a) { return a.throwdown === 'Throwdown 15'; }).length,
                'Whole Gang': have(function (a) { return a.throwdown === 'Whole Gang'; }).length,
                'Grid Fighter': have(function (a) { return a.gridFighter; }).length,
                'Roadwork': have(function (a) { return a.roadwork; }).length,
                'Road Warrior': have(function (a) { return a.roadWarrior === 'Road Warrior 15' || a.roadWarrior === 'Road Warrior 75'; }).length,
                'Mad Max': have(function (a) { return a.roadWarrior === 'Mad Max'; }).length,
                'Corner Pocket': have(function (a) { return a.cornerPocket; }).length,
                'Orbital Jab': have(function (a) { return a.orbitalJab; }).length
            }
        };
    }
    /** What one member has earned from their logs, as short badge labels, plus their running counts. */
    function memberAwards(standings, input) {
        var a = standings.awards[normCall(input)];
        if (!a) return null;
        var badges = [];
        if (a.throwdown) badges.push(a.throwdown === 'Whole Gang' ? 'WHOLE GANG' : a.throwdown.toUpperCase());
        if (a.portable) badges.push('PORTABLE');
        if (a.gridFighter) badges.push('GRID FIGHTER ' + a.gridFighter);
        if (a.roadwork) badges.push('ROADWORK');
        if (a.roadWarrior) badges.push(a.roadWarrior.toUpperCase());
        if (a.cornerPocket) badges.push('CORNER POCKET');
        if (a.orbitalJab) badges.push('ORBITAL JAB');
        return { badges: badges, members: a.throwdownMembers, grids: a.grids, portableGrids: a.portableGrids };
    }
    function day(iso) {
        var match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(iso));
        return match ? match[1] + ' ' + match[2] + 'z' : '';
    }
    /** "N9HO" or "N9HO + KI7QCF"; an empty list is open territory. */
    function names(list) {
        return list.length ? list.join(' + ') : 'NOBODY';
    }
    /** One title change as a sentence for the Turf Report. */
    function titleStory(change) {
        var from = change.from, to = change.to;
        var stayed = to.filter(function (call) { return from.indexOf(call) >= 0; });
        var dropped = from.filter(function (call) { return to.indexOf(call) < 0; });
        var joined = to.filter(function (call) { return from.indexOf(call) < 0; });
        if (!to.length) return 'The title went back up for grabs.';
        if (!from.length) return names(to) + ' took the title.';
        // Someone who already shared the belt pulled ahead of the rest.
        if (stayed.length && !joined.length) return names(to) + ' pulled ahead of ' + names(dropped) + ' and ' + (to.length > 1 ? 'hold' : 'holds') + ' the title alone.';
        if (stayed.length) return names(joined) + ' tied ' + names(stayed) + ' for the title.';
        return names(to) + ' took the title from ' + names(from) + '!!';
    }
    /** The address of the feed for a page, or '' while the member server isn't configured. */
    function feedUrl(base) {
        var trimmed = String(base || '').trim().replace(/\/+$/, '');
        return /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(trimmed) ? trimmed + '/v1/standings' : '';
    }
    var api = { read: read, gridBounds: gridBounds, callColor: callColor, turfBoard: turfBoard, gridView: gridView,
        normCall: normCall, memberTurf: memberTurf, gridRisk: gridRisk, hotZones: hotZones, memberWatch: memberWatch, titleRisk: titleRisk, awardBoards: awardBoards, memberAwards: memberAwards,
        day: day, names: names, titleStory: titleStory, feedUrl: feedUrl };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.BkgStandings = api;
}(typeof globalThis === 'object' ? globalThis : this));
