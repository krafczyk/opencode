#!/usr/bin/env python3
"""Installed U8 native proof through the production MkChad lifecycle/Java TLS.

Requires an exact installed executable/hash, read-only MkChad checkout and receipt.
Creates a short exclusive U8 root, clean startup roots, private synthetic transport,
deterministic loopback provider and public native plugin controls. No source Core
imports, downloads, native daemon discovery or live-state fallback. Every operation
is bounded. Finally releases task gates, stops the managed owner, closes the provider
and cleans only retained pidfds; all evidence and partial failures remain on disk.
"""
import argparse
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import subprocess
import tempfile
import threading
import time
import urllib.parse

TASK = Path('/data1/matthew/mkchad-v1-v2/u8')
FIXTURES = Path(__file__).resolve().parents[2] / 'packages/cli/test/fixtures/mkchad-v2'


def assert_interrupt(value):
    """Require the exact accepted native interrupt response; reject no-op HTTP 200."""
    assert value == {'interrupted': True}, f'interrupt not accepted: {value!r}'


def assert_cancelled(receipt, before, after):
    """Require cancelled exact settlement and no child provider continuation."""
    assert receipt['state'] == 'settled' and receipt['info']['status'] == 'cancelled', receipt
    assert before == after, 'cancelled child automatically continued provider work'


def assert_refusal(rows, parent, label, diagnostic, messages):
    """Return exact native prepare/refusal events or fail their identity/diagnostic guard."""
    def exact(tool, id):
        return [row['value'] for row in rows if row['kind'] == 'tool-result' and
                row['value']['sessionID'] == parent and row['value']['tool'] == tool and row['value']['id'] == id]
    prepare = exact('ce_task_prepare', label + '-prepare')
    assert len(prepare) == 1 and prepare[0]['status'] == 'completed', f'prepare not successful: {prepare!r}'
    failures = exact('ce_task', label + '-call')
    assert len(failures) == 1 and failures[0]['status'] == 'error', f'exact refusal missing: {failures!r}'
    native = [part for message in messages if message['id'] == failures[0]['messageID'] and message['type'] == 'assistant'
              for part in message.get('content', []) if part.get('type') == 'tool' and
              part['name'] == 'ce_task' and part['id'] == label + '-call']
    assert len(native) == 1 and native[0]['state']['status'] == 'error', f'exact projected refusal missing: {native!r}'
    assert diagnostic in native[0]['state']['error']['message'], f'wrong native refusal: {native!r}'
    return {'prepare': prepare[0], 'refusal': failures[0], 'projectedRefusal': native[0]}


def completed_answer(values, text):
    """Return the exact completed non-error assistant matching text, otherwise None."""
    return next((message for message in values if message['type'] == 'assistant' and
                 message.get('time', {}).get('completed') is not None and not message.get('error') and
                 any(part.get('text') == text for part in message.get('content', []))), None)


def assert_serving(receipt, assistant, delivery):
    """Require the retained completed assistant's exact native child delivery/model evidence."""
    expected = {'assistantMessageID': assistant['id'], 'model': assistant['model'],
                'delivery': {'epoch': delivery['epoch'], 'generation': delivery['generation']},
                'evidence': 'native-assistant', 'physicalProvider': 'unverified',
                'variant': 'host-observed' if assistant['model'].get('variant') is not None else 'unverified'}
    assert expected in receipt['serving'], f'exact final assistant serving missing: {expected!r}; {receipt!r}'


def assert_known(receipt, observed, reconciled):
    """Require an unacknowledged exact settled receipt immediately before process restart."""
    assert receipt['state'] == 'settled' and observed == receipt and reconciled == receipt, 'restart receipt not known settled'


