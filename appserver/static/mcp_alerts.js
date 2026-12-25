/*
 * MCP-Watch - Alerts tab.
 *
 * A front end for the app's ordinary Splunk alerts (savedsearches.conf). It
 * keeps no state of its own: it reads and writes saved/searches over Splunk's
 * REST API with the rights of the logged-in user, so Splunk decides who may
 * change an alert. All values are inserted as text, never as HTML.
 */
require([
    'jquery',
    'splunkjs/mvc',
    'splunk.util',
    'splunkjs/mvc/simplexml/ready!'
], function ($, mvc, splunkUtil) {
    'use strict';

    var APP = 'mcp_watch';
    var PREFIX = 'MCP-Watch - Alert - ';
    var SEVERITY = { 1: 'Info', 2: 'Low', 3: 'Medium', 4: 'High', 5: 'Critical', 6: 'Critical' };
    // Alerts that count or compare within their own time window: testing them
    // over 24 h would report things the real alert never fires on.
    var OWN_WINDOW = ['MCP Authentication Failures', 'Bulk Raw Data Read', 'Query Volume Spike', 'First-Time Index or Tool'];

    var service = mvc.createService({ owner: 'nobody', app: APP });
    var $alerts = $('#mcpw-alerts');
    var $mail = $('#mcpw-mail');
    var $fired = $('#mcpw-fired');
    var testResults = {};
    var alerts = [];
    var stats = {};
    var sensitiveCount = null;

    // ---- Splunk access -----------------------------------------------------

    function request(path, method, params) {
        var d = $.Deferred();
        var get = method === 'GET' ? params : null;
        var post = method === 'POST' ? params : null;
        service.request(path, method, get, post, null, null, function (err, response) {
            if (err) {
                var messages = err.data && err.data.messages;
                d.reject(messages && messages.length ? messages[0].text : 'Splunk answered with status ' + (err.status || 'unknown'));
            } else {
                d.resolve(response.data || {});
            }
        });
        return d.promise();
    }

    function runSearch(query, earliest, latest) {
        return request('search/jobs', 'POST', {
            search: /^\s*\|/.test(query) ? query : 'search ' + query,
            exec_mode: 'oneshot', output_mode: 'json', count: 1000,
            earliest_time: earliest, latest_time: latest || 'now'
        }).then(function (data) {
            var fatal = $.grep(data.messages || [], function (m) { return m.type === 'FATAL' || m.type === 'ERROR'; });
            return fatal.length ? $.Deferred().reject(fatal[0].text) : (data.results || []);
        });
    }

    function alertPath(alert) {
        return 'saved/searches/' + encodeURIComponent(alert.name);
    }

    // ---- helpers -----------------------------------------------------------

    function el(tag, cls, text) {
        var $e = $(document.createElement(tag));
        if (cls) { $e.addClass(cls); }
        if (text !== undefined && text !== null) { $e.text(text); }
        return $e;
    }

    function button(label, handler) {
        return el('button', 'btn', label).attr('type', 'button').on('click', handler);
    }

    function link(label, path) {
        return el('a', null, label).attr({ href: splunkUtil.make_url(path), target: '_blank', rel: 'noopener' });
    }

    function isTrue(v) { return v === true || v === 1 || v === '1' || v === 'true'; }

    function when(epoch) {
        if (!epoch) { return '-'; }
        var d = new Date(Number(epoch) * 1000);
        var p = function (n) { return (n < 10 ? '0' : '') + n; };
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }

    function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

    function shortName(name) { return name.indexOf(PREFIX) === 0 ? name.slice(PREFIX.length) : name; }

    // First sentence of the alert's own description.
    function summary(description) {
        var first = String(description || '').replace(/^CRITICAL\.\s+/, '').split(/\.\s|\s[\u2014-]\s/)[0].replace(/\.$/, '').replace(/^Fires when\s+/i, '');
        return first.charAt(0).toUpperCase() + first.slice(1);
    }

    function actionList(alert) {
        return $.grep($.map(String(alert.content.actions || '').split(','), $.trim), Boolean);
    }

    function mailsTo(alert) {
        return $.inArray('email', actionList(alert)) >= 0 ? $.trim(alert.content['action.email.to'] || '') : '';
    }

    function canWrite() {
        return alerts.length > 0 && $.grep(alerts, function (a) { return !a.writable; }).length === 0;
    }

    // ---- loading -----------------------------------------------------------

    function loadAlerts() {
        return request('saved/searches', 'GET', { count: 0, search: 'name="' + PREFIX + '*"' }).then(function (data) {
            alerts = $.map(data.entry || [], function (e) {
                if (e.name.indexOf(PREFIX) !== 0) { return null; }
                return {
                    name: e.name, content: e.content, writable: !!(e.acl && e.acl.can_write),
                    enabled: !isTrue(e.content.disabled) && isTrue(e.content.is_scheduled)
                };
            });
            alerts.sort(function (a, b) {
                return Number(b.content['alert.severity']) - Number(a.content['alert.severity']) || (a.name < b.name ? -1 : 1);
            });
        });
    }

    function loadFired() {
        return runSearch('`audit_index` action=alert_fired ss_app=' + APP + ' ss_name="' + PREFIX + '*" ' +
            '| dedup sid | sort 0 - trigger_time | table ss_name sid trigger_time triggered_alerts', '-30d').then(function (rows) {
            if (rows.length) { return rows; }
            // Without access to _audit Splunk returns nothing instead of an
            // error; "never triggered" would be a false all-clear.
            return runSearch('`audit_index` | head 1 | table _time', '-24h').then(function (any) {
                return any.length ? rows : $.Deferred().reject('your account cannot read the _audit index.');
            });
        });
    }

    function loadSensitive() {
        return runSearch('| inputlookup mcp_sensitive_indexes | where len(trim(index)) > 0 | stats count', '-1m').then(function (rows) {
            sensitiveCount = rows.length ? Number(rows[0].count) : 0;
        });
    }

    // ---- alert table -------------------------------------------------------

    function setEnabled(alert, on) {
        var params = { disabled: on ? 0 : 1 };
        if (on) { params.is_scheduled = 1; }
        return request(alertPath(alert), 'POST', params);
    }

    function applyEnabled(list, on) {
        $alerts.find('button').prop('disabled', true);
        var failed = null;
        var jobs = $.map(list, function (a) {
            var d = $.Deferred();
            setEnabled(a, on).then(d.resolve, function (msg) { failed = shortName(a.name) + ': ' + msg; d.resolve(); });
            return d.promise();
        });
        $.when.apply($, jobs).then(loadAlerts).then(function () { renderAlerts(failed); }, function (msg) { renderAlerts(msg); });
    }

    function testAlert(alert) {
        var name = shortName(alert.name);
        var own = $.inArray(name, OWN_WINDOW) >= 0;
        testResults[alert.name] = { text: 'Running...' };
        renderAlerts();
        runSearch(alert.content.search, own ? alert.content['dispatch.earliest_time'] : '-24h', own ? alert.content['dispatch.latest_time'] : 'now')
            .then(function (rows) {
                var where = own ? "in the alert's own time window" : 'in the last 24 h';
                testResults[alert.name] = {
                    text: (rows.length ? plural(rows.length, 'match').replace('matchs', 'matches') : 'Works, no matches') + ' ' + where + '. Nothing was sent.'
                };
            }, function (msg) {
                testResults[alert.name] = { text: 'Search failed: ' + msg, error: true };
            }).always(function () { renderAlerts(); });
    }

    function renderAlerts(error) {
        $alerts.empty();
        if (error) { $alerts.append(el('div', 'mcpw-error', 'Not everything was saved. ' + error)); }
        if (!alerts.length) { $alerts.append(el('div', 'mcpw-note', 'No MCP-Watch alerts found.')); return; }

        var off = $.grep(alerts, function (a) { return !a.enabled; });
        var writable = canWrite();
        var $bar = el('div', 'mcpw-bar', (alerts.length - off.length) + ' of ' + alerts.length + ' alerts are on.');
        if (off.length && writable) { $bar.append(button('Turn all on', function () { applyEnabled(off, true); })); }
        if (!writable) { $bar.append(el('div', 'mcpw-note', 'Only administrators can change alerts.')); }
        $alerts.append($bar);

        var $head = el('tr').append(el('th', null, 'Status'), el('th', null, 'Alert'), el('th', null, 'Severity'),
            el('th', 'mcpw-num', 'Triggered (24h)'), el('th', null, 'Last triggered (30d)'), el('th', null, ''));
        var $body = el('tbody');
        $.each(alerts, function (_, a) {
            var name = shortName(a.name);
            var s = stats[a.name];
            var $switch = el('button', 'mcpw-switch', a.enabled ? 'ON' : 'OFF')
                .attr({ type: 'button', role: 'switch', 'aria-checked': String(a.enabled), 'aria-label': name })
                .prop('disabled', !a.writable)
                .on('click', function () { applyEnabled([a], !a.enabled); });
            var $info = el('td').append(el('div', 'mcpw-name', name), el('div', 'mcpw-note', summary(a.content.description)).attr('title', a.content.description || ''));
            if (name === 'Sensitive Index Accessed' && sensitiveCount === 0) {
                $info.append(el('div', 'mcpw-note mcpw-warn', 'Stays silent until you list indexes in mcp_sensitive_indexes.csv. ')
                    .append(link('Open lookups', '/manager/' + APP + '/data/lookup-table-files')));
            }
            var t = testResults[a.name];
            if (t) { $info.append(el('div', 'mcpw-note mcpw-test ' + (t.error ? 'mcpw-error' : 'mcpw-warn'), t.text)); }
            $body.append(el('tr').attr('data-alert', name).append(
                el('td').append($switch), $info,
                el('td', null, SEVERITY[a.content['alert.severity']] || '-'),
                el('td', 'mcpw-num', stats.failed ? '?' : (s ? s.day : 0)),
                el('td', 'mcpw-nowrap', stats.failed ? '?' : when(s && s.last)),
                el('td', 'mcpw-nowrap').append(button('Test', function () { testAlert(a); }), ' ',
                    link('Edit', '/app/' + APP + '/alert?s=' + encodeURIComponent('/servicesNS/nobody/' + APP + '/saved/searches/' + encodeURIComponent(a.name))))
            ));
        });
        $alerts.append(el('table', 'mcpw-table').append(el('thead').append($head), $body));
        if (stats.failed) { $alerts.append(el('div', 'mcpw-note', 'Trigger history is not available: ' + stats.failed)); }
    }

    // ---- e-mail ------------------------------------------------------------

    function saveMail(address) {
        $mail.find('button, input').prop('disabled', true);
        var failed = null;
        var jobs = $.map(alerts, function (a) {
            // Keep whatever other actions (webhook, ticket, ...) the alert has.
            var actions = $.grep(actionList(a), function (x) { return x !== 'email'; });
            if (address) { actions.push('email'); }
            var d = $.Deferred();
            request(alertPath(a), 'POST', { actions: actions.join(','), 'action.email.to': address })
                .then(d.resolve, function (msg) { failed = shortName(a.name) + ': ' + msg; d.resolve(); });
            return d.promise();
        });
        $.when.apply($, jobs).then(loadAlerts).then(function () {
            renderMail(failed ? { text: 'Not everything was saved. ' + failed, error: true }
                : { text: address ? 'Saved. Alerts that are on now go to ' + address + '.' : 'E-mail is off.' });
        }, function (msg) { renderMail({ text: msg, error: true }); });
    }

    function renderMail(message) {
        var seen = {};
        $.each(alerts, function (_, a) { seen[mailsTo(a)] = true; });
        var addresses = $.grep(Object.keys(seen), Boolean);
        var mixed = Object.keys(seen).length > 1;
        var writable = canWrite();
        var $input = el('input', 'mcpw-mail-input').attr({ type: 'text', placeholder: 'name@example.com, second@example.com', 'aria-label': 'E-mail addresses' })
            .val(mixed ? '' : addresses[0] || '').prop('disabled', !writable);

        $mail.empty().append($input);
        if (writable) {
            $mail.append(button('Save', function () {
                var list = $.grep($.map($input.val().split(/[,;\s]+/), $.trim), Boolean);
                var bad = $.grep(list, function (x) { return !/^[^\s@<>"$]+@[^\s@<>"$]+$/.test(x); });
                if (bad.length) { showMail({ text: 'Not an e-mail address: ' + bad[0], error: true }); return; }
                if (!list.length) { showMail({ text: 'Enter an address first.', error: true }); return; }
                saveMail(list.join(','));
            }));
            if (addresses.length) { $mail.append(' ', button('Turn e-mail off', function () { saveMail(''); })); }
        }
        var $msg = el('div', 'mcpw-mail-msg');
        $mail.append($msg);
        function showMail(m) { $msg.empty().append(el('div', 'mcpw-note ' + (m.error ? 'mcpw-error' : 'mcpw-warn'), m.text)); }
        if (message) { showMail(message); }
        if (mixed) {
            $mail.append(el('div', 'mcpw-note mcpw-warn', 'The alerts do not all send to the same address' +
                (addresses.length ? ' (' + addresses.join(' / ') + ')' : '') + '. Saving here sets one address for all of them.'));
        }
        var $server = el('div', 'mcpw-note');
        $mail.append(el('div', 'mcpw-note', 'One message per finding, for the alerts that are on. The message names the alert and the account, not the query text.'), $server);
        request('/servicesNS/nobody/search/configs/conf-alert_actions/email', 'GET', { f: 'mailserver' }).then(function (data) {
            var server = data.entry && data.entry[0] && data.entry[0].content.mailserver;
            var settings = link('E-mail settings', '/manager/search/admin/alert_actions/email?action=edit');
            if (!server || /^(localhost|127\.0\.0\.1)(:25)?$/.test(server)) {
                $server.addClass('mcpw-warn').text('Splunk has no mail server set (it uses localhost), so messages will probably not arrive. ').append(settings);
            } else {
                $server.text('Mail server: ' + server + '. ').append(settings);
            }
        });
    }

    // ---- history -----------------------------------------------------------

    function renderFired(rows) {
        var since = Date.now() / 1000 - 7 * 86400;
        var recent = $.grep(rows, function (r) { return Number(r.trigger_time) >= since; }).slice(0, 20);
        $fired.empty();
        if (!recent.length) { $fired.append(el('div', 'mcpw-note', 'No alert has triggered in the last 7 days.')); return; }
        var $body = el('tbody');
        $.each(recent, function (_, r) {
            var $who = el('td', null, '...');
            var $view = el('td', 'mcpw-nowrap');
            $body.append(el('tr').append(el('td', 'mcpw-nowrap', when(r.trigger_time)), el('td', null, shortName(r.ss_name)),
                el('td', 'mcpw-num', r.triggered_alerts), $who, $view));
            // Splunk keeps the results of a triggered alert for 24 h by default.
            request('search/jobs/' + encodeURIComponent(r.sid) + '/results', 'GET', { count: 200 }).then(function (data) {
                var who = {};
                $.each(data.results || [], function (_, x) { var w = x.user || x.source_ip; if (w) { who[w] = true; } });
                $who.text(Object.keys(who).sort().join(', ') || '-');
                $view.append(link('View results', '/app/' + APP + '/search?sid=' + encodeURIComponent(r.sid)));
            }, function () {
                $who.text('-');
                $view.append(el('span', 'mcpw-note', 'Results expired'));
            });
        });
        $fired.append(el('table', 'mcpw-table').append(el('thead').append(el('tr').append(el('th', null, 'Time'), el('th', null, 'Alert'),
            el('th', 'mcpw-num', 'Findings'), el('th', null, 'Account / source'), el('th', null, ''))), $body));
    }

    // ---- start -------------------------------------------------------------

    loadAlerts().then(function () {
        renderAlerts();
        renderMail();
        loadSensitive().then(function () { renderAlerts(); });
        loadFired().then(function (rows) {
            var dayAgo = Date.now() / 1000 - 86400;
            $.each(rows, function (_, r) {
                var s = stats[r.ss_name] || (stats[r.ss_name] = { day: 0, last: 0 });
                s.last = Math.max(s.last, Number(r.trigger_time));
                if (Number(r.trigger_time) >= dayAgo) { s.day += Number(r.triggered_alerts) || 1; }
            });
            renderAlerts();
            renderFired(rows);
        }, function (msg) {
            stats.failed = msg;
            renderAlerts();
            $fired.empty().append(el('div', 'mcpw-note', 'Trigger history is not available: ' + msg));
        });
    }, function (msg) {
        $alerts.empty().append(el('div', 'mcpw-error', 'Could not load the alerts: ' + msg));
    });
});
