import { DatabaseSync } from 'node:sqlite'

it('node:sqlite works under the test runner', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('create table t (v text)')
  db.prepare('insert into t values (?)').run('ok')
  expect(db.prepare('select v from t').get()).toEqual({ v: 'ok' })
})