def main():
    """Run named native cases, retain identities/results and require exact cleanup."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--native', type=Path, required=True)
    parser.add_argument('--sha256', required=True)
    parser.add_argument('--mkchad', type=Path, required=True)
    parser.add_argument('--receipt', type=Path, required=True)
    parser.add_argument('--negative-control', choices=('no-op-interrupt', 'release-write'),
                        help='Task-only fault injection; always fails qualification and records exact teardown.')
    args = parser.parse_args()
    def deadline(_signal, _frame):
        raise TimeoutError('U8 installed proof overall 180s deadline')
    signal.signal(signal.SIGALRM, deadline)
    signal.alarm(180)
    assert args.native.is_absolute() and str(args.native).startswith(str(TASK) + '/')
    assert hashlib.sha256(args.native.read_bytes()).hexdigest() == args.sha256
    root = Path(tempfile.mkdtemp(prefix='t-', dir=TASK))
    os.chmod(root, 0o700)
    print('installed managed-TLS runtime:', root, flush=True)
    env = {'PATH': str(args.native.parent) + ':/usr/sbin:/usr/bin:/bin', 'LANG': 'C.UTF-8',
           'TERM': 'xterm-256color', 'SHELL': '/bin/sh', 'PYTHONDONTWRITEBYTECODE': '1'}
    for key, suffix in {
        'HOME': 'h', 'OPENCODE_TEST_HOME': 'h', 'XDG_CONFIG_HOME': 'c', 'XDG_DATA_HOME': 'd',
        'XDG_STATE_HOME': 's', 'XDG_CACHE_HOME': 'cache', 'XDG_RUNTIME_DIR': 'r',
        'XDG_CONFIG_DIRS': 'cd', 'XDG_DATA_DIRS': 'dd', 'TMPDIR': 't', 'TMP': 't', 'TEMP': 't',
        'BUN_INSTALL': 'bun', 'BUN_INSTALL_CACHE_DIR': 'cache/bun',
        'BUN_RUNTIME_TRANSPILER_CACHE_PATH': 'cache/transpiler', 'npm_config_cache': 'cache/npm',
        'OPENCODE_CONFIG_DIR': 'c/opencode',
    }.items():
        directory = root / suffix
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        env[key] = str(directory)
    for key in ('npm_config_userconfig', 'npm_config_globalconfig'):
        file = root / 'c' / key
        file.touch(mode=0o600)
        env[key] = str(file)
    env.update({
        'npm_config_prefix': str(root / 'bun'), 'OPENCODE_DB': str(root / 'd/fixture.db'),
        'OPENCODE_PASSWORD': secrets.token_urlsafe(32), 'OPENCODE_DISABLE_MODELS_FETCH': '1',
        'OPENCODE_MODELS_PATH': str(root / 'models.json'), 'OPENCODE_DISABLE_AUTOUPDATE': '1',
        'OPENCODE_CONFIG_PROJECT_DISABLE': '1', 'OPENCODE_DISABLE_FILEWATCHER': '1', 'OPENCODE_DISABLE_FFF': '1',
        'LUA_PATH': str(args.mkchad / 'lua/?.lua') + ';;',
    })
    project = root / 'p'
    project.mkdir(mode=0o700)
    (root / 'models.json').write_text('{}\n')
    (root / 'c/mkchad').mkdir(mode=0o700)
    (root / 'c/mkchad/opencode-server.json').write_text('{"tls_proxy":true}\n')
    (root / 'c/mkchad/opencode-server.json').chmod(0o600)
    (root / 'plugin').mkdir(mode=0o700)
    (root / 'plugin/package.json').write_text('{"name":"u8-installed-fixture","type":"module","exports":{".":"./index.js"}}\n')
    (root / 'plugin/index.js').write_text((FIXTURES / 'u8-plugin.js').read_text().replace('__U8_ROOT__', str(root)))
    (root / 'finalizer-plugin').mkdir(mode=0o700)
    (root / 'finalizer-plugin/package.json').write_text('{"name":"u8-native-finalizer","type":"module","exports":{".":"./index.js"}}\n')
    (root / 'finalizer-plugin/index.js').write_text((FIXTURES / 'u8-finalizer.js').read_text())
    (project / 'file with spaces.txt').write_text('U8 resolved reference bytes')
    (project / 'folder').mkdir()
    (project / 'folder/nested.txt').write_text('nested fixture')
    proof = {'installedIdentity': json.loads(args.receipt.read_text()), 'runtimeRoot': str(root), 'cases': []}
    proof['negativeControl'] = args.negative_control
    proof['isolation'] = {key: value for key, value in env.items() if key != 'OPENCODE_PASSWORD'}
    proof['isolation']['authentication'] = 'fresh synthetic password, fixed username opencode; curl config stdin only'
    proof['managedSource'] = {'checkout': str(args.mkchad),
        'commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=args.mkchad).decode().strip(),
        'files': {name: hashlib.sha256((args.mkchad / name).read_bytes()).hexdigest() for name in (
            'lua/configs/opencode.lua', 'lua/mkchad/opencode/lifecycle.lua', 'java/MkChadTlsProxy.java',
            'scripts/opencode_pidfd_signal.py', 'tests/opencode_v2_process_tree_spec.py')}}
    proof['managedCommands'] = []
    plans, requests, provider_errors = {}, [], []
    lock = threading.Lock()
    held = threading.Event()
    provider_release = threading.Event()
    state = None
    tracked = {}
    stop_monitor = threading.Event()
    release_gates = []

    def save():
        encoded = json.dumps(proof, indent=2)
        assert env['OPENCODE_PASSWORD'] not in encoded
        (root / 'proof.json').write_text(encoded + '\n')

    def case(name, value):
        proof['cases'].append({'name': name, 'passed': True, 'evidence': value})
        save()

    def poll(read, predicate, label, seconds=12):
        deadline = time.monotonic() + seconds
        value = None
        while time.monotonic() < deadline:
            value = read()
            if predicate(value):
                return value
            time.sleep(.02)
        raise AssertionError(f'{label} deadline: {value!r}')

    class Provider(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_POST(self):
            try:
                assert self.path == '/v1/chat/completions'
                assert self.headers.get('Authorization') == 'Bearer mkchad-synthetic-provider-key'
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                session = self.headers.get('x-u8-session')
                with lock:
                    requests.append({'sessionID': session, 'body': body})
                    (root / 'provider-requests.json').write_text(json.dumps(requests, indent=2) + '\n')
                    if session not in plans and 'U8 child depth' in json.dumps(body['messages']):
                        plans[session] = [
                            {'tool': 'ce_task', 'id': 'nested-native-depth', 'input': {'agent': 'general', 'description': 'nested', 'prompt': 'must not dispatch'}},
                            {'text': 'U8 native depth refused'},
                        ]
                    if session not in plans and 'U8 NESTED OUTER ' in json.dumps(body['messages']):
                        text = next(message['content'] for message in body['messages'] if message.get('role') == 'user' and
                                    isinstance(message.get('content'), str) and 'U8 NESTED OUTER ' in message['content'])
                        gate, mode = text.split('U8 NESTED OUTER ', 1)[1].split()[:2]
                        plans[session] = [
                            {'tool': 'ce_task_prepare', 'id': 'nested-prepare-' + mode, 'input': {}},
                            {'tool': 'ce_task', 'id': 'nested-call-' + mode, 'input': {'agent': 'general',
                             'description': 'tracked nested ' + mode, 'prompt': 'U8 NESTED LEAF ' + gate,
                             'background': mode == 'background'}},
                            {'text': 'U8 outer final before nested closure ' + mode},
                        ]
                    if session not in plans and 'U8 REAL BACKGROUND' in json.dumps(body['messages']):
                        plans[session] = [
                            {'tool': 'shell', 'id': 'actual-native-background-shell',
                             'input': {'command': 'python3 held.py', 'background': True, 'timeout': 40000}},
                            {'text': 'U8 child final while process live'},
                        ]
                    if session not in plans and 'U8 HELD FINALIZER' in json.dumps(body['messages']):
                        plans[session] = [
                            {'tool': 'shell', 'id': 'actual-finalizer-shell', 'input': {'command': 'pwd > finalizer-cwd', 'timeout': 2000}},
                            {'text': 'U8 after real finalizer closure'},
                        ]
                    if session not in plans and 'U8 child sibling-' in json.dumps(body['messages']):
                        command = "python3 -c 'import json,os; print(json.dumps({k:os.environ.get(k) for k in [\"PATH\",\"CE_SCRATCH\",\"U8_INHERITED\"]}|{\"cwd\":os.getcwd()}))' > native-env.json"
                        plans[session] = [{'tool': 'shell', 'id': 'sibling-shell', 'input': {'command': command, 'timeout': 2000}}, {'text': 'U8 sibling shell completed'}]
                    queue = plans.setdefault(session, [])
                    step = queue.pop(0) if queue else {'text': 'U8 native notification final'}
                if step.get('hold'):
                    held.set()
                    assert provider_release.wait(15), 'provider gate deadline'
                base = {'id': 'chatcmpl-u8', 'created': 1, 'model': body['model'], 'object': 'chat.completion.chunk'}
                if 'tool' in step:
                    assert step['tool'] in [tool['function']['name'] for tool in body.get('tools', [])], 'tool not advertised'
                    delta = {'role': 'assistant', 'tool_calls': [{'index': 0, 'id': step['id'], 'type': 'function',
                        'function': {'name': step['tool'], 'arguments': json.dumps(step['input'])}}]}
                    finish = 'tool_calls'
                else:
                    delta, finish = {'role': 'assistant', 'content': step['text']}, 'stop'
                frames = [{**base, 'choices': [{'index': 0, 'delta': delta, 'finish_reason': None}]},
                          {**base, 'choices': [{'index': 0, 'delta': {}, 'finish_reason': finish}],
                           'usage': {'prompt_tokens': 20, 'completion_tokens': 10, 'total_tokens': 30}}]
                payload = ''.join('data: ' + json.dumps(frame) + '\n\n' for frame in frames) + 'data: [DONE]\n\n'
                self.send_response(200)
                self.send_header('Content-Type', 'text/event-stream')
                self.end_headers()
                self.wfile.write(payload.encode())
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception as error:
                provider_errors.append(str(error))
                self.send_error(500)

    provider = ThreadingHTTPServer(('127.0.0.1', 0), Provider)
    provider.daemon_threads = True
    threading.Thread(target=provider.serve_forever, daemon=True).start()
    model = {'name': 'U8 deterministic model', 'capabilities': {'tools': True, 'input': ['text'], 'output': ['text']},
             'limit': {'context': 65536, 'output': 4096}, 'variants': [{'id': 'v', 'settings': {}}]}
    config = {'model': {'providerID': 'fixture', 'model': 'chat'}, 'update': 'disable', 'share': 'disabled',
              'snapshots': False, 'plugins': [str(root / 'plugin'), str(root / 'finalizer-plugin')],
              'permissions': [{'action': '*', 'resource': '*', 'effect': 'allow'}],
              'agents': {'reviewer': {'mode': 'subagent', 'model': {'providerID': 'fixture', 'model': 'worker'}}},
              'providers': {'fixture': {'package': '@opencode/ai/providers/openai/chat',
                  'settings': {'baseURL': f'http://127.0.0.1:{provider.server_port}/v1', 'apiKey': 'mkchad-synthetic-provider-key'},
                  'models': {name: model for name in ('chat', 'worker', 'alternate')}}}}
    (root / 'c/opencode/opencode.json').write_text(json.dumps(config) + '\n')

    spec = importlib.util.spec_from_file_location('u8_process_capture', args.mkchad / 'tests/opencode_v2_process_tree_spec.py')
    capture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(capture)

    def monitor():
        while not stop_monitor.wait(.01):
            file = root / 's/mkchad/opencode' / socket.gethostname() / 'state.json'
            try:
                if not file.exists():
                    file = file.with_name('pending.json')
                capture.capture_state_processes(json.loads(file.read_text()), tracked)
            except (OSError, ValueError):
                pass

    watcher = threading.Thread(target=monitor, daemon=True)
    watcher.start()

    def manager(action):
        command = ['/usr/sbin/nvim', '--headless', '-u', 'NONE', '-l', str(FIXTURES / 'u8-manager.lua'),
                   str(args.mkchad / 'lua/configs/opencode.lua'), str(root), action]
        result = subprocess.run(command, cwd=project, env=env, capture_output=True, timeout=45)
        label = action + '-' + str(len(proof['managedCommands']))
        (root / (label + '-stdout')).write_bytes(result.stdout)
        (root / (label + '-stderr')).write_bytes(result.stderr)
        value = json.loads((root / (action + '.json')).read_text())
        (root / (label + '.json')).write_text(json.dumps(value, indent=2) + '\n')
        proof['managedCommands'].append({'argv': command, 'cwd': str(project), 'exit': result.returncode, 'evidence': label + '.json'})
        assert result.returncode == 0, result.stderr.decode(errors='replace')
        return value

    def api(route, body=None, method=None, expected=200, anonymous=False, raw=False):
        auth = '' if anonymous else 'user = "opencode:' + env['OPENCODE_PASSWORD'] + '"\n'
        stdin = 'cacert = "' + state['ca_path'] + '"\n' + auth
        command = ['/usr/sbin/curl', '--silent', '--show-error', '--max-time', '15', '--max-filesize', '4194304',
                   '--config', '-', '--write-out', '\n%{http_code}', '-X', method or ('POST' if body is not None else 'GET')]
        if body is not None:
            stdin += 'header = "Content-Type: application/json"\ndata-binary = "' + json.dumps(body).replace('\\', '\\\\').replace('"', '\\"') + '"\n'
        command.append(state['url'] + route)
        result = subprocess.run(command, input=stdin.encode(), env=env, capture_output=True, timeout=17)
        assert result.returncode == 0, result.stderr.decode()
        content, status = result.stdout.rsplit(b'\n', 1)
        assert int(status) == expected, f'{route} HTTP {status!r}: {content[:2048]!r}'
        return content if raw else json.loads(content) if content else None

    def control(action, directory=project, **input):
        key = hashlib.sha256(str(directory).encode()).hexdigest()[:8]
        file = root / 'activations' / (key + '.json')
        poll(file.exists, bool, 'installed plugin activation')
        def ready():
            unix = json.loads(file.read_text())['socket']
            result = subprocess.run(['/usr/sbin/curl', '--silent', '--max-time', '1', '--unix-socket', unix,
                '--data-binary', '{"action":"ready"}', 'http://localhost/'], env=env, capture_output=True, timeout=2)
            return unix if result.returncode == 0 and result.stdout == b'{"ready":true}' else None
        unix = poll(ready, bool, 'installed plugin control readiness')
        result = subprocess.run(['/usr/sbin/curl', '--silent', '--show-error', '--max-time', '10',
            '--unix-socket', unix, '--data-binary', '@-', 'http://localhost/'],
            input=json.dumps({'action': action, **input}).encode(), env=env, capture_output=True, timeout=12)
        assert result.returncode == 0, result.stderr.decode()
        value = json.loads(result.stdout)
        assert not isinstance(value, dict) or 'error' not in value, value
        return value

    def create(title, **input):
        return api('/api/session', {'title': title, 'location': {'directory': str(project)}, **input})['data']['id']

    def context(session):
        return api('/api/session/' + session + '/context')['data']

    def prompt(session, text, **input):
        return api('/api/session/' + session + '/prompt', {'text': text, 'metadata': {}, **input})['data']

    def tool(name, id, input):
        return {'tool': name, 'id': id, 'input': input}

    def observed():
        file = root / 'observations.jsonl'
        return [json.loads(line) for line in file.read_text().splitlines()] if file.exists() else []

    def settled(correlation):
        return poll(lambda: control('reconcile', correlation=correlation), lambda value: value['state'] == 'settled', 'exact settlement')

    def run_child(label, agent='reviewer', selector=None, codemode=False, denied=False, child_options=None, background=False, diagnostic=None, rules=None, parent_override=None, retain=False):
        parent = parent_override or create(label, model={'providerID': 'fixture', 'id': 'alternate'},
                        permissions=[{'action': '*', 'resource': '*', 'effect': 'allow'}] +
                        ([{'action': 'subagent', 'resource': 'reviewer', 'effect': 'deny'}] if denied else []) + (rules or []))
        # Resolve the actual Location/plugin before binding trusted fixture data.
        api('/api/plugin?location%5Bdirectory%5D=' + urllib.parse.quote(str(project), safe=''))
        settings = {'requestID': 'u8-' + label, 'child': child_options}
        if label == 'lost-native-result':
            settings['loseResponse'] = True
        if label.startswith('depth'):
            settings.pop('requestID')
        control('bind', settings=settings, codemode=codemode)
        input = {'agent': agent, 'description': label, 'prompt': 'U8 child ' + label,
                 'origin': 'forged-direct', 'parentSessionID': 'ses_forged', 'background': background}
        if selector:
            input['model'] = selector
        if agent is None:
            input.pop('agent')
        if label == 'references':
            input['prompt'] = 'Inspect @"file with spaces.txt" @folder @reviewer @unknown'
        steps = [tool('ce_task_prepare', label + '-prepare', {}), tool('ce_task', label + '-call', input), {'text': 'U8 parent final ' + label}]
        if codemode:
            steps = [tool('execute', label + '-code', {'code': 'await tools.ce_task_prepare({}); return await tools.ce_task(' + json.dumps(input) + ');'}), {'text': 'U8 parent code final'}]
        with lock:
            plans[parent] = steps
        prompt(parent, 'U8 DIRECT ' + label, request={'id': 'strict-' + label})
        if diagnostic:
            poll(lambda: context(parent), lambda values: any(m['type'] == 'assistant' and m.get('time', {}).get('completed') for m in values) and len([r for r in requests if r['sessionID'] == parent]) >= len(steps), 'native refusal completion')
            children = api('/api/session?parentID=' + parent)['data']
            assert children == [], children
            refusal = assert_refusal(observed(), parent, label, diagnostic, context(parent))
            case(label, {**refusal, 'children': children, 'diagnostic': diagnostic})
            return parent, None
        call_id = label + '-code' if codemode else label + '-call'
        correlation = poll(lambda: control('correlations'), lambda values: any(c['parentSessionID'] == parent and c['toolCallID'] == call_id for c in values), 'native binding')
        correlation = next(c for c in correlation if c['parentSessionID'] == parent and c['toolCallID'] == call_id)
        receipt = settled(correlation)
        api('/api/experimental/session/' + parent + '/wait', {}, expected=204)
        assert receipt['serving'], receipt
        expected = 'chat' if selector else 'alternate' if agent == 'general' else 'worker'
        assert all(s['model']['id'] == expected for s in receipt['serving']), receipt
        assert all(s['physicalProvider'] == 'unverified' for s in receipt['serving'])
        if selector and '#v' in selector:
            assert all(s['model'].get('variant') == 'v' and s['variant'] == 'host-observed' for s in receipt['serving'])
        assert receipt['reference']['toolCallID'] == (label + '-code' if codemode else label + '-call')
        child = receipt['reference']['childSessionID']
        user = next(m for m in context(child) if m['type'] == 'user')
        child_delivery = control('delivery', sessionID=child)
        assert child_delivery['direct']['generation'] == 0, child_delivery
        if label == 'references':
            assert len(user['files']) == 3 and [agent['name'] for agent in user['agents']] == ['reviewer'], user
            assert [base64.b64decode(f['data']).decode() for f in user['files']] == ['attached', 'U8 resolved reference bytes', 'nested.txt'], user
            child_requests = [r for r in requests if r['sessionID'] == child]
            assert 'U8 resolved reference bytes' in json.dumps(child_requests)
        if label.startswith('depth'):
            assert api('/api/session?parentID=' + child)['data'] == []
            assert any(row['kind'] == 'tool-result' and row['value']['sessionID'] == child and
                       'depth limit reached' in row['value'].get('error', {}).get('message', '') for row in observed()), observed()[-5:]
        if label == 'lost-native-result':
            assert any(row['kind'] == 'discarded-native-result' and row['value']['sessionID'] == parent for row in observed())
            assert len(api('/api/session?parentID=' + parent)['data']) == 1
        permissions = [row['value'] for row in observed() if row['kind'] == 'permission' and row['value']['sessionID'] == parent and row['value']['action'] == 'subagent']
        assert any(event['source'] == {'type': 'tool', 'messageID': correlation['messageID'], 'id': correlation['toolCallID']} for event in permissions), permissions
        progress = [row['kind'] for row in observed() if row['value'].get('id') == correlation['toolCallID'] and row['kind'].startswith('progress-')]
        assert progress == ['progress-before', 'progress-after'], progress
        rows = observed()
        after = next(index for index, row in enumerate(rows) if row['kind'] == 'progress-after' and row['value']['id'] == correlation['toolCallID'])
        preparation = next(index for index, row in enumerate(rows) if row['kind'] == 'preparation' and row['value']['sessionID'] == child)
        assert after < preparation, 'native child admitted before awaited progress'
        before = len(requests)
        assert control('observe', reference={**receipt['reference'], 'inputMessageID': 'msg_wrong'}) == {'state': 'unknown'}
        if not retain:
            assert control('retire', reference=receipt['reference']) == {'state': 'retired'}
            assert control('observe', reference=receipt['reference']) == {'state': 'unknown'}
        assert len(requests) == before, 'observation or retirement dispatched work'
        case(label, {'receipt': receipt, 'childInput': user, 'providerRequests': len([r for r in requests if r['sessionID'] == child])})
        return (correlation, receipt) if retain else (parent, child)

    failed = None
    try:
        start = manager('start')
        state = start['state']
        assert state['transport'] == 'tls-proxy' and state['url'].startswith('https://')
        assert state['backend']['executable'] == str(args.native.resolve())
        info = api('/api/info')
        assert info['pid'] == state['backend']['pid'] and info['version'] == '2.0.26-mkchad.0'
        assert info['paths']['tmp'].startswith(str(root) + '/')
        api('/api/info', anonymous=True, expected=401)
        html = api('/', raw=True).decode()
        import re
        script = re.search(r'src="([^"]+\.js)"', html).group(1)
        assert len(api(script, raw=True)) > 1000
        case('managed-tls-identity-auth-web', {'info': info, 'state': state, 'script': script, 'caValidated': True})
        run_child('default-reviewer')
        run_child('general-inherited', agent='general')
        run_child('explicit-variant', selector='fixture/chat#v')
        run_child('codemode', codemode=True)
        run_child('permission-denied', denied=True, diagnostic='Permission denied: subagent')
        run_child('unknown-agent', agent='missing', diagnostic='Unknown agent: missing')
        run_child('primary-agent', agent='build', diagnostic='Agent build cannot run as a subagent')
        run_child('missing-agent', agent=None, diagnostic='agent: Missing key')
        run_child('invalid-model', selector='fixture/not-available', diagnostic='Model "fixture/not-available" is not available')
        run_child('invalid-variant', selector='fixture/chat#not-available', diagnostic='Variant "not-available" is not available for "fixture/chat"')
        run_child('depth')
        run_child('references', child_options={'resolveReferences': True, 'files': [{'uri': 'data:text/plain;base64,YXR0YWNoZWQ=', 'name': 'inline'}]})
        run_child('normalized-denied-attachment', diagnostic='Permission denied: read',
                  child_options={'files': [{'uri': (project / 'file with spaces.txt').as_uri().replace('file:', 'FiLe:')}]},
                  rules=[{'action': 'read', 'resource': 'file with spaces.txt', 'effect': 'deny'}])
        run_child('lost-native-result')
        # Temporarily enable the supported depth-2 fixture, then restore and reprove
        # the ordinary default-depth refusal before any remaining cases.
        config['experimental'] = {'subagent_depth': 2}
        (root / 'c/opencode/opencode.json').write_text(json.dumps(config) + '\n')
        api('/api/location/reload', {}, expected=204)
        api('/api/plugin?location%5Bdirectory%5D=' + urllib.parse.quote(str(project), safe=''))
        for mode in ('foreground', 'background'):
            gate = root / ('nested-' + mode)
            gate.mkdir()
            release_gates.extend([gate / 'release', gate / 'finish'])
            ancestor = create('depth-2-tracked-' + mode)
            control('bind', settings={'requestID': 'outer-tracked-' + mode, 'nested': {'parentSessionID': ancestor}})
            with lock:
                plans[ancestor] = [tool('ce_task', 'outer-call-' + mode, {'agent': 'general',
                    'description': 'outer tracked', 'prompt': 'U8 NESTED OUTER ' + str(gate) + ' ' + mode,
                    'background': True}), {'text': 'U8 ancestor final ' + mode}]
            prompt(ancestor, 'U8 launch depth-2 tracked ' + mode)
            poll((gate / 'entered').exists, bool, 'actual nested Job finalizer entered')
            acquired = json.loads((gate / 'acquired.json').read_text())
            bindings = control('correlations')
            outer_correlation = next(value for value in bindings if value['parentSessionID'] == ancestor and value['toolCallID'] == 'outer-call-' + mode)
            outer = control('reconcile', correlation=outer_correlation)
            outer_child = outer['reference']['childSessionID']
            nested_correlation = next(value for value in bindings if value['parentSessionID'] == outer_child and value['toolCallID'] == 'nested-call-' + mode)
            nested = control('reconcile', correlation=nested_correlation)
            leaf = nested['reference']['childSessionID']
            assert acquired['sessionID'] == leaf and acquired['messageID'] == nested['reference']['inputMessageID']
            assert acquired['location']['directory'] == str(project)
            assert nested['reference']['parentSessionID'] == outer_child
            assert nested['info']['status'] == 'completed' and nested['serving'], nested
            assert outer['reference']['id'] != nested['reference']['id']
            assert outer['jobGeneration'] != nested['jobGeneration'] and outer['drainGeneration'] != nested['drainGeneration']
            outer_assistant = poll(lambda: completed_answer(context(outer_child), 'U8 outer final before nested closure ' + mode), bool, 'completed outer final with held nested Job')
            native_leaf_input = next(message for message in context(leaf) if message['id'] == acquired['messageID'])
            assert 'U8 NESTED LEAF ' + str(gate) in native_leaf_input['text']
            assert control('delivery', sessionID=leaf)['direct']['generation'] == 0
            assert any(row['kind'] == 'permission' and row['value']['sessionID'] == outer_child and
                       row['value']['action'] == 'subagent' and row['value']['source'] ==
                       {'type': 'tool', 'messageID': nested_correlation['messageID'], 'id': nested_correlation['toolCallID']}
                       for row in observed()), 'nested native permission identity missing'
            held_facts = []
            for current in (outer, nested):
                value = control('observe', reference=current['reference'])
                assert value['state'] == 'unsettled', value
                assert control('retire', reference=current['reference']) == {'state': 'unsettled'}
                held_facts.append(value)
            if mode == 'background':
                before = len(requests)
                api('/api/location/reload', {}, expected=204)
                api('/api/plugin?location%5Bdirectory%5D=' + urllib.parse.quote(str(project), safe=''))
                for current in (outer, nested):
                    value = control('observe', reference=current['reference'])
                    proof.setdefault('nestedReloadObservations', []).append(value)
                    save()
                    assert value['state'] == 'unsettled', value
                    assert control('retire', reference=current['reference']) == {'state': 'unsettled'}
                assert len(requests) == before, 'nested unload/reload woke provider work'
            (gate / 'release').write_text('partial release')
            poll((gate / 'releasing').exists, bool, 'nested Job partial release')
            for current in (outer, nested):
                assert control('observe', reference=current['reference'])['state'] == 'unsettled'
                assert control('retire', reference=current['reference']) == {'state': 'unsettled'}
            (gate / 'finish').write_text('final release')
            nested_final, outer_final = settled(nested_correlation), settled(outer_correlation)
            assert (gate / 'closed').exists()
            for before, after in ((nested, nested_final), (outer, outer_final)):
                assert before['reference'] == after['reference']
                assert before['jobGeneration'] == after['jobGeneration'] and before['drainGeneration'] == after['drainGeneration']
                assert after['info']['status'] == 'completed' and after['serving']
            assert any(item['assistantMessageID'] == outer_assistant['id'] for item in outer_final['serving'])
            api('/api/experimental/session/' + ancestor + '/wait', {}, expected=204)
            count = len(requests)
            for current in (outer_final, nested_final):
                assert control('retire', reference=current['reference']) == {'state': 'retired'}
                assert control('observe', reference=current['reference']) == {'state': 'unknown'}
            assert len(requests) == count
            case('depth-2-tracked-actual-Job-closure-' + mode, {'held': held_facts, 'outer': outer_final,
                 'nested': nested_final, 'promptHookAcquisition': acquired, 'leafInput': native_leaf_input,
                 'completedOuterAssistant': outer_assistant, 'providerRequests': count})
        config.pop('experimental')
        (root / 'c/opencode/opencode.json').write_text(json.dumps(config) + '\n')
        api('/api/location/reload', {}, expected=204)
        run_child('depth-restored')
        siblings_parent = create('independent-siblings', model={'providerID': 'fixture', 'id': 'alternate'})
        inherited = control('environment', input={'sessionID': siblings_parent})
        control('environment', input={'sessionID': siblings_parent, 'variables': {**inherited, 'U8_INHERITED': 'parent'}})
        sibling_evidence = []
        for name in ('one', 'two'):
            directory = root / ('sibling-' + name)
            directory.mkdir()
            scratch_path = directory / 'scratch'
            scratch_path.mkdir()
            _, child_id = run_child('sibling-' + name, agent='general', parent_override=siblings_parent,
                child_options={'directory': str(directory), 'environment': {'CE_SCRATCH': str(scratch_path)}})
            probe = json.loads((directory / 'native-env.json').read_text())
            assert probe == {'PATH': inherited['PATH'], 'CE_SCRATCH': str(scratch_path), 'U8_INHERITED': 'parent', 'cwd': str(directory)}
            sibling_evidence.append({'child': child_id, 'probe': probe, 'environmentScratch': control('environment', input={'sessionID': child_id})['CE_SCRATCH']})
        assert sibling_evidence[0]['environmentScratch'] != sibling_evidence[1]['environmentScratch']
        assert 'CE_SCRATCH' not in control('environment', input={'sessionID': siblings_parent})
        assert 'CE_SCRATCH' not in control('environment', input={'sessionID': create('global-environment-independent')})
        case('actual-sibling-cwd-inherited-independent-environment', sibling_evidence)

        # Exact strict retries before/after delivery; queued/cancelled input is not authority.
        session = create('strict-delivery')
        first = prompt(session, 'U8 first', resume=False, request={'id': 'strict-delivery'})
        retry = prompt(session, 'U8 first', resume=False, request={'id': 'strict-delivery', 'retry': True})
        assert retry == first
        api('/api/session/' + session + '/prompt', {'text': 'conflict', 'resume': False, 'metadata': {}, 'request': {'id': 'strict-delivery', 'retry': True}}, expected=409)
        assert control('delivery', sessionID=session)['generation'] == 0
        queued = prompt(session, 'U8 queue cancelled', resume=False, delivery='queue', request={'id': 'strict-cancel'})
        api('/api/session/' + session + '/inbox/' + queued['id'], method='DELETE', expected=204)
        assert control('delivery', sessionID=session)['generation'] == 0
        assert prompt(session, 'U8 queue cancelled', resume=False, delivery='queue', request={'id': 'strict-cancel', 'retry': True}) == queued
        api('/api/session/' + session + '/prompt', {'text': 'unknown retry', 'metadata': {}, 'request': {'id': 'strict-unknown', 'retry': True}}, expected=409)
        prompt(session, 'U8 run delivery')
        direct = poll(lambda: control('delivery', sessionID=session), lambda value: value['direct']['generation'] == 1, 'direct delivery')
        assert [fact['origin'] for fact in direct['batch']] == ['direct', 'direct']
        before = len([row for row in observed() if row['kind'] == 'preparation' and row['value']['sessionID'] == session])
        assert prompt(session, 'U8 first', resume=False, request={'id': 'strict-delivery', 'retry': True}) == first
        assert len([row for row in observed() if row['kind'] == 'preparation' and row['value']['sessionID'] == session]) == before
        control('synthetic', input={'sessionID': session, 'text': 'synthetic', 'resume': True})
        synthetic = poll(lambda: control('delivery', sessionID=session), lambda value: value['generation'] > direct['generation'], 'synthetic delivery')
        assert synthetic['direct'] == direct['direct'] and synthetic['batch'][0]['origin'] == 'internal'
        api('/api/experimental/session/' + session + '/wait', {}, expected=204)
        queued_accepted = prompt(session, 'U8 accepted queue', resume=False, delivery='queue', request={'id': 'strict-accepted-queue'})
        assert control('delivery', sessionID=session) == synthetic
        prompt(session, 'U8 idle queue trigger')
        queued_delivery = poll(lambda: control('delivery', sessionID=session), lambda value: any(fact['messageID'] == queued_accepted['id'] for fact in value['direct']['batch']), 'actual queued delivery')
        assert queued_delivery['direct']['generation'] == synthetic['direct']['generation'] + 2
        assert queued_delivery['batch'][0]['origin'] == 'direct'
        case('queued-admission-versus-accepted-direct-generation', {'queued': queued_accepted, 'before': synthetic, 'after': queued_delivery})
        api('/api/experimental/session/' + session + '/wait', {}, expected=204)
        command = {'name': 'u8-expand', 'text': '', 'request': {'id': 'strict-command'}}
        api('/api/session/' + session + '/command', command, expected=204)
        api('/api/session/' + session + '/command', {**command, 'request': {'id': 'strict-command', 'retry': True}}, expected=204)
        assert len([row for row in observed() if row['kind'] == 'command' and row['value']['sessionID'] == session]) == 1
        prompt(session, 'command delivery trigger')
        commands = poll(lambda: control('delivery', sessionID=session), lambda value: value['direct']['generation'] > queued_delivery['direct']['generation'], 'command generation')
        assert any(fact.get('original', {}).get('command') == 'u8-expand' for fact in commands['direct']['batch']), commands
        case('strict-retry-direct-synthetic-queue-command', {'first': first, 'direct': direct, 'synthetic': synthetic, 'commands': commands})
        active = create('held-provider-delivery')
        with lock:
            plans[active] = [{'hold': True, 'text': 'U8 gated primary complete'}, {'text': 'U8 accepted batched steering'}]
        prompt(active, 'U8 original active direct')
        assert held.wait(5), 'actual provider was never held'
        active_before = control('delivery', sessionID=active)
        active_queue = prompt(active, 'U8 queued during active provider', resume=False, delivery='queue', request={'id': 'held-queued'})
        steer_one = prompt(active, 'U8 accepted steer one', resume=False)
        steer_two = prompt(active, 'U8 accepted steer two', resume=False)
        assert control('delivery', sessionID=active) == active_before
        api('/api/session/' + active + '/prompt', {'text': 'conflicting held queue', 'metadata': {}, 'resume': False, 'delivery': 'queue', 'request': {'id': 'held-queued', 'retry': True}}, expected=409)
        api('/api/session/' + active + '/inbox/' + active_queue['id'], method='DELETE', expected=204)
        count = len(requests)
        assert control('delivery', sessionID=active) == active_before and len(requests) == count
        provider_release.set()
        active_after = poll(lambda: control('delivery', sessionID=active), lambda value: value['generation'] == 2, 'post-provider batched steering')
        assert [fact['messageID'] for fact in active_after['batch']] == [steer_one['id'], steer_two['id']]
        assert [fact['origin'] for fact in active_after['batch']] == ['direct', 'direct']
        case('pending-active-queue-conflict-cancel-batched-steers', {'before': active_before, 'after': active_after})
        api('/api/experimental/session/' + active + '/wait', {}, expected=204)

        # Characterized public shell hooks run within the native tool-acquisition
        # Scope. Holding that finalizer stops the next model step, not the independently
        # backgrounded process. Exercise this separately from the final-answer case.
        finalizer_dir = root / 'child-finalizer'
        finalizer_dir.mkdir()
        finalizer = finalizer_dir / 'gate'
        finalizer.mkdir()
        release_gates.append(finalizer / 'release')
        finalizer_parent = create('held-actual-finalizer')
        control('bind', settings={'requestID': 'held-finalizer', 'child': {'directory': str(finalizer_dir), 'environment': {'CE_FINALIZER_GATE': str(finalizer)}}})
        with lock:
            plans[finalizer_parent] = [tool('ce_task', 'finalizer-call', {'agent': 'general', 'description': 'real finalizer', 'prompt': 'U8 HELD FINALIZER', 'background': True}), {'text': 'U8 parent held finalizer'}]
        prompt(finalizer_parent, 'U8 launch actual native finalizer')
        poll((finalizer / 'entered').exists, bool, 'native finalizer entered')
        assert (finalizer_dir / 'finalizer-cwd').read_text().strip() == str(finalizer_dir)
        finalizer_correlation = next(c for c in control('correlations') if c['requestID'] == 'held-finalizer')
        finalizer_receipt = control('reconcile', correlation=finalizer_correlation)
        assert finalizer_receipt['state'] == 'unsettled'
        assert control('retire', reference=finalizer_receipt['reference']) == {'state': 'unsettled'}
        api('/api/experimental/session/' + finalizer_parent + '/wait', {}, expected=204)
        count = len(requests)
        api('/api/location/reload', {}, expected=204)
        api('/api/plugin?location%5Bdirectory%5D=' + urllib.parse.quote(str(project), safe=''))
        assert any(row['kind'] == 'unload' for row in observed())
        assert control('reconcile', correlation=finalizer_correlation)['state'] == 'unsettled'
        assert control('retire', reference=finalizer_receipt['reference']) == {'state': 'unsettled'}
        assert len(requests) == count
        case('actual-unload-held-resource-refusal', {'receipt': finalizer_receipt, 'nativeCwd': str(finalizer_dir), 'providerRequests': count})
        (finalizer / 'release').write_text('release')
        finalizer_settled = settled(finalizer_correlation)
        # Native background notification delivery removes ordinary Job history; the
        # retained generation is still observable after that real synthetic delivery.
        poll(lambda: control('delivery', sessionID=finalizer_parent), lambda value: any(fact['type'] == 'synthetic' for fact in value['batch']), 'native background notification delivery')
        assert control('observe', reference=finalizer_receipt['reference'])['state'] == 'settled'
        case('native-notification-retained-generation', {'receipt': finalizer_settled, 'delivery': control('delivery', sessionID=finalizer_parent)})
        assert control('retire', reference=finalizer_receipt['reference']) == {'state': 'retired'}
        api('/api/experimental/session/' + finalizer_parent + '/wait', {}, expected=204)

        # Real background process, held beyond actual final answer; cancellation and loss are not retirement.
        child_dir = root / 'child'
        child_dir.mkdir()
        scratch = child_dir / 'scratch'
        scratch.mkdir()
        release_gates.append(scratch / 'release')
        (scratch / 'input').write_text('initial')
        (child_dir / 'held.py').write_text('''import json, os, pathlib, time
p = pathlib.Path(os.environ['CE_SCRATCH'])
(p / 'identity.json').write_text(json.dumps({'pid':os.getpid(),'cwd':os.getcwd(),'scratch':str(p),'inherited':os.environ.get('U8_INHERITED'),'path':os.environ.get('PATH')}))
deadline = time.monotonic() + 40
while not (p / 'release').exists():
    (p / 'access').write_text((p / 'input').read_text())
    if time.monotonic() > deadline: raise RuntimeError('fixture release deadline')
    time.sleep(.02)
(p / 'closed-body').write_text('released')
''')
        parent = create('held-real-background')
        parent_env = control('environment', input={'sessionID': parent})
        control('environment', input={'sessionID': parent, 'variables': {**parent_env, 'U8_INHERITED': 'parent'}})
        control('bind', settings={'requestID': 'held-real', 'scratch': str(scratch), 'child': {'directory': str(child_dir), 'environment': {'CE_SCRATCH': str(scratch)}}})
        with lock:
            plans[parent] = [tool('ce_task_prepare', 'held-prepare', {}), tool('ce_task', 'held-call', {'agent': 'general', 'description': 'held', 'prompt': 'U8 REAL BACKGROUND', 'background': True}), {'text': 'U8 parent background final'}]
        # The deterministic provider chooses the new child's tool from actual native
        # model-visible input; the child ID/status is not fabricated by the fixture.
        prompt(parent, 'U8 launch held native process')
        correlations = poll(lambda: control('correlations'), lambda values: any(c['requestID'] == 'held-real' for c in values), 'held correlation')
        correlation = next(c for c in correlations if c['requestID'] == 'held-real')
        receipt = poll(lambda: control('reconcile', correlation=correlation), lambda value: value['state'] != 'unknown', 'held reference')
        child = receipt['reference']['childSessionID']
        assistant = poll(lambda: completed_answer(context(child), 'U8 child final while process live'), bool, 'completed non-error real child final')
        child_delivery = control('delivery', sessionID=child)
        assert any(fact['messageID'] == receipt['reference']['inputMessageID'] for fact in child_delivery['batch']), child_delivery
        identity = poll(lambda: json.loads((scratch / 'identity.json').read_text()) if (scratch / 'identity.json').exists() else None, bool, 'real shell identity')
        assert identity['cwd'] == str(child_dir) and identity['scratch'] == str(scratch)
        assert identity['inherited'] == 'parent' and identity['path'] == parent_env['PATH']
        assert (identity['pid'], Path('/proc/' + str(identity['pid']) + '/stat').read_text().split(') ')[1].split()[19]) in tracked, 'real shell must have retained pidfd'
        (scratch / 'input').write_text('after final answer')
        poll(lambda: (scratch / 'access').read_text(), lambda value: value == 'after final answer', 'real process scratch access')
        if args.negative_control == 'release-write':
            proof['faultFixture'] = {'process': identity, 'release': str(scratch / 'release'),
                                    'retainedHandles': len(tracked), 'liveScratchAccess': 'after final answer'}
            raise RuntimeError('U8 negative control primary failure with live retained fixture')
        receipt = control('reconcile', correlation=correlation)
        assert receipt['state'] == 'unsettled'
        assert control('retire', reference=receipt['reference']) == {'state': 'unsettled'}
        # A second actual model invocation claiming the same request must refuse.
        with lock:
            plans[parent] = [tool('ce_task', 'held-duplicate', {'agent': 'general', 'description': 'duplicate', 'prompt': 'no second child'}), {'text': 'U8 duplicate refused'}]
        prompt(parent, 'U8 deliberate duplicate claim')
        poll(lambda: observed(), lambda rows: any(row['kind'] == 'tool-result' and row['value'].get('id') == 'held-duplicate' and row['value']['status'] == 'error' for row in rows), 'duplicate native claim refusal')
        assert len(api('/api/session?parentID=' + parent)['data']) == 1
        before = len(requests)
        for _ in range(3):
            assert control('observe', reference=receipt['reference'])['state'] == 'unsettled'
        assert len(requests) == before
        child_requests_before_cancel = len([request for request in requests if request['sessionID'] == child])
        interrupted = ({'interrupted': False} if args.negative_control == 'no-op-interrupt' else
                       api('/api/session/' + child + '/interrupt', {}, expected=200))
        assert_interrupt(interrupted)
        assert control('retire', reference=receipt['reference']) == {'state': 'unsettled'}
        (scratch / 'input').write_text('after cancellation acknowledgement')
        poll(lambda: (scratch / 'access').read_text(), lambda value: value == 'after cancellation acknowledgement', 'real process after cancel')
        (scratch / 'release').write_text('release')
        final = settled(correlation)
        api('/api/experimental/session/' + parent + '/wait', {}, expected=204)
        child_requests_after_cancel = len([request for request in requests if request['sessionID'] == child])
        assert_cancelled(final, child_requests_before_cancel, child_requests_after_cancel)
        assert final['reference'] == receipt['reference']
        assert_serving(final, assistant, child_delivery)
        case('held-real-background-cancel-lost-response', {'receipt': final, 'process': identity,
             'scratchAccess': 'after cancellation acknowledgement', 'cancel': interrupted,
             'completedAssistant': assistant, 'childDelivery': child_delivery,
             'childProviderCounts': [child_requests_before_cancel, child_requests_after_cancel]})
        before = len(requests)
        assert control('retire', reference=final['reference']) == {'state': 'retired'}
        assert len(requests) == before and scratch.is_dir()
        case('exact-resource-closure-retirement', final)

        # Actual Location reload closes plugin activations; fresh access reads retained
        # owners without waking them. Restart loses process-local authority and refuses
        # strict identities rather than reconstructing from history.
        restart_correlation, restart_receipt = run_child('restart-unacknowledged', retain=True)
        count = len(requests)
        api('/api/location/reload', {}, expected=204)
        api('/api/plugin?location%5Bdirectory%5D=' + urllib.parse.quote(str(project), safe=''))
        assert any(row['kind'] == 'unload' for row in observed())
        assert control('observe', reference=final['reference']) == {'state': 'unknown'}
        assert len(requests) == count
        case('actual-plugin-unload-reload-no-wake', {'providerRequests': count})
        assert_known(restart_receipt, control('observe', reference=restart_receipt['reference']),
                     control('reconcile', correlation=restart_correlation))
        assert len(requests) == count
        case('known-unacknowledged-before-restart', {'correlation': restart_correlation, 'receipt': restart_receipt,
                                                   'providerRequests': count})
        manager('stop')
        state = manager('start')['state']
        case('new-managed-generation', {'state': state, 'info': api('/api/info')})
        api('/api/plugin?location%5Bdirectory%5D=' + urllib.parse.quote(str(project), safe=''))
        api('/api/session/' + session + '/prompt', {'text': 'U8 first', 'resume': False, 'metadata': {}, 'request': {'id': 'strict-delivery', 'retry': True}}, expected=409)
        api('/api/session/' + session + '/prompt', {'text': 'U8 first', 'resume': False, 'metadata': {}, 'request': {'id': 'strict-delivery'}}, expected=409)
        assert control('delivery', sessionID=session)['generation'] == 0
        assert control('reconcile', correlation=correlation) == {'state': 'unknown'}
        assert control('observe', reference=restart_receipt['reference']) == {'state': 'unknown'}
        assert control('reconcile', correlation=restart_correlation) == {'state': 'unknown'}
        assert len(requests) == count
        case('installed-restart-refusal-no-history-authority', {'providerRequests': count,
             'lostReference': restart_receipt['reference'], 'lostCorrelation': restart_correlation})
        assert hashlib.sha256(args.native.read_bytes()).hexdigest() == args.sha256
        assert not provider_errors, provider_errors
        proof['result'] = 'cases-passed-cleanup-pending'
    except BaseException as error:
        failed = error
        proof['result'] = 'failed'
        proof['failure'] = repr(error)
        raise
    finally:
        signal.alarm(0)
        failures, stages, residual = [], [], []
        provider_closed = False

        def cleanup_stage(name, action):
            try:
                action()
                stages.append({'stage': name, 'result': 'completed'})
            except BaseException as error:
                failures.append({'stage': name, 'error': repr(error)})
                stages.append({'stage': name, 'result': 'failed'})

        def stop_managed():
            cleanup = manager('stop')
            assert cleanup.get('state') is None, cleanup
            assert not Path(cleanup['paths']['state']).exists() and not Path(cleanup['paths']['control']).exists(), cleanup
            proof['managedCleanup'] = cleanup

        def stop_watcher():
            stop_monitor.set()
            watcher.join(2)
            assert not watcher.is_alive(), 'owned process watcher did not stop'

        def close_provider():
            nonlocal provider_closed
            try:
                provider.shutdown()
            finally:
                provider.server_close()
            provider_closed = True

        def release_gate(release):
            if args.negative_control != 'release-write' or str(release) != proof.get('faultFixture', {}).get('release'):
                release.write_text('teardown')
                return
            # Task-only, precisely scoped write-method fault. Production proof never
            # enters this branch; all later cleanup stages run outside the patch.
            from unittest.mock import patch
            original = Path.write_text
            def fault(file, text, *args, **kwargs):
                if file == release and text == 'teardown':
                    proof['releaseWriteFault'] = {'path': str(file), 'exception': 'OSError', 'invocations': 1}
                    raise OSError('U8 injected exact release write failure')
                return original(file, text, *args, **kwargs)
            with patch.object(Path, 'write_text', fault):
                release.write_text('teardown')

        def close_handles():
            import select
            for item in list(tracked.values()):
                fd = item.pop('fd')
                def close_one():
                    try:
                        waiter = select.poll()
                        waiter.register(fd, select.POLLIN)
                        if not waiter.poll(0):
                            residual.append(item['pid'])
                            signal.pidfd_send_signal(fd, signal.SIGKILL)
                        if not waiter.poll(2000):
                            raise AssertionError('exact retained pidfd did not exit within 2s')
                        item['exitProven'] = True
                    finally:
                        os.close(fd)
                cleanup_stage('pidfd:' + str(item['pid']), close_one)

        cleanup_stage('provider-gate', provider_release.set)
        try:
            for release in release_gates:
                cleanup_stage('release:' + str(release), lambda release=release: release_gate(release))
        finally:
            try:
                cleanup_stage('managed-stop', stop_managed)
            finally:
                try:
                    cleanup_stage('watcher-close', stop_watcher)
                finally:
                    try:
                        cleanup_stage('provider-close', close_provider)
                    finally:
                        cleanup_stage('retained-pidfd-cleanup', close_handles)
        cleanup_error = next((value['error'] for value in failures if value['stage'] == 'managed-stop'), None)
        proof['cleanup'] = {'processes': list(tracked.values()), 'fixtureOnlyResidualPidfdCleanup': residual,
                             'allCapturedDead': bool(tracked) and all(item.get('exitProven') for item in tracked.values()),
                             'managedError': cleanup_error, 'providerClosed': provider_closed,
                             'failures': failures, 'stages': stages}
        def check_capture():
            intended = []
            for command in proof['managedCommands']:
                if command['argv'][-1] != 'start':
                    continue
                value = json.loads((root / command['evidence']).read_text())
                for role in ('backend', 'proxy'):
                    item = value['state'][role]
                    intended.append((item['pid'], item['start_time']))
            proof['cleanup']['allManagedRolesCaptured'] = bool(intended) and all(identity in tracked for identity in intended)
            assert proof['cleanup']['allManagedRolesCaptured'], 'task-owned managed roles not safely captured'
        cleanup_stage('capture-accounting', check_capture)
        proof['providerErrors'] = provider_errors
        proof['providerRequests'] = len(requests)
        if not failed:
            proof['result'] = 'passed' if not failures else 'cleanup-failed'
        cleanup_stage('proof-write', save)
        cleanup_stage('runtime-pointer-write', lambda: (args.receipt.parent / 'runtime-root.json').write_text(
            json.dumps({'root': str(root), 'result': proof['result']}) + '\n'))
        if failures:
            # Evidence writes can fail too. Always report the complete in-memory tail
            # after exact-handle teardown; never replace an in-flight primary failure.
            print('U8 cleanup failures: ' + json.dumps(failures), flush=True)
            if failed:
                failed.add_note('Cleanup failures: ' + json.dumps(failures))
            else:
                raise AssertionError('U8 cleanup failed: ' + json.dumps(failures))
    print('installed U8 managed TLS cases passed:', len(proof['cases']), flush=True)


if __name__ == '__main__':
    main()
