<?php
declare(strict_types=1);

/*
 * F-04 (Owner GO 2026-12-02): the server refuses to approve an overtime record while another record
 * of the same employee with the same month, day (both without a day counts as the same) and hours is
 * already Approved — a possible duplicate that would pay the same work twice. Real login → real
 * session → production routes → OvertimeService → OvertimeStore, against the guarded MariaDB.
 *
 * Proven here: the refusal (409) changes nothing and audits nothing; only an APPROVED equivalent
 * blocks (Draft, Submitted, Reviewed and Rejected ones do not, nor records of another employee,
 * month, day or hours); legitimate distinct entries stay approvable; and the race — an approval that
 * passed its scoped load and Policy and waits on the owner's lock while an equivalent record is
 * approved and committed — is refused by the re-check under that lock (no check-then-act window).
 * Records are never deleted, merged or altered by the guard. Fabricated data only.
 */

use TamOs\Data\Auth\AuthData;
use TamOs\Data\Database;
use TamOs\Http\Response;
use function TamOs\Tests\assertSame;
use function TamOs\Tests\assertTrue;
use function TamOs\Tests\authDatabase;
use function TamOs\Tests\authFixture;
use function TamOs\Tests\authKernel;
use function TamOs\Tests\awaitBlockedStatements;
use function TamOs\Tests\employeeAnchor;
use function TamOs\Tests\envelope;
use function TamOs\Tests\loginRequest;
use function TamOs\Tests\productionMigrationsDir;
use function TamOs\Tests\requestId;
use function TamOs\Tests\secondConnection;
use function TamOs\Tests\sessionCookieToken;
use function TamOs\Tests\sessionRequest;
use function TamOs\Tests\testDbConfig;

/** A CEO and e_1 / e_2 at 3 500 000.00 (TAM-OT-1: 21 875.00 per hour). */
$world = static function (): array {
    $db = authDatabase();
    $k = authKernel(testDbConfig(), AuthData::fromDatabase($db), productionMigrationsDir());
    $ceo = authFixture($db);
    employeeAnchor($db, $ceo['companyId'], 'e_1');
    employeeAnchor($db, $ceo['companyId'], 'e_2');
    $db->execute("UPDATE employees SET monthly_base_salary = '3500000.00' WHERE id IN ('e_1', 'e_2')");
    $r = $k->handle(loginRequest($ceo['email'], (string) $ceo['password']), requestId());
    assertSame(200, $r->status, 'login');
    return ['db' => $db, 'k' => $k, 's' => ['token' => (string) sessionCookieToken($r), 'csrf' => (string) envelope($r)['data']['csrfToken']]];
};
$post = static fn (array $w, string $op, array $body): Response
    => $w['k']->handle(sessionRequest('POST', '/api/overtime-records/' . $op, $w['s']['token'], $w['s']['csrf'], json_encode($body, JSON_THROW_ON_ERROR)), requestId());
