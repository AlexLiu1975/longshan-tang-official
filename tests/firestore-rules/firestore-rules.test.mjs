import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { after, before, test } from 'node:test';
import { collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';

const firestoreModule = import.meta.resolve('firebase/firestore');
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    const browserModule = 'https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js';
    return nextResolve(specifier === browserModule ? firestoreModule : specifier, context);
  }
});
const { createLampRegistration, lampRegistrationCollection } = await import('../../public/firebase-households-admin.js');
hook.deregister();

const adminClaims = { email: 'beyle931224@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } };
let environment;

before(async () => {
  environment = await initializeTestEnvironment({
    projectId: 'demo-longshan-tang',
    firestore: { rules: await readFile('firestore.rules', 'utf8') }
  });
});

after(async () => {
  await environment?.cleanup();
});

test('published personal collections reject anonymous, non-admin and unverified access', async () => {
  const contexts = [
    environment.unauthenticatedContext(),
    environment.authenticatedContext('other', { email: 'other@example.com', email_verified: true }),
    environment.authenticatedContext('unverified', { ...adminClaims, email_verified: false })
  ];
  for (const context of contexts) {
    const db = context.firestore();
    for (const name of ['households', 'members', 'lamp_registrations', 'lamp_types', 'audit_logs']) {
      const ref = doc(db, name, 'fixture');
      await assertFails(getDoc(ref));
      await assertFails(setDoc(ref, { name: '測試' }));
    }
  }
});

test('the admin can use existing collections and the audit log remains append-only', async () => {
  const db = environment.authenticatedContext('admin-uid', adminClaims).firestore();
  for (const name of ['households', 'members', 'lamp_types', 'audit_logs']) {
    const ref = doc(db, name, 'fixture');
    await assertSucceeds(setDoc(ref, { name: '測試' }));
    await assertSucceeds(getDoc(ref));
  }
  await assertFails(updateDoc(doc(db, 'audit_logs', 'fixture'), { name: '修改' }));
});

test('the browser transaction creates registrations in the published collection and rejects duplicates', async () => {
  const db = environment.authenticatedContext('admin-uid', adminClaims).firestore();
  assert.equal(lampRegistrationCollection, 'lamp_registrations');
  const record = {
    householdId: 'fixture', memberId: 'MixedCaseID', year: 2027, lampType: 'dou_deng',
    itemName: '斗燈', amount: 1200, status: 'registered', notes: '', amountPaid: 0, paidOn: '',
    registeredAt: serverTimestamp(), cancelledAt: null, createdAt: serverTimestamp(),
    createdBy: 'admin-uid', updatedAt: serverTimestamp(), updatedBy: 'admin-uid'
  };
  const attempts = await Promise.allSettled([
    createLampRegistration(db, record),
    createLampRegistration(db, { ...record, notes: '重複登記' })
  ]);
  assert.equal(attempts.filter(attempt => attempt.status === 'fulfilled').length, 1);
  assert.equal(attempts.find(attempt => attempt.status === 'rejected').reason.message, 'duplicate');

  await assertSucceeds(createLampRegistration(db, { ...record, year: 2028 }));
  const annual = query(collection(db, lampRegistrationCollection), where('year', '==', 2028));
  const results = await assertSucceeds(getDocs(annual));
  assert.deepEqual(results.docs.map(item => item.id), ['MixedCaseID_2028_dou_deng']);
  const ref = results.docs[0].ref;
  await assertSucceeds(updateDoc(ref, {
    amountPaid: 500, paidOn: '2028-01-10', updatedAt: serverTimestamp(), updatedBy: 'admin-uid'
  }));
  assert.equal((await getDoc(ref)).data().amountPaid, 500);
});
