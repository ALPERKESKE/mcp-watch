/*
 * MCP-Watch - the pages under Settings: alerts, mail, lookups.
 *
 * A front end for the app's ordinary Splunk alerts (savedsearches.conf) and
 * its CSV lookups. It keeps no state of its own: it reads and writes them over
 * Splunk's REST API with the rights of the logged-in user, so Splunk decides
 * who may change what. All values are inserted as text, never as HTML.
 * Each part runs only on the page that has its container.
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
    var $lists = $('.mcpw-list');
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

    // Splunk lets an ordinary user run only three searches at a time, so they
    // are started two at a time here.
    var running = 0;
    var waiting = [];

    function search(params) {
        var d = $.Deferred();
        waiting.push(function () {
            request('search/jobs', 'POST', params).then(d.resolve, d.reject).always(function () { running -= 1; nextSearch(); });
        });
        nextSearch();
        return d.promise();
    }

    function nextSearch() {
        while (running < 2 && waiting.length) { running += 1; waiting.shift()(); }
    }

    function runSearch(query, earliest, latest) {
        return search({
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

    // Another page of this app: stays in the same browser tab.
    function pageLink(label, view) {
        return el('a', null, label).attr('href', splunkUtil.make_url('/app/' + APP + '/' + view));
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

    function addresses(value) {
        return $.grep($.map(String(value || '').split(/[,;]/), $.trim), Boolean);
    }

    function hasAddress(list, address) {
        return $.grep(list, function (x) { return x.toLowerCase() === address.toLowerCase(); }).length > 0;
    }

    // Who an alert really mails: addresses count only while its e-mail action is on.
    function mailsTo(alert, field) {
        return $.inArray('email', actionList(alert)) >= 0 ? addresses(alert.content['action.email.' + (field || 'to')]) : [];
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
        var people = $.grep(recipients(), function (r) { return r.kind === 'to'; });
        $bar.append(el('div', 'mcpw-note', people.length ? 'E-mails go to ' + $.map(people, function (r) { return r.address; }).join(', ') + '. ' : 'Nobody gets e-mails yet. ')
            .append(pageLink('Mail settings', 'mcp_mail')));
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
                $info.append(el('div', 'mcpw-note mcpw-warn', 'Stays silent until you list your sensitive indexes. ')
                    .append(pageLink('Lookup settings', 'mcp_lists')));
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

    // Adds or removes addresses on every alert, one alert at a time, so that
    // other recipients and other actions (webhook, ticket, ...) stay as they are.
    function changeRecipients(add, remove, done) {
        $mail.find('button, input').prop('disabled', true);
        var failed = null;
        var ccStopped = false;
        var jobs = $.map(alerts, function (a) {
            var before = mailsTo(a);
            var to = $.grep(before, function (x) { return !hasAddress(remove, x); });
            $.each(add, function (_, x) { if (!hasAddress(to, x)) { to.push(x); } });
            if (to.join(',') === before.join(',')) { return null; }
            var actions = $.grep(actionList(a), function (x) { return x !== 'email'; });
            if (to.length) {
                actions.push('email');
            } else if (mailsTo(a, 'cc').length || mailsTo(a, 'bcc').length) {
                // Splunk does not accept an e-mail action without a main recipient.
                ccStopped = true;
            }
            var d = $.Deferred();
            request(alertPath(a), 'POST', { actions: actions.join(','), 'action.email.to': to.join(',') })
                .then(d.resolve, function (msg) { failed = shortName(a.name) + ': ' + msg; d.resolve(); });
            return d.promise();
        });
        $.when.apply($, jobs).then(loadAlerts).then(function () {
            renderMail(failed ? { text: 'Not everything was saved. ' + failed, error: true } : { text: done + (ccStopped ? ' CC recipients of those alerts get none either, because Splunk needs a main recipient.' : '') });
        }, function (msg) { renderMail({ text: msg, error: true }); });
    }

    // [{ address, kind: to|cc|bcc, count: number of alerts that mail it }]
    function recipients() {
        var byKey = {};
        $.each(alerts, function (_, a) {
            $.each(['to', 'cc', 'bcc'], function (_, kind) {
                $.each(mailsTo(a, kind), function (_, address) {
                    var key = kind + ' ' + address.toLowerCase();
                    (byKey[key] || (byKey[key] = { address: address, kind: kind, count: 0 })).count += 1;
                });
            });
        });
        return $.map(Object.keys(byKey).sort(), function (k) { return byKey[k]; });
    }

    function renderMail(message) {
        var list = recipients();
        var writable = canWrite();
        var allowed = [];
        $mail.empty();

        // Splunk refuses recipients whose domain is not on its allowed list.
        function notAllowed(address) {
            return allowed.length > 0 && $.inArray(address.split('@').pop().toLowerCase(), allowed) < 0;
        }
        function domainHint(list) {
            return list.join(', ') + ': Splunk may only send to ' + allowed.join(', ') + '. Add the domain in the e-mail settings below first.';
        }

        if (!list.length) {
            $mail.append(el('div', 'mcpw-bar', 'Nobody gets e-mails yet.'));
        } else {
            var $body = el('tbody');
            $.each(list, function (_, r) {
                var $address = el('td').append(el('span', 'mcpw-name', r.address), r.kind === 'to' ? '' : ' (' + r.kind + ')');
                var $action = el('td', 'mcpw-nowrap');
                if (writable && r.kind === 'to') {
                    $action.append(button('Remove', function () {
                        changeRecipients([], [r.address], r.address + ' gets no more alerts.');
                    }).attr('aria-label', 'Remove ' + r.address));
                } else if (r.kind !== 'to') {
                    $action.append(el('span', 'mcpw-note', 'Change with Edit on the alert'));
                }
                $body.append(el('tr').attr('data-recipient', r.address).append($address,
                    el('td', null, r.count === alerts.length ? 'All alerts' : r.count + ' of ' + alerts.length + ' alerts'), $action));
            });
            $mail.append(el('table', 'mcpw-table mcpw-recipients').append(el('thead').append(el('tr').append(
                el('th', null, 'Recipient'), el('th', null, 'Gets'), el('th', null, ''))), $body));
        }

        var $msg = el('div', 'mcpw-mail-msg');
        function showMail(m) { $msg.empty().append(el('div', 'mcpw-note ' + (m.error ? 'mcpw-error' : 'mcpw-warn'), m.text)); }
        if (writable) {
            var $input = el('input', 'mcpw-mail-input').attr({ type: 'text', placeholder: 'name@example.com', 'aria-label': 'New recipient' });
            var add = function () {
                var fresh = $.grep($.map($input.val().split(/[,;\s]+/), $.trim), Boolean);
                var bad = $.grep(fresh, function (x) { return !/^[^\s@<>"$]+@[^\s@<>"$]+$/.test(x); });
                if (bad.length) { showMail({ text: 'Not an e-mail address: ' + bad[0], error: true }); return; }
                if (!fresh.length) { showMail({ text: 'Enter an address first.', error: true }); return; }
                var refused = $.grep(fresh, notAllowed);
                if (refused.length) { showMail({ text: domainHint(refused), error: true }); return; }
                changeRecipients(fresh, [], 'Saved. ' + fresh.join(', ') + (fresh.length === 1 ? ' gets' : ' get') + ' every alert that is on.');
            };
            $input.on('keydown', function (e) { if (e.which === 13) { e.preventDefault(); add(); } });
            $mail.append(el('div', 'mcpw-add').append($input, button('Add recipient', add)));
        }
        $mail.append($msg);
        if (message) { showMail(message); }

        var $server = el('div', 'mcpw-note');
        $mail.append(el('div', 'mcpw-note', 'One message per finding, for the alerts that are on. The message names the alert and the account, not the query text.'), $server);
        // Only these fields: the same stanza also holds the mail password.
        request('/servicesNS/nobody/search/configs/conf-alert_actions/email', 'GET', { f: ['mailserver', 'from', 'allowedDomainList'] }).then(function (data) {
            var c = (data.entry && data.entry[0] && data.entry[0].content) || {};
            var settings = link('E-mail settings', '/manager/search/admin/alert_actions/email?action=edit');
            if (!c.mailserver || /^(localhost|127\.0\.0\.1)(:25)?$/.test(c.mailserver)) {
                $server.addClass('mcpw-warn').text('Splunk has no mail server set (it uses localhost), so messages will probably not arrive. ').append(settings);
            } else {
                $server.text('Sent from ' + (c.from || 'splunk') + ' through ' + c.mailserver + '. ').append(settings);
            }
            allowed = $.map(addresses(c.allowedDomainList), function (x) { return x.toLowerCase(); });
            var blocked = $.grep($.map(list, function (r) { return r.address; }), notAllowed);
            if (blocked.length) { $server.before(el('div', 'mcpw-note mcpw-error', domainHint(blocked))); }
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

    // ---- lookups -----------------------------------------------------------

    var LISTS = {
        mcp_sensitive_indexes: {
            help: 'Indexes you want to hear about. Wildcards such as hr_* work. A query by an MCP account that reaches one is rated HIGH and triggers the alert "Sensitive Index Accessed".',
            columns: [{ name: 'index', required: true, suggest: 'indexes' }, { name: 'reason', wide: true }]
        },
        mcp_users: {
            help: 'Splunk accounts your agents use. A custom MCP server is only seen if its account is listed here. For the official Splunk MCP Server, an account missing here triggers "Unlisted MCP Account".',
            columns: [{ name: 'user', required: true, suggest: 'users' }, { name: 'role' }, { name: 'description', wide: true }]
        },
        mcp_tool_denied: {
            help: 'Tools an account should not use. MCP-Watch does not block them; the Access page shows when one was used anyway.',
            columns: [{ name: 'user', required: true, suggest: 'users' }, { name: 'tool', required: true, suggest: 'tools' }]
        },
        mcp_user_agents: {
            help: 'Programs to recognise as MCP clients by the user-agent they send. Use * as a wildcard.',
            columns: [{ name: 'useragent_pattern', required: true }, { name: 'client_label', required: true, wide: true }]
        },
        mcp_excluded_users: {
            help: 'Accounts that are not agents. Scope "all" hides the account from every page and alert; "capability" only leaves it out of the accounts that could use MCP. Never list an agent account with "all".',
            columns: [{ name: 'user', required: true, suggest: 'users' }, { name: 'scope', required: true, options: ['all', 'capability'] }, { name: 'reason', wide: true }]
        }
    };
    var MAX_ROWS = 500;
    var ROW_SEP = '\u241E';
    var CELL_SEP = '\u241F';
    var dirty = {};

    // Resolves to { fields: [...], rows: [...] }; the blank row that keeps an
    // empty file's header is left out.
    function readList(name) {
        return search({
            search: '| inputlookup ' + name, exec_mode: 'oneshot', output_mode: 'json', count: MAX_ROWS + 1, earliest_time: '-1m', latest_time: 'now'
        }).then(function (data) {
            var fatal = $.grep(data.messages || [], function (m) { return m.type === 'FATAL' || m.type === 'ERROR'; });
            if (fatal.length) { return $.Deferred().reject(fatal[0].text); }
            var fields = $.map(LISTS[name].columns, function (c) { return c.name; });
            $.each(data.fields || [], function (_, f) {
                // Columns somebody added are shown and kept as well.
                if (f.name.charAt(0) !== '_' && $.inArray(f.name, fields) < 0) { fields.push(f.name); }
            });
            var rows = $.map(data.results || [], function (r) {
                var row = {};
                $.each(fields, function (_, f) { row[f] = r[f] === undefined || r[f] === null ? '' : String(r[f]); });
                return isBlank(row) ? null : row;
            });
            return { fields: fields, rows: rows };
        });
    }

    function isBlank(row) {
        return $.grep(Object.keys(row), function (f) { return $.trim(row[f]) !== ''; }).length === 0;
    }

    function writeList(name, fields, rows) {
        var cells = $.map(rows.length ? rows : [{}], function (row) {
            // "=" in front keeps empty cells from getting lost in split().
            return $.map(fields, function (f) { return '=' + (row[f] || ''); }).join(CELL_SEP);
        }).join(ROW_SEP);
        var literal = '"' + cells.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
        var columns = $.map(fields, function (f, i) { return f + '=substr(mvindex(mcpw_cells,' + i + '),2)'; });
        return runSearch('| makeresults | eval mcpw_row=split(' + literal + ',"' + ROW_SEP + '") | mvexpand mcpw_row' +
            ' | eval mcpw_cells=split(mcpw_row,"' + CELL_SEP + '") | eval ' + columns.join(', ') +
            ' | table ' + fields.join(' ') + ' | outputlookup ' + name, '-1m');
    }

    function loadSuggestions() {
        var sources = {
            indexes: ['| eventcount summarize=false index=* index=_* | dedup index | sort index | table index', 'index'],
            tools: ['| inputlookup mcp_tool_catalog | sort tool | table tool', 'tool'],
            users: ['| rest splunk_server=local /services/authentication/users | sort title | table title', 'title']
        };
        $.each(sources, function (key, source) {
            runSearch(source[0], '-1m').then(function (rows) {
                var $data = el('datalist').attr('id', 'mcpw-suggest-' + key);
                $.each(rows, function (_, r) { $data.append(el('option').attr('value', r[source[1]])); });
                $('body').append($data);
            });
        });
    }

    function startList($box) {
        var name = $box.attr('data-list');
        var spec = LISTS[name];
        var writable = false;
        var saved = null;

        function fail(msg) {
            $box.empty().append(el('div', 'mcpw-note', spec.help), el('div', 'mcpw-error', 'Could not load the list: ' + msg));
        }

        function load(message) {
            return readList(name).then(function (list) { saved = list; render(list.rows, message); }, fail);
        }

        function render(rows, message) {
            dirty[name] = false;
            var tooLong = rows.length > MAX_ROWS;
            var editable = writable && !tooLong && $.grep(saved.fields, function (f) { return !/^[A-Za-z]\w*$/.test(f); }).length === 0;
            var $body = el('tbody');
            var $msg = el('div', 'mcpw-list-msg');
            var $save, $undo;

            function show(m) { $msg.empty().append(el('div', 'mcpw-note ' + (m.error ? 'mcpw-error' : 'mcpw-warn'), m.text)); }
            function changed() { dirty[name] = true; $save.prop('disabled', false); $undo.prop('disabled', false); $msg.empty(); }

            function addRow(row) {
                var $tr = el('tr');
                $.each(saved.fields, function (_, f) {
                    var column = $.grep(spec.columns, function (c) { return c.name === f; })[0] || { name: f };
                    var value = row[f] || '';
                    if (!editable) { $tr.append(el('td', null, value)); return; }
                    var $in;
                    if (column.options) {
                        $in = el('select');
                        $.each($.inArray(value, column.options) < 0 ? [value].concat(column.options) : column.options, function (_, o) {
                            $in.append(el('option', null, o).attr('value', o));
                        });
                        $in.val(value);
                    } else {
                        $in = el('input').attr('type', 'text').val(value);
                        if (column.suggest) { $in.attr('list', 'mcpw-suggest-' + column.suggest); }
                    }
                    $in.addClass(column.wide ? 'mcpw-cell mcpw-wide' : 'mcpw-cell').attr({ 'data-field': f, 'aria-label': f }).on('input change', changed);
                    $tr.append(el('td').append($in));
                });
                if (editable) {
                    $tr.append(el('td', 'mcpw-nowrap').append(button('Remove', function () { $tr.remove(); changed(); })));
                }
                $body.append($tr);
                return $tr;
            }

            function collect() {
                return $.map($body.children('tr').get(), function (tr) {
                    var row = {};
                    $(tr).find('.mcpw-cell').each(function () { row[$(this).attr('data-field')] = $.trim($(this).val() || ''); });
                    return isBlank(row) ? null : row;
                });
            }

            function problem(list) {
                for (var i = 0; i < list.length; i += 1) {
                    for (var j = 0; j < saved.fields.length; j += 1) {
                        var f = saved.fields[j];
                        var column = $.grep(spec.columns, function (c) { return c.name === f; })[0] || {};
                        if (column.required && !list[i][f]) { return 'Row ' + (i + 1) + ': "' + f + '" is empty.'; }
                        if (/[`\u241E\u241F\u0000-\u001F]/.test(list[i][f])) { return 'Row ' + (i + 1) + ': "' + f + '" contains a character that cannot be saved (backtick, tab or line break).'; }
                    }
                }
                return list.length > MAX_ROWS ? 'More than ' + MAX_ROWS + ' rows. Use a CSV file for a list this long.' : null;
            }

            function save() {
                var list = collect();
                var wrong = problem(list);
                if (wrong) { show({ text: wrong, error: true }); return; }
                $box.find('button, input, select').prop('disabled', true);
                show({ text: 'Saving...' });
                var back = function (msg) { $box.find('button, input, select').prop('disabled', false); show({ text: msg, error: true }); };
                readList(name).then(function (now) {
                    if (JSON.stringify(now) !== JSON.stringify(saved)) {
                        back('Not saved: someone else changed this list in the meantime. "Discard changes" loads the current list.');
                        return;
                    }
                    writeList(name, saved.fields, list).then(function () { return readList(name); }).then(function (after) {
                        if (JSON.stringify(after.rows) !== JSON.stringify(list)) {
                            back('Splunk did not store the list as entered. Please check it under Lookup table files.');
                            return;
                        }
                        saved = after;
                        render(after.rows, { text: 'Saved. ' + plural(list.length, 'entry').replace('entrys', 'entries') + '.' });
                    }).then(null, back);
                }, back);
            }

            $box.empty().append(el('div', 'mcpw-note mcpw-bar', spec.help));
            var $head = el('tr');
            $.each(saved.fields, function (_, f) { $head.append(el('th', null, f)); });
            if (editable) { $head.append(el('th')); }
            $.each(tooLong ? rows.slice(0, 20) : rows, function (_, r) { addRow(r); });
            if (rows.length || editable) { $box.append(el('table', 'mcpw-table').append(el('thead').append($head), $body)); }
            if (!rows.length) { $box.append(el('div', 'mcpw-note mcpw-empty', 'The list is empty.')); }

            if (editable) {
                $save = button('Save', save).addClass('btn-primary').prop('disabled', true);
                $undo = button('Discard changes', function () { load(); }).prop('disabled', true);
                $box.append(el('div', 'mcpw-list-buttons').append(button('Add row', function () {
                    $box.find('.mcpw-empty').remove();
                    addRow({}).find('.mcpw-cell').first().focus();
                    changed();
                }), ' ', $save, ' ', $undo));
            } else if (tooLong) {
                $box.append(el('div', 'mcpw-note', 'More than ' + MAX_ROWS + ' rows, only the first 20 are shown. ').append(link('Lookup table files', '/manager/' + APP + '/data/lookup-table-files')));
            } else if (!writable) {
                $box.append(el('div', 'mcpw-note', 'Only administrators can change this list.'));
            } else {
                $box.append(el('div', 'mcpw-note', 'This list has column names that cannot be edited here. ').append(link('Lookup table files', '/manager/' + APP + '/data/lookup-table-files')));
            }
            $box.append($msg);
            if (message) { show(message); }
        }

        // Reading first makes Splunk create the .csv from its shipped default.
        readList(name).then(function (list) {
            saved = list;
            return request('data/lookup-table-files/' + name + '.csv', 'GET', {}).then(function (data) {
                writable = !!(data.entry && data.entry[0] && data.entry[0].acl && data.entry[0].acl.can_write);
            }, function () { return $.Deferred().resolve(); });
        }).then(function () { render(saved.rows); }, fail);
    }

    // ---- start -------------------------------------------------------------

    if ($lists.length) {
        $lists.each(function () { startList($(this)); });
        loadSuggestions();
        $(window).on('beforeunload', function () {
            if ($.grep(Object.keys(dirty), function (k) { return dirty[k]; }).length) { return 'There are unsaved changes.'; }
        });
    }

    if ($mail.length || $alerts.length) {
        loadAlerts().then(function () {
            if ($mail.length) { renderMail(); }
            if ($alerts.length) { startAlerts(); }
        }, function (msg) {
            $mail.add($alerts).empty().append(el('div', 'mcpw-error', 'Could not load the alerts: ' + msg));
        });
    }

    function startAlerts() {
        renderAlerts();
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
    }
});
