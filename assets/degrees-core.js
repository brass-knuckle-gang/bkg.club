/* Six Degrees of BKG: chain finding and map geometry. Also run by Node's offline tests. */
(function (root) {
    'use strict';

    function normalizeCall(value) {
        return String(value || '').trim().toUpperCase();
    }

    // Every Jump In is a link between sponsor and recruit. `links` is for
    // logged member-to-member QSOs later: [{a: 'CALL', b: 'CALL'}, ...].
    function buildGraph(members, links) {
        var byCall = {}, byNum = {}, next = {};
        members.forEach(function (m) {
            byCall[m.call.toUpperCase()] = m;
            byNum[m.num] = m;
            next[m.call] = [];
        });
        function join(a, b) {
            if (a === b || !next[a] || !next[b] || next[a].indexOf(b) !== -1) return;
            next[a].push(b);
            next[b].push(a);
        }
        members.forEach(function (m) { if (m.sponsor) join(m.call, m.sponsor); });
        (links || []).forEach(function (link) { join(link.a, link.b); });
        return { members: members, byCall: byCall, byNum: byNum, next: next };
    }

    // Accepts "n9ho", "#32", "BKG 32" or "32".
    function findMember(graph, value) {
        var query = normalizeCall(value);
        var number = /^(?:BKG\s*)?#?\s*(\d+)$/.exec(query);
        return (number ? graph.byNum[Number(number[1])] : graph.byCall[query]) || null;
    }

    // Shortest chain of callsigns from one member to another, or null.
    function trace(graph, from, to) {
        if (!graph.next[from] || !graph.next[to]) return null;
        var came = {}, queue = [from], at = 0;
        came[from] = from;
        while (at < queue.length && came[to] === undefined) {
            var call = queue[at++];
            graph.next[call].forEach(function (other) {
                if (came[other] === undefined) { came[other] = call; queue.push(other); }
            });
        }
        if (came[to] === undefined) return null;
        var path = [to];
        while (path[0] !== from) path.unshift(came[path[0]]);
        return path;
    }

    // One entry per member in the chain, plus how each is tied to the next:
    // 'up' (jumped in by the next), 'down' (jumped the next in) or 'qso'.
    function chain(graph, path) {
        return path.map(function (call, i) {
            var member = graph.byCall[call.toUpperCase()];
            var after = i + 1 < path.length ? graph.byCall[path[i + 1].toUpperCase()] : null;
            var before = i > 0 ? graph.byCall[path[i - 1].toUpperCase()] : null;
            var link = null;
            if (after && member.sponsor === after.call) link = { kind: 'up', date: member.date || null };
            else if (after && after.sponsor === member.call) link = { kind: 'down', date: after.date || null };
            else if (after) link = { kind: 'qso', date: null };
            // The member both ends descend from: jumped in the one before and the one after.
            var top = !!(before && after && before.sponsor === member.call && after.sponsor === member.call);
            return { member: member, link: link, top: top };
        });
    }

    function located(member) {
        return typeof member.lat === 'number' && typeof member.lon === 'number';
    }

    // Great-circle points from a to b ([lat, lon]). Longitudes keep counting
    // past 180 so a line over the Pacific doesn't jump across the whole map.
    function arc(a, b, pieces) {
        var rad = Math.PI / 180;
        var lat1 = a[0] * rad, lon1 = a[1] * rad, lat2 = b[0] * rad, lon2 = b[1] * rad;
        var d = 2 * Math.asin(Math.sqrt(Math.pow(Math.sin((lat2 - lat1) / 2), 2)
            + Math.cos(lat1) * Math.cos(lat2) * Math.pow(Math.sin((lon2 - lon1) / 2), 2)));
        if (d < 1e-9 || Math.abs(d - Math.PI) < 1e-9) return [a.slice(), b.slice()];
        var points = [], last = a[1];
        for (var i = 0; i <= pieces; i++) {
            var f = i / pieces;
            var p = Math.sin((1 - f) * d) / Math.sin(d), q = Math.sin(f * d) / Math.sin(d);
            var x = p * Math.cos(lat1) * Math.cos(lon1) + q * Math.cos(lat2) * Math.cos(lon2);
            var y = p * Math.cos(lat1) * Math.sin(lon1) + q * Math.cos(lat2) * Math.sin(lon2);
            var z = p * Math.sin(lat1) + q * Math.sin(lat2);
            var lon = Math.atan2(y, x) / rad;
            while (lon - last > 180) lon -= 360;
            while (lon - last < -180) lon += 360;
            last = lon;
            points.push([Math.atan2(z, Math.sqrt(x * x + y * y)) / rad, lon]);
        }
        return points;
    }

    function miles(a, b) {
        var rad = Math.PI / 180;
        var h = Math.pow(Math.sin((b[0] - a[0]) * rad / 2), 2)
            + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.pow(Math.sin((b[1] - a[1]) * rad / 2), 2);
        return 3958.8 * 2 * Math.asin(Math.sqrt(h));
    }

    // What the map draws. Members at the same spot share one stop (numbered 1 up). A leg that
    // has to pass over members with no map location is marked `gap`.
    function route(steps) {
        var stops = [], legs = [], total = 0, previous = null, skipped = 0, shift = 0;
        steps.forEach(function (step, i) {
            var m = step.member;
            if (!located(m)) { skipped++; return; }
            var lon = m.lon + shift;
            if (previous) {
                // Stay on the same copy of the world as the line that got us here.
                while (lon - previous.lon > 180) { lon -= 360; shift -= 360; }
                while (lon - previous.lon < -180) { lon += 360; shift += 360; }
            }
            var stop = null;
            stops.forEach(function (seen) { if (seen.lat === m.lat && seen.lon === lon) stop = seen; });
            if (!stop) {
                stop = { lat: m.lat, lon: lon, steps: [] };
                stops.push(stop);
            }
            if (previous && stop !== previous) {
                var from = [previous.lat, previous.lon], to = [m.lat, lon];
                total += miles(from, to);
                legs.push({ points: arc(from, to, 32), gap: skipped > 0 });
            }
            stop.steps.push(i + 1);
            previous = stop;
            skipped = 0;
        });
        return { stops: stops, legs: legs, miles: Math.round(total) };
    }

    function verdict(degrees) {
        if (degrees === 0) return 'That is the same op. Zero degrees. Try two different calls!!';
        if (degrees === 1) return 'ONE DEGREE!! Straight-up jumped in. No middle man.';
        if (degrees <= 6) return 'SIX DEGREES OR LESS!! The gang is tight.';
        return 'Over six, but the brass still connects.';
    }

    var api = { normalizeCall: normalizeCall, buildGraph: buildGraph, findMember: findMember,
        trace: trace, chain: chain, located: located, arc: arc, miles: miles, route: route, verdict: verdict };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.BkgDegrees = api;
}(typeof globalThis === 'object' ? globalThis : this));
