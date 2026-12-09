import asyncio
import logging
import os
from contextlib import asynccontextmanager, contextmanager
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text
from .config import get_settings
from .db import get_db
from .routers import admin, applications, auth
from .routers import applicant_portal, corrections, monitoring, officer_portal, policies, privacy, system_pipeline

log = logging.getLogger("cdf")
_db_session = contextmanager(get_db)


async def _submission_worker():
    """Poll SUBMITTED applications in live server mode and run the ML pipeline."""
    while True:
        try:
            with _db_session() as db:
                ids = [
                    r[0]
                    for r in db.execute(
                        text("SELECT id FROM applications WHERE status = 'SUBMITTED' ORDER BY created_at LIMIT 5")
                    ).all()
                ]
            for aid in ids:
                with _db_session() as db:
                    try:
                        system_pipeline.run_pipeline_for_application(db, aid)
                    except Exception as exc:
                        log.warning("background pipeline skipped app %s: %s", aid, type(exc).__name__)
        except Exception as exc:
            log.debug("worker poll skipped: %s", type(exc).__name__)
        await asyncio.sleep(1.5)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = None
    is_test = "PYTEST_CURRENT_TEST" in os.environ
    try:
        is_test = is_test or get_settings().database_url.endswith("_test")
    except Exception:
        is_test = True
    if not is_test:
        task = asyncio.create_task(_submission_worker())
    try:
        yield
    finally:
        if task:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass


app = FastAPI(title="Credit Decision Framework (prototype)", version="0.3.0",
              lifespan=lifespan,
              docs_url="/docs")  # TODO(Stage 6): disable interactive docs in production

# Stage 1-6 routers (officer_portal supersedes Stage 1 officer.py)
for r in (auth.router, applications.router, admin.router,
          applicant_portal.router, corrections.router, officer_portal.router,
          policies.router, privacy.router, monitoring.router, system_pipeline.router):
    app.include_router(r)


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    # Safe error handling: log the exception TYPE only (messages/params can contain
    # personal data), and give the client nothing about internals.
    log.error("unhandled error on %s %s: %s", request.method, request.url.path, type(exc).__name__)
    return JSONResponse({"detail": "Internal error; the request was not applied"}, status_code=500)


@app.get("/health")
def health():
    return {"status": "ok"}
