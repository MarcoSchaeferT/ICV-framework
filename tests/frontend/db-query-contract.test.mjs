import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isDatabaseQueryResponse,
  isDatabaseQueryUrl,
} from '../../src/app/db_query_contract.ts';

const envelope = {
  relationName: 'page_visits',
  header: ['id', 'page_path', 'session_id'],
  isTruncated: false,
  rowLimit: null,
};

test('accepts successful row and series database envelopes', () => {
  assert.equal(isDatabaseQueryResponse({
    ...envelope,
    response: [{ id: 1, page_path: '/en' }],
    error: null,
  }), true);
  assert.equal(isDatabaseQueryResponse({
    ...envelope,
    response: { geometry: [], features: [[0.4]] },
    error: null,
  }), true);
});

test('accepts non-2xx database error envelopes and rejects partial payloads', () => {
  const failure = { ...envelope, response: null, error: 'Unknown relation' };
  assert.equal(isDatabaseQueryResponse(failure), true);
  assert.equal(isDatabaseQueryResponse({ ...failure, response: [] }), false);
  assert.equal(isDatabaseQueryResponse({ ...failure, error: '' }), false);
  assert.equal(isDatabaseQueryResponse({ error: 'Unknown relation' }), false);
  assert.equal(isDatabaseQueryResponse({ ...envelope, response: [], error: null, rowLimit: '100' }), false);
});

test('validates only the database query route', () => {
  assert.equal(isDatabaseQueryUrl('/api/getDataFromDB?relationName=page_visits'), true);
  assert.equal(isDatabaseQueryUrl('/api/getDataFromDB/'), true);
  assert.equal(isDatabaseQueryUrl('/api/getListOfRelationsDB'), false);
  assert.equal(isDatabaseQueryUrl('/api/getDataFromDBExtra'), false);
});
