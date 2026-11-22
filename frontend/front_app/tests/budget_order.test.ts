import test from 'node:test'
import assert from 'node:assert/strict'

import { moveById, moveVisibleById } from '../src/domain/budget/order.ts'

const items = () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

test('moveById перемещает элемент и не выходит за границы', () => {
    const list = items()
    assert.equal(moveById(list, 'b', 1), true)
    assert.deepEqual(list.map(item => item.id), ['a', 'c', 'b'])
    assert.equal(moveById(list, 'a', -1), false)
    assert.equal(moveById(list, 'b', 1), false)
})

test('moveVisibleById двигает к соседнему видимому, не переставляя скрытые', () => {
    const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }]
    const visible = ['b', 'c', 'e']

    assert.equal(moveVisibleById(list, visible, 'b', 1), true)
    assert.deepEqual(list.map(item => item.id), ['a', 'c', 'b', 'd', 'e'])

    assert.equal(moveVisibleById(list, ['c', 'b', 'e'], 'e', -1), true)
    assert.deepEqual(list.map(item => item.id), ['a', 'c', 'e', 'b', 'd'])
})
