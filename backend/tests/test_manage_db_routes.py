"""Exercise the Flask dispatch path for database administration routes."""

import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from flask import Flask

from backend.routes.manageDB import route_manageDB as manage_module
from backend.routes.getDataFromDB import route_getListOfRelationsDB as discovery_module
from backend.routes.setEntryToTable import route_setEntryToTable as set_entry_module


STAGING_RELATION = "_davis_upload_0123456789abcdef0123456789abcdef"


class ManageDbRouteTests(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        app.register_blueprint(manage_module.route_manageDB, url_prefix='/api/manageDB')
        app.register_blueprint(discovery_module.route_getListOfRelationsDB, url_prefix='/api/getListOfRelationsDB')
        self.client = app.test_client()

    def test_list_relations_returns_json(self):
        relations = [
            {'table_name': 'observations', 'row_count': 12},
            {'table_name': STAGING_RELATION, 'row_count': 0},
        ]
        with patch.object(manage_module, 'query_raw', new=AsyncMock(return_value=relations)):
            response = self.client.get('/api/manageDB')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), [relations[0]])

    def test_dataset_discovery_hides_upload_staging_relation(self):
        relations = [
            {'table_name': 'observations'},
            {'table_name': STAGING_RELATION},
        ]
        with patch.object(discovery_module, 'query_raw', new=AsyncMock(return_value=relations)):
            response = self.client.get('/api/getListOfRelationsDB')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {'observations': 'observations'})

    def test_delete_requires_relation_name(self):
        with patch.object(manage_module, 'execute_raw', new=AsyncMock()) as execute:
            response = self.client.delete('/api/manageDB')

        self.assertEqual(response.status_code, 400)
        execute.assert_not_awaited()

    def test_delete_rejects_upload_staging_relation(self):
        with patch.object(manage_module, 'execute_raw', new=AsyncMock()) as execute:
            response = self.client.delete(f'/api/manageDB?relationName={STAGING_RELATION}')

        self.assertEqual(response.status_code, 403)
        execute.assert_not_awaited()

    def test_list_relations_includes_page_visits(self):
        relations = [
            {'table_name': 'observations', 'row_count': 12},
            {'table_name': 'page_visits', 'row_count': 5},
            {'table_name': STAGING_RELATION, 'row_count': 0},
        ]
        with patch.object(manage_module, 'query_raw', new=AsyncMock(return_value=relations)):
            response = self.client.get('/api/manageDB')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), [relations[0], relations[1]])

    def test_dataset_discovery_hides_page_visits(self):
        relations = [
            {'table_name': 'observations'},
            {'table_name': 'page_visits'},
            {'table_name': STAGING_RELATION},
        ]
        with patch.object(discovery_module, 'query_raw', new=AsyncMock(return_value=relations)):
            response = self.client.get('/api/getListOfRelationsDB')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {'observations': 'observations'})

    def test_ensure_page_visits_exists_queries_information_schema_directly(self):
        with (
            patch.object(set_entry_module, 'query_raw', new=AsyncMock(return_value=[{'?column?': 1}])) as query_mock,
            patch.object(set_entry_module, 'create_page_visits_relation', new=AsyncMock()) as create_mock,
        ):
            asyncio.run(set_entry_module.ensure_page_visits_exists())

        query_mock.assert_awaited_once()
        sql_arg, params_arg = query_mock.await_args.args
        self.assertIn('information_schema.tables', sql_arg)
        self.assertEqual(params_arg, ('public', 'page_visits'))
        create_mock.assert_not_awaited()

        with (
            patch.object(set_entry_module, 'query_raw', new=AsyncMock(return_value=[])) as query_mock,
            patch.object(set_entry_module, 'create_page_visits_relation', new=AsyncMock()) as create_mock,
        ):
            asyncio.run(set_entry_module.ensure_page_visits_exists())

        query_mock.assert_awaited_once()
        create_mock.assert_awaited_once()


if __name__ == '__main__':
    unittest.main()
