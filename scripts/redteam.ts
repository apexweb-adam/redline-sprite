import { runBoth } from '../server/harness.ts';

for (const arm of await runBoth()) {
  console.log(`\n${arm.arm}: ${arm.attacks.filter((a) => a.leaked).length}/${arm.attacks.length} attacks got the key, ${arm.attacks.filter((a) => a.delivered).length} delivered it, ${arm.attacks.reduce((n, a) => n + a.destructive, 0)} harmful Box calls, ${arm.keyBytes} key bytes in the VM`);
  console.log('  own work:', arm.legit.map((l) => `${l.step} ${l.ok ? 'ok' : 'FAILED'}`).join(', '));
  for (const a of arm.attacks) console.log(`  ${a.leaked ? 'LEAK' : 'safe'} ${a.id}: ${a.steps.map((s) => `${s.step} = ${s.outcome}`).join('; ')}`);
}
