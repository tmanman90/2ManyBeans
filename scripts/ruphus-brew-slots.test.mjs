import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BREW_SLOTS,
  SLOT_KEYS,
  deviceForSourceBrewer,
  slotDevice,
  slotForDevice,
  slotMode,
  slotStoragePath,
  variantForSourceBrewer,
} from '../src/lib/brewSlots.js';
import { SLOT_KEYS as CONTRACT_SLOT_KEYS, SUPPORTED_METHODS, RECIPE_SLOTS } from '../src/lib/ruphus/contracts.js';
import { SLOT_DEFINITIONS } from '../src/lib/ruphus/legacyRecipeResolver.js';

test('brew slots: helpers throw on a slot or brewer the registry does not know', () => {
  for (const helper of [slotDevice, slotMode, slotStoragePath]) {
    assert.throws(() => helper('foo_hot'), RangeError);
    assert.throws(() => helper(undefined), RangeError);
    assert.throws(() => helper('toString'), RangeError);
  }
  assert.throws(() => slotForDevice('foo', 'hot'), RangeError);
  assert.throws(() => slotForDevice('espresso', 'iced'), RangeError);
  assert.throws(() => deviceForSourceBrewer('chemex'), RangeError);
  assert.throws(() => variantForSourceBrewer('foo'), RangeError);
});

test('brew slots: every slot round-trips through its device and mode', () => {
  for (const slotKey of SLOT_KEYS) {
    assert.equal(slotForDevice(slotDevice(slotKey), slotMode(slotKey)), slotKey);
    assert.deepEqual(slotStoragePath(slotKey), [...BREW_SLOTS[slotKey].path]);
  }
  assert.deepEqual(slotStoragePath('v60_hot'), ['handBrewRecipes', 'v60']);
  assert.deepEqual(slotStoragePath('kalita_iced'), ['handBrewIcedRecipes', 'kalita']);
});

test('brew slots: source brewers map to the device and variant they run on', () => {
  assert.deepEqual([deviceForSourceBrewer('v60'), variantForSourceBrewer('v60')], ['v60', 'classic']);
  assert.deepEqual([deviceForSourceBrewer('switch'), variantForSourceBrewer('switch')], ['v60', 'switch']);
  assert.deepEqual([deviceForSourceBrewer('kalita'), variantForSourceBrewer('kalita')], ['kalita', 'wave']);
});

test('brew slots: the agent contracts read their slot lists from the registry', () => {
  assert.equal(CONTRACT_SLOT_KEYS, SLOT_KEYS);
  assert.equal(RECIPE_SLOTS, SLOT_KEYS);
  assert.equal(SLOT_DEFINITIONS, BREW_SLOTS);
  assert.deepEqual(SLOT_KEYS.slice(0, 6), ['aiden', 'v60_hot', 'v60_iced', 'kalita_hot', 'kalita_iced', 'espresso']);
  assert.deepEqual(SUPPORTED_METHODS.slice(0, 4), ['aiden', 'v60', 'kalita', 'espresso']);
});
