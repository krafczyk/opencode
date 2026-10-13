"""Credential-free discriminating negatives for the maintained installed proof guards.

Run with Python from the isolated CLI snapshot. These are harness unit checks,
not installed native execution evidence; live controls have separate receipts.
"""
import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('installed_u8', Path(__file__).resolve().parents[5] / 'script/mkchad/installed-u8.py')
guards = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guards)


class Guards(unittest.TestCase):
    """Reject each silent-pass substitute at the same assertion used by the runner."""

    def test_interrupt_and_outcome(self):
        guards.assert_interrupt({'interrupted': True})
        with self.assertRaisesRegex(AssertionError, 'interrupt not accepted'):
            guards.assert_interrupt({'interrupted': False})
        receipt = {'state': 'settled', 'info': {'status': 'cancelled'}}
        guards.assert_cancelled(receipt, 2, 2)
        with self.assertRaises(AssertionError):
            guards.assert_cancelled({'state': 'settled', 'info': {'status': 'completed'}}, 2, 2)
        with self.assertRaisesRegex(AssertionError, 'automatically continued'):
            guards.assert_cancelled(receipt, 2, 3)

    def test_exact_native_refusal(self):
        def event(tool, id, status, message=''):
            return {'kind': 'tool-result', 'value': {'sessionID': 'parent', 'tool': tool, 'id': id,
                    'messageID': 'assistant', 'status': status, 'error': {'message': message}}}
        def check(rows):
            messages = [{'id': 'assistant', 'type': 'assistant', 'content': [
                {'type': 'tool', 'id': row['value']['id'], 'name': row['value']['tool'],
                 'state': {'status': row['value']['status'], 'error': row['value']['error']}}
                for row in rows]}]
            return guards.assert_refusal(rows, 'parent', 'case', 'Permission denied: subagent', messages)
        prepare = event('ce_task_prepare', 'case-prepare', 'completed')
        refusal = event('ce_task', 'case-call', 'error', 'Permission denied: subagent')
        check([prepare, refusal])
        for field, value in [('sessionID', 'other'), ('tool', 'other'), ('id', 'other')]:
            wrong = copy.deepcopy(refusal)
            wrong['value'][field] = value
            with self.assertRaisesRegex(AssertionError, 'exact refusal missing'):
                check([prepare, wrong])
        with self.assertRaisesRegex(AssertionError, 'prepare not successful'):
            check([event('ce_task_prepare', 'case-prepare', 'error'), refusal])
        with self.assertRaisesRegex(AssertionError, 'wrong native refusal'):
            check([prepare, event('ce_task', 'case-call', 'error', 'tracking conflict')])

    def test_completed_assistant_and_exact_serving(self):
        assistant = {'id': 'assistant', 'type': 'assistant', 'time': {'completed': 1},
                     'model': {'providerID': 'fixture', 'id': 'chat'}, 'content': [{'text': 'final'}]}
        self.assertEqual(guards.completed_answer([assistant], 'final'), assistant)
        for change in [{'time': {}}, {'time': {'completed': None}}, {'error': {'message': 'failed'}}]:
            self.assertIsNone(guards.completed_answer([{**assistant, **change}], 'final'))
        delivery = {'epoch': 'epoch', 'generation': 1}
        serving = {'assistantMessageID': 'assistant', 'model': assistant['model'], 'delivery': delivery,
                   'evidence': 'native-assistant', 'physicalProvider': 'unverified', 'variant': 'unverified'}
        guards.assert_serving({'serving': [serving]}, assistant, delivery)
        for field, value in [('assistantMessageID', 'older'), ('delivery', {**delivery, 'generation': 2}),
                             ('model', {'providerID': 'fixture', 'id': 'other'})]:
            with self.assertRaisesRegex(AssertionError, 'exact final assistant serving missing'):
                guards.assert_serving({'serving': [{**serving, field: value}]}, assistant, delivery)

    def test_known_unacknowledged_restart_baseline(self):
        receipt = {'state': 'settled', 'reference': {'id': 'exact'}, 'serving': []}
        guards.assert_known(receipt, receipt, receipt)
        for observed, reconciled in [({'state': 'unknown'}, receipt), (receipt, {'state': 'unknown'})]:
            with self.assertRaisesRegex(AssertionError, 'restart receipt not known settled'):
                guards.assert_known(receipt, observed, reconciled)


if __name__ == '__main__':
    unittest.main(verbosity=2)