$code = static fn (Response $r): array => [$r->status, envelope($r)['error']['code'] ?? null];
$apply = static function (array $w, string $op, array $rec) use ($post): array {
    $r = $post($w, $op, ['id' => $rec['id'], 'expectedVersion' => $rec['version']]);
    assertSame(200, $r->status, $op . ' ' . substr($r->body, 0, 120));
    return envelope($r)['data']['overtimeRecord'];
};
/** A record of $employee in $month with $hours and an optional day, moved on to $status. */
$record = static function (array $w, string $status, string $hours = '1.00', ?string $day = '2026-10-10', string $employee = 'e_1', string $month = '2026-10') use ($post, $apply): array {
    $body = ['employeeId' => $employee, 'monthKey' => $month, 'hours' => $hours] + ($day === null ? [] : ['overtimeDate' => $day]);
    $r = $post($w, 'create', $body);
    assertSame(200, $r->status, 'create ' . substr($r->body, 0, 120));
    $d = envelope($r)['data']['overtimeRecord'];
    $steps = ['Draft' => [], 'Submitted' => ['submit'], 'Reviewed' => ['submit', 'review'], 'Rejected' => ['submit', 'review', 'reject']][$status] ?? ['submit', 'review'];
    foreach ($steps as $op) {
        $d = $apply($w, $op, $d);
    }
    return $d;
};
$amount = static fn (string $hours): string => ['1.00' => '21875.00', '2.00' => '43750.00'][$hours];
$approve = static fn (array $w, array $rec): Response => $post($w, 'approve', ['id' => $rec['id'], 'expectedVersion' => $rec['version'], 'expectedAmount' => $amount($rec['hours'])]);
$approved = static function (array $w, string $hours = '1.00', ?string $day = '2026-10-10', string $employee = 'e_1', string $month = '2026-10') use ($record, $approve): array {
    $r = $record($w, 'Reviewed', $hours, $day, $employee, $month);
    assertSame(200, $approve($w, $r)->status, 'approve the first record');
    return $r;
};
$row = static fn (Database $db, string $id): array => array_map(static fn ($v) => $v === null ? null : (string) $v,
    $db->select('SELECT employee_id, month_key, overtime_date, hours, work_description, status, version, approved_amount, updated_at FROM overtime_records WHERE id = ?', [$id])[0]);
$approveAudits = static fn (Database $db, string $id): int => (int) $db->select("SELECT COUNT(*) AS n FROM audit_events WHERE operation = 'approve' AND entity_id = ?", [$id])[0]['n'];

