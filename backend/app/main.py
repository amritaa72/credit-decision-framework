import logging
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from .routers import admin, applications, auth, officer

log = logging.getLogger("cdf")
app = FastAPI(title="Credit Decision Framework (prototype)", version="0.1.0",
              docs_url="/docs")  # TODO(Stage 6): disable interactive docs in production deployments
for r in (auth.router, applications.router, officer.router, admin.router):
    app.include_router(r)


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    # Safe error handling: log the exception TYPE only (messages/params can contain personal data),
    # and give the client nothing about internals.
    log.error("unhandled error on %s %s: %s", request.method, request.url.path, type(exc).__name__)
    return JSONResponse({"detail": "Internal error; the request was not applied"}, status_code=500)


@app.get("/health")
def health():
    return {"status": "ok"}
