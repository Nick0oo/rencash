import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canAccess } from '../server/merchant-access.ts';

const sellerA = { userId: 'user-a', memberships: [{ merchantId: 'a', role: 'seller', active: true }] };
const adminA = { userId: 'admin-a', memberships: [{ merchantId: 'a', role: 'admin', active: true }] };
const read = (merchantId, sellerId, collectionMerchant = merchantId) => ({
  action: 'collection.read', merchantId, collection: { merchantId: collectionMerchant, sellerId },
});

test('seller creates and reads only own collections in their merchant', () => {
  assert.equal(canAccess(sellerA, { action: 'collection.create', merchantId: 'a' }), true);
  assert.equal(canAccess(sellerA, read('a', 'user-a')), true);
  assert.equal(canAccess(sellerA, read('a', 'another-seller')), false);
  assert.equal(canAccess(sellerA, read('a', 'user-a', 'b')), false);
  assert.equal(canAccess(sellerA, { action: 'collection.create', merchantId: 'b' }), false);
});

test('admin can read merchant collections and manage only their merchant', () => {
  assert.equal(canAccess(adminA, read('a', 'another-seller')), true);
  assert.equal(canAccess(adminA, read('a', 'another-seller', 'b')), false);
  assert.equal(canAccess(adminA, { action: 'collection.create', merchantId: 'a' }), true);
  for (const action of ['team.manage', 'reports.read', 'billing.read']) {
    assert.equal(canAccess(adminA, { action, merchantId: 'a' }), true);
    assert.equal(canAccess(adminA, { action, merchantId: 'b' }), false);
    assert.equal(canAccess(sellerA, { action, merchantId: 'a' }), false);
  }
});

test('role follows the selected merchant, with no authorization from inactive or ambiguous memberships', () => {
  const multimerchant = {
    ...sellerA,
    memberships: [...sellerA.memberships, { merchantId: 'b', role: 'admin', active: true }],
  };
  assert.equal(canAccess(multimerchant, { action: 'team.manage', merchantId: 'a' }), false);
  assert.equal(canAccess(multimerchant, { action: 'team.manage', merchantId: 'b' }), true);
  const inactive = { ...adminA, memberships: [{ ...adminA.memberships[0], active: false }] };
  const duplicate = { ...adminA, memberships: [...adminA.memberships, ...sellerA.memberships] };
  assert.equal(canAccess(inactive, read('a', 'another-seller')), false);
  assert.equal(canAccess(duplicate, read('a', 'another-seller')), false);
  assert.equal(canAccess(null, read('a', 'another-seller')), false);
});

test('unsupported actions and roles do not grant access', () => {
  assert.equal(canAccess(adminA, { action: 'collection.delete', merchantId: 'a' }), false);
  const unknown = { ...adminA, memberships: [{ ...adminA.memberships[0], role: 'owner' }] };
  assert.equal(canAccess(unknown, { action: 'collection.create', merchantId: 'a' }), false);
  assert.equal(canAccess(unknown, read('a', 'admin-a')), false);
});
