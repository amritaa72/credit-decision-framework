"""Bootstrap the first administrator (run once, as the OWNER role; the API cannot create the first admin).
   ADMIN_EMAIL=... ADMIN_PASSWORD=... OWNER_DATABASE_URL=... python scripts/create_admin.py"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))
from sqlalchemy import create_engine, text
from app.security import hash_password

email, pw = os.environ["ADMIN_EMAIL"], os.environ["ADMIN_PASSWORD"]
if len(pw) < 12:
    sys.exit("password must be at least 12 characters")
with create_engine(os.environ["OWNER_DATABASE_URL"]).begin() as c:
    c.execute(text("INSERT INTO users(email,password_hash,role) VALUES(:e,:p,'admin')"), {"e": email, "p": hash_password(pw)})
print("admin created")