return [
    'an approved equivalent (same employee, month, day, hours) makes a second approval 409; the record is unchanged and nothing is audited' => static function () use ($world, $record, $approved, $approve, $code, $row, $approveAudits): void {
        $w = $world();
        $first = $approved($w);
        $second = $record($w, 'Reviewed');
        $before = $row($w['db'], $second['id']);
        $firstBefore = $row($w['db'], $first['id']);
        assertSame([409, 'conflict'], $code($approve($w, $second)), 'possible duplicate refused');
        assertSame($before, $row($w['db'], $second['id']), 'the refused record is not changed');
        assertSame($firstBefore, $row($w['db'], $first['id']), 'the approved record is not changed');
        assertSame([1, 0], [$approveAudits($w['db'], $first['id']), $approveAudits($w['db'], $second['id'])], 'one approval audited, none for the refusal');
        assertSame(2, (int) $w['db']->select('SELECT COUNT(*) AS n FROM overtime_records')[0]['n'], 'nothing deleted or merged');
        assertSame([409, 'conflict'], $code($approve($w, $second)), 'refused again on retry: the guard is not a one-time warning');
    },
    'records without a day: two whole-month records of equal hours are equivalent; a dated one is not equivalent to an undated one' => static function () use ($world, $record, $approved, $approve, $code): void {
        $w = $world();
        $approved($w, '2.00', null);
        assertSame([409, 'conflict'], $code($approve($w, $record($w, 'Reviewed', '2.00', null))), 'undated equivalent refused');
        assertSame(200, $approve($w, $record($w, 'Reviewed', '2.00', '2026-10-10'))->status, 'a dated record with the same hours is not an equivalent of the undated one');
    },
    'legitimate distinct entries stay approvable: another day, other hours, another employee, another month' => static function () use ($world, $record, $approved, $approve): void {
        $w = $world();
        $approved($w);
        assertSame(200, $approve($w, $record($w, 'Reviewed', '1.00', '2026-10-11'))->status, 'same hours, another day');
        assertSame(200, $approve($w, $record($w, 'Reviewed', '2.00', '2026-10-10'))->status, 'same day, other hours');
        assertSame(200, $approve($w, $record($w, 'Reviewed', '1.00', '2026-10-10', 'e_2'))->status, 'another employee');
        assertSame(200, $approve($w, $record($w, 'Reviewed', '1.00', '2026-11-10', 'e_1', '2026-11'))->status, 'another month');
        assertSame(5, (int) $w['db']->select("SELECT COUNT(*) AS n FROM overtime_records WHERE status = 'Approved'")[0]['n'], 'five approved');
    },
    'only an APPROVED equivalent blocks: Draft, Submitted, Reviewed and Rejected equivalents do not' => static function () use ($world, $record, $approve): void {
        $w = $world();
        foreach (['Draft', 'Submitted', 'Reviewed', 'Rejected'] as $status) {
            $record($w, $status);
        }
        assertSame(200, $approve($w, $record($w, 'Reviewed'))->status, 'the first approval of the piece of work passes');
        $w2 = $world();
        $rejected = $record($w2, 'Rejected');
        assertSame(200, $approve($w2, $record($w2, 'Reviewed'))->status, 'a rejected equivalent never blocks');
        assertSame('Rejected', (string) $w2['db']->select('SELECT status FROM overtime_records WHERE id = ?', [$rejected['id']])[0]['status']);
    },
    'race: an approval waiting on the owner lock while an equivalent record is approved and committed is refused (409) by the locked re-check' => static function () use ($world, $record, $row, $approveAudits, $amount): void {
        $w = $world();
        $waiting = $record($w, 'Reviewed');
        $other = $record($w, 'Reviewed');
        $worker = null;
        secondConnection()->transaction(static function (Database $tx) use ($w, $waiting, $other, $amount, &$worker): void {
            assertTrue(count($tx->select('SELECT id FROM employees WHERE id = ? FOR UPDATE', ['e_1'])) === 1, 'the holder locked the owner');
            $cmd = [PHP_BINARY];
            if (php_ini_loaded_file() === false) {
                $cmd[] = '-n';
            }
            array_push($cmd, dirname(__DIR__) . '/Support/overtime-worker.php', $w['s']['token'], $w['s']['csrf'], 'approve',
                json_encode(['id' => $waiting['id'], 'expectedVersion' => $waiting['version'], 'expectedAmount' => $amount('1.00')], JSON_THROW_ON_ERROR));
            $proc = proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, null, getenv());
            assertTrue(is_resource($proc), 'worker started');
            fclose($pipes[0]);
            $worker = [$proc, $pipes];
            awaitBlockedStatements($tx, 'SELECT id, company_id, id AS owner_employee_id, monthly_base_salary', 1);
            // Meanwhile the equivalent record is approved (as a concurrent session's approval would) and committed.
            $tx->execute("UPDATE overtime_records SET status = 'Approved', valuation_method = 'TAM-OT-1', valuation_salary = '3500000.00', valuation_standard_hours = '160.00', approved_amount = '21875.00', approved_at = UTC_TIMESTAMP(6), version = version + 1 WHERE id = ?", [$other['id']]);
        });
        [$proc, $pipes] = $worker;
        $stdout = trim((string) stream_get_contents($pipes[1]));
        $stderr = (string) stream_get_contents($pipes[2]);
        fclose($pipes[1]);
        fclose($pipes[2]);
        assertSame(0, proc_close($proc), 'worker exit: ' . $stderr);
        assertSame('409 conflict', $stdout, 'the waiting approval sees the committed equivalent');
        assertSame(['Reviewed', null], [$row($w['db'], $waiting['id'])['status'], $row($w['db'], $waiting['id'])['approved_amount']], 'nothing approved');
        assertSame(0, $approveAudits($w['db'], $waiting['id']), 'the loser audited nothing');
    },
    'two approvals of equivalent records in turn: the first wins, the second is refused; exactly one is paid' => static function () use ($world, $record, $approve, $code): void {
        $w = $world();
        $a = $record($w, 'Reviewed', '2.00', '2026-10-20');
        $b = $record($w, 'Reviewed', '2.00', '2026-10-20');
        assertSame(200, $approve($w, $a)->status, 'first');
        assertSame([409, 'conflict'], $code($approve($w, $b)), 'second');
        assertSame('43750.00', (string) $w['db']->select("SELECT SUM(approved_amount) AS s FROM overtime_records WHERE status = 'Approved'")[0]['s'], 'the work is paid once');
    },
];
