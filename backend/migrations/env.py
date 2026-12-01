import os
from alembic import context
from sqlalchemy import create_engine

# Migrations run as the OWNER role, never as the runtime role.
url = os.environ["OWNER_DATABASE_URL"]


def run():
    with create_engine(url).connect() as conn:
        context.configure(connection=conn, target_metadata=None)
        with context.begin_transaction():
            context.run_migrations()


run()
