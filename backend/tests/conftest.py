import os

from app.config.settings import get_settings

test_db_url = os.environ.get("TEST_DATABASE_URL")
if not test_db_url:
    base_url = get_settings().database_url
    test_db_url = base_url.rsplit("/", 1)[0] + "/veridox_test"

os.environ["DATABASE_URL"] = test_db_url
get_settings.cache_clear()
