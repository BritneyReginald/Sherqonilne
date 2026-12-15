from flask import Flask, render_template, request, redirect, url_for, session, flash, jsonify, send_file, abort
from flask_sqlalchemy import SQLAlchemy
from flask_mail import Mail, Message
from datetime import date, timedelta
from datetime import datetime, timedelta
import json
import hmac
import hashlib
import base64
import time
import os
import io
from fpdf import FPDF  # Pure Python PDF generation - works perfectly on Python 3.14
from werkzeug.utils import secure_filename
from werkzeug.security import check_password_hash
from sqlalchemy import inspect, text
import bcrypt

app = Flask(__name__)

# --- AUTO-LOGIN BYPASS ---
#@app.before_request
#def bypass_login():
#   @ session['admin_logged_in'] = True

# --- LOGIN RULES ---
# Opening the Fire app link directly: no login page, the admin goes straight in.
# Arriving from SHERQ Online (e.g. its /login/inspector page): login is still required.
# We know where someone came from by the browser's Referer header; once a visitor has
# come from SHERQ Online, the rest of their session keeps asking for login.
SHERQ_ONLINE_HOSTS = [h.strip().lower() for h in os.environ.get(
    'SHERQ_ONLINE_HOSTS',
    'ohs-online-web-hsc0c5a6f2d2ghg8.southafricanorth-01.azurewebsites.net,ohs.sherq.co.za,client.sherq.co.za'
).split(',') if h.strip()]


def came_from_sherq_online():
    from urllib.parse import urlparse
    referrer_host = (urlparse(request.referrer or '').hostname or '').lower()
    return referrer_host in SHERQ_ONLINE_HOSTS


# The admin's own address: anyone opening the app on these addresses never sees a login page.
ADMIN_BYPASS_HOSTS = [h.strip().lower() for h in os.environ.get(
    'ADMIN_BYPASS_HOSTS', 'fire.sherq.co.za'
).split(',') if h.strip()]


def on_admin_address():
    return (request.host or '').split(':')[0].lower() in ADMIN_BYPASS_HOSTS


# Old Azure address (on stickers printed before the domain change): send people to fire.sherq.co.za
OLD_APP_HOSTS = [h.strip().lower() for h in os.environ.get(
    'OLD_APP_HOSTS', 'ohs-online-fire-a2a2duhchxd2cjcg.southafricanorth-01.azurewebsites.net'
).split(',') if h.strip()]
MAIN_APP_ADDRESS = os.environ.get('MAIN_APP_ADDRESS', 'https://fire.sherq.co.za').rstrip('/')


@app.before_request
def move_old_address_to_domain():
    if request.method == 'GET' and (request.host or '').split(':')[0].lower() in OLD_APP_HOSTS:
        return redirect(MAIN_APP_ADDRESS + request.full_path.rstrip('?'), code=301)


@app.before_request
def remember_sherq_online_visitors():
    # Local testing only (run_local_test.py sets this): everyone gets the login page
    if os.environ.get('ALWAYS_REQUIRE_LOGIN') == '1' and not session.get('login_required'):
        session.pop('admin_logged_in', None)
        session['login_required'] = True
    # 1. Came from SHERQ Online (ohs.sherq.co.za/login/inspector): must ALWAYS log in on our
    #    login page, on any address (also fire.sherq.co.za). They get the Logout button.
    if came_from_sherq_online():
        session.pop('admin_logged_in', None)
        session.pop('username', None)
        clear_site_session()
        session['login_required'] = True
        return None
    # 2. Admin typing / bookmarking fire.sherq.co.za: no login at all, no Logout button.
    if on_admin_address():
        if not request.referrer:
            session.pop('login_required', None)   # opened directly, so this is the admin
        if not session.get('login_required'):
            session['admin_logged_in'] = True
            session['username'] = session.get('username') or 'Admin'
            clear_site_session()   # the admin sees every site
        return None


@app.route('/', methods=['GET'])
def home():
    return render_template('scan_landing.html')
app.secret_key = 'reginald_sherq_secret_key_2026'
app.config['SESSION_PERMANENT'] = False

# --- EMAIL CONFIGURATION ---
app.config['MAIL_SERVER'] = 'smtp.gmail.com'
app.config['MAIL_PORT'] = 587
app.config['MAIL_USE_TLS'] = True
app.config['MAIL_USERNAME'] = 'olwethuthandeka7@gmail.com'
app.config['MAIL_PASSWORD'] = 'vkjtvipazvubycsl'  # Your verified Google App Password
mail = Mail(app)

# Database Configuration
# Database Configuration
db_url = os.environ.get('DATABASE_URL')
if not db_url:
    db_url = 'postgresql+psycopg2://postgres:Simangele21%40@localhost:5433/SHERQ'

app.config['SQLALCHEMY_DATABASE_URI'] = db_url
app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False

# Login-only connection to Resego's SHERQ Online database (ohs-online), where the
# inspector accounts live. Set AUTH_DATABASE_URL on Azure; leave it unset locally
# and login falls back to your own database.
auth_db_url = os.environ.get('AUTH_DATABASE_URL')
if auth_db_url:
    app.config['SQLALCHEMY_BINDS'] = {'auth': auth_db_url}

UPLOAD_FOLDER = 'static/uploads'
app.config['UPLOAD_FOLDER'] = UPLOAD_FOLDER
app.config['MAX_CONTENT_LENGTH'] = 25 * 1024 * 1024  # allow phone photos up to 25MB

if not os.path.exists(UPLOAD_FOLDER):
    os.makedirs(UPLOAD_FOLDER)

db = SQLAlchemy(app)

# --- DATABASE MODELS ---
class Extinguisher(db.Model):
    __tablename__ = 'extinguishers'
    id_extinguishers = db.Column(db.Integer, primary_key=True)
    qr_code_id = db.Column(db.String(50))
    extinguisher_type = db.Column(db.String(100))
    unit_weight = db.Column(db.String(20))
    authorized_location = db.Column(db.String(255))
    status = db.Column(db.String(50))
    last_comment = db.Column(db.Text, name='last_ispection_date')
    site_id = db.Column(db.Integer, index=True)   # which client site (sites.id) owns it

class HoseReel(db.Model):
    __tablename__ = 'hose_reels'
    id = db.Column(db.Integer, primary_key=True)
    qr_code_id = db.Column(db.String(50))
    authorized_location = db.Column(db.String(255))
    status = db.Column(db.String(50))
    unit_weight = db.Column(db.String(20))
    site_id = db.Column(db.Integer, index=True)   # which client site (sites.id) owns it

class Hydrant(db.Model):
    __tablename__ = 'hydrants'
    id = db.Column(db.Integer, primary_key=True)
    qr_code_id = db.Column(db.String(50))
    authorized_location = db.Column(db.String(255))
    status = db.Column(db.String(50))
    unit_weight = db.Column(db.String(20))
    site_id = db.Column(db.Integer, index=True)   # which client site (sites.id) owns it

class InspectionReport(db.Model):
    __tablename__ = 'inspection_reports'
    id = db.Column(db.Integer, primary_key=True)
    qr_code_id = db.Column(db.String(50))
    inspector_name = db.Column(db.String(100))
    inspection_date = db.Column(db.Date)
    due_date = db.Column(db.Date)
    category = db.Column(db.String(50))
    responses = db.Column(db.Text)
    report_status = db.Column(db.String(50), default='Created')
    deleted_at = db.Column(db.Date, nullable=True)
    site_id = db.Column(db.Integer, index=True)   # copied from the equipment's site

# Photo taken during an inspection. Stored in the database (not as a file) because files saved
# inside the app on Azure are wiped on every deploy/restart.
class InspectionPhoto(db.Model):
    __tablename__ = 'inspection_photos'
    id = db.Column(db.Integer, primary_key=True)
    report_id = db.Column(db.Integer, index=True, nullable=False)
    filename = db.Column(db.String(255))
    mimetype = db.Column(db.String(100))
    data = db.Column(db.LargeBinary, nullable=False)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

# Electronic signature captured on the checklist (stored as a PNG in the database)
class InspectionSignature(db.Model):
    __tablename__ = 'inspection_signatures'
    id = db.Column(db.Integer, primary_key=True)
    report_id = db.Column(db.Integer, index=True, nullable=False)
    signer_name = db.Column(db.String(150))
    data = db.Column(db.LargeBinary, nullable=False)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

# --- NEW: EMPLOYEE & USER MANAGEMENT SCHEMA ---
# Why an asset was made inactive (or active again), kept so everyone can see it
class AssetStatusNote(db.Model):
    __tablename__ = 'asset_status_notes'
    id = db.Column(db.Integer, primary_key=True)
    qr_code_id = db.Column(db.String(50), nullable=False, index=True)
    action = db.Column(db.String(20), nullable=False)   # 'Inactive' or 'Active'
    reason = db.Column(db.Text)
    done_by = db.Column(db.String(150))
    created_at = db.Column(db.DateTime, default=datetime.utcnow)


class Employee(db.Model):
    __tablename__ = 'employees'
    id = db.Column(db.Integer, primary_key=True)
    employee_number = db.Column(db.String(50), unique=True, nullable=False)
    full_name = db.Column(db.String(150), nullable=False)
    email = db.Column(db.String(100))
    role = db.Column(db.String(50), default='Inspector')
    
    # Links the relationship so SQLAlchemy knows the table order
    users = db.relationship('User', backref='employee_ref', lazy=True)

class User(db.Model):
    __tablename__ = 'users'
    user_id = db.Column(db.Integer, primary_key=True)
    employee_number = db.Column(db.String(50), db.ForeignKey('employees.employee_number'), nullable=False)
    username = db.Column(db.String(50), unique=True, nullable=False)
    password_hash = db.Column(db.String(255), nullable=False)

# --- HELPER FUNCTIONS ---
def report_has_findings(report):
    """True when any checklist question on the report was answered NO (a finding / problem)."""
    try:
        data = json.loads(report.responses or '{}')
    except Exception:
        return False
    if not isinstance(data, dict):
        return False
    for key, value in data.items():
        if str(key).endswith('_comment'):
            continue
        if isinstance(value, str) and value.strip().lower() == 'no':
            return True
    return False


# Lets the pages ask has_findings(report) to colour a row red
app.jinja_env.globals['has_findings'] = report_has_findings


def count_reports_with_findings():
    return sum(1 for r in reports_q().filter(InspectionReport.deleted_at.is_(None)).all() if report_has_findings(r))


def get_unit_and_category(qr_id):
    unit = Extinguisher.query.filter_by(qr_code_id=qr_id).first()
    category = 'Fire Extinguisher'
    if not unit:
        unit = HoseReel.query.filter_by(qr_code_id=qr_id).first()
        category = 'Fire Hose Reel'
    if not unit:
        unit = Hydrant.query.filter_by(qr_code_id=qr_id).first()
        category = 'Fire Hydrant'
    return unit, category

# --- DUPLICATE SUBMISSION GUARD ---
def find_duplicate_report(qr_code_id, inspector_name, inspection_date, category, responses_json):
    """Returns an identical, non-deleted report (same unit, inspector, date, type and answers) if one
    already exists. Stops double-taps on Submit and page refreshes from creating copies."""
    return InspectionReport.query.filter(
        InspectionReport.qr_code_id == qr_code_id,
        InspectionReport.inspector_name == inspector_name,
        InspectionReport.inspection_date == inspection_date,
        InspectionReport.category == category,
        InspectionReport.responses == responses_json,
        InspectionReport.deleted_at.is_(None),
    ).order_by(InspectionReport.id.desc()).first()


# --- INSPECTION PHOTO HELPERS ---
with app.app_context():
    try:
        InspectionPhoto.__table__.create(db.engine, checkfirst=True)
    except Exception as e:
        print("Could not create inspection_photos table:", e)
    try:
        InspectionSignature.__table__.create(db.engine, checkfirst=True)
    except Exception as e:
        print("Could not create inspection_signatures table:", e)
    try:
        AssetStatusNote.__table__.create(db.engine, checkfirst=True)
    except Exception as e:
        print("Could not create asset_status_notes table:", e)


# --- SITES: each client (e.g. Claremont) only sees its own site's equipment and reports ---
SITE_TABLES = ('extinguishers', 'hose_reels', 'hydrants')


def ensure_site_columns():
    """Adds a site_id column to the equipment and report tables if it is not there yet."""
    insp = inspect(db.engine)
    for table in SITE_TABLES + ('inspection_reports',):
        try:
            cols = {c['name'] for c in insp.get_columns(table)}
        except Exception:
            continue
        if 'site_id' not in cols:
            with db.engine.begin() as conn:
                conn.execute(text(f'ALTER TABLE {table} ADD COLUMN site_id INTEGER'))
            print(f"Added site_id column to {table}")


def fill_report_sites():
    """Reports without a site get the site of their equipment (matched by QR ID)."""
    with db.engine.begin() as conn:
        for table in SITE_TABLES:
            conn.execute(text(f"""
                UPDATE inspection_reports
                SET site_id = (SELECT x.site_id FROM {table} x
                               WHERE x.qr_code_id = inspection_reports.qr_code_id AND x.site_id IS NOT NULL LIMIT 1)
                WHERE site_id IS NULL
                  AND EXISTS (SELECT 1 FROM {table} x
                              WHERE x.qr_code_id = inspection_reports.qr_code_id AND x.site_id IS NOT NULL)
            """))


# One-time move: everything that existed before sites were added belongs to Claremont.
EXISTING_DATA_SITE_NAME = os.environ.get('EXISTING_DATA_SITE_NAME', 'Claremount')
# The site that owns all data from before sites existed: "Claremount", id 5 in SHERQ Online's sites table
EXISTING_DATA_SITE_ID = os.environ.get('EXISTING_DATA_SITE_ID', '5')
ONE_TIME_MARKER = 'existing_data_to_first_site'


def assign_existing_data_once():
    """Marks all equipment and reports that have no site as Claremont's. Runs only once, ever."""
    with db.engine.begin() as conn:
        conn.execute(text("CREATE TABLE IF NOT EXISTS fire_app_migrations (name VARCHAR(100) PRIMARY KEY, done_at TIMESTAMP)"))
        if conn.execute(text("SELECT 1 FROM fire_app_migrations WHERE name = :n"), {'n': ONE_TIME_MARKER}).first():
            return  # already done before
    sites_engine = db.engines['auth'] if auth_db_url else db.engine
    with sites_engine.connect() as conn:
        matches = []
        if EXISTING_DATA_SITE_ID and EXISTING_DATA_SITE_ID.isdigit():
            # Use the exact site id (safest: spelling does not matter)
            matches = conn.execute(text("SELECT id, name FROM sites WHERE id = :sid"),
                                   {'sid': int(EXISTING_DATA_SITE_ID)}).fetchall()
        if not matches:
            matches = conn.execute(text("SELECT id, name FROM sites WHERE LOWER(TRIM(name)) = LOWER(:n)"),
                                   {'n': EXISTING_DATA_SITE_NAME}).fetchall()
        if not matches:
            matches = conn.execute(text("SELECT id, name FROM sites WHERE LOWER(name) LIKE LOWER(:n)"),
                                   {'n': '%' + EXISTING_DATA_SITE_NAME + '%'}).fetchall()
    if len(matches) != 1:
        print(f"Existing data NOT assigned: found {len(matches)} sites matching '{EXISTING_DATA_SITE_NAME}'")
        return
    site_id, site_name = matches[0]
    with db.engine.begin() as conn:
        for table in SITE_TABLES + ('inspection_reports',):
            conn.execute(text(f"UPDATE {table} SET site_id = :sid WHERE site_id IS NULL"), {'sid': site_id})
        conn.execute(text("INSERT INTO fire_app_migrations (name, done_at) VALUES (:n, :t)"),
                     {'n': ONE_TIME_MARKER, 't': datetime.utcnow()})
    print(f"Existing equipment and reports assigned to site {site_id} ({site_name})")


with app.app_context():
    try:
        ensure_site_columns()
        fill_report_sites()
    except Exception as e:
        print("Could not prepare site columns:", e)
    try:
        assign_existing_data_once()
    except Exception as e:
        print("Could not assign existing data to a site:", e)


def current_site_ids():
    """The logged-in person's site(s), e.g. [3] or [3, 5]. None means 'all sites' (admin and RSS staff)."""
    if not session.get('admin_logged_in'):
        return None
    ids = session.get('site_ids')
    return [int(i) for i in ids] if ids else None


def current_site_id():
    """The site new equipment goes to when the person has exactly one site."""
    ids = current_site_ids()
    return ids[0] if ids else None


def site_allowed(site_id):
    ids = current_site_ids()
    return ids is None or site_id in ids


def site_filter(query, model):
    ids = current_site_ids()
    return query.filter(model.site_id.in_(ids)) if ids else query


def reports_q():
    return site_filter(InspectionReport.query, InspectionReport)


def report_or_404(report_id):
    report = InspectionReport.query.get_or_404(report_id)
    if not site_allowed(report.site_id):
        abort(404)
    return report


def unit_or_404(qr_id):
    unit, category = get_unit_and_category(qr_id)
    if unit is None or not site_allowed(unit.site_id):
        abort(404)
    return unit, category


def scan_unit(qr_id):
    """For the scan / inspection pages: someone logged in only reaches their own site's equipment."""
    unit, category = get_unit_and_category(qr_id)
    if unit is not None and not site_allowed(unit.site_id):
        return None, None
    return unit, category


def clear_site_session():
    for key in ('site_id', 'site_ids', 'sites', 'site_name', 'role'):
        session.pop(key, None)


def set_site_session(sites):
    """sites: [(id, name), ...] the person belongs to. Empty list = all sites (admin / RSS staff)."""
    for key in ('site_id', 'site_ids', 'sites', 'site_name'):
        session.pop(key, None)
    if sites:
        session['site_ids'] = [int(i) for i, _ in sites]
        session['sites'] = [[int(i), n] for i, n in sites]
        session['site_name'] = ', '.join(n or f'Site {i}' for i, n in sites)


def save_inspection_signature(report_id, data_url, signer_name):
    """Stores the signature drawn on the form (sent as a base64 PNG data URL)."""
    import base64
    prefix = 'data:image/png;base64,'
    if not data_url or not data_url.startswith(prefix):
        return None
    try:
        png = base64.b64decode(data_url[len(prefix):], validate=True)
    except Exception:
        return None
    if not png or len(png) > 2 * 1024 * 1024:
        return None
    sig = InspectionSignature(report_id=report_id, signer_name=(signer_name or '').strip(), data=png)
    db.session.add(sig)
    return sig


def get_report_signature(report_id):
    return InspectionSignature.query.filter_by(report_id=report_id).order_by(InspectionSignature.id.desc()).first()


@app.route('/report_signature/<int:report_id>')
def report_signature(report_id):
    report_or_404(report_id)
    sig = get_report_signature(report_id)
    if not sig:
        return "No signature", 404
    return send_file(io.BytesIO(sig.data), mimetype='image/png', download_name=f'signature_{report_id}.png')


def save_inspection_photo(report_id, uploaded_file):
    """Shrinks a phone photo (max 1600px, JPEG) and stores it against the report.
    PDFs and anything Pillow can't open are stored as-is."""
    if not uploaded_file or not uploaded_file.filename:
        return None
    raw = uploaded_file.read()
    if not raw:
        return None
    filename = secure_filename(uploaded_file.filename) or 'photo'
    mimetype = uploaded_file.mimetype or 'application/octet-stream'
    data = raw
    if mimetype.startswith('image/') or not filename.lower().endswith('.pdf'):
        try:
            from PIL import Image, ImageOps
            img = Image.open(io.BytesIO(raw))
            img = ImageOps.exif_transpose(img)
            if img.mode not in ('RGB', 'L'):
                img = img.convert('RGB')
            img.thumbnail((1600, 1600))
            out = io.BytesIO()
            img.save(out, format='JPEG', quality=80, optimize=True)
            data = out.getvalue()
            mimetype = 'image/jpeg'
            filename = filename.rsplit('.', 1)[0] + '.jpg'
        except Exception as e:
            print("Photo could not be processed, storing original:", e)
    photo = InspectionPhoto(report_id=report_id, filename=filename, mimetype=mimetype, data=data)
    db.session.add(photo)
    return photo


def get_report_photo(report_id):
    return InspectionPhoto.query.filter_by(report_id=report_id).order_by(InspectionPhoto.id.desc()).first()


@app.route('/report_photo/<int:report_id>')
def report_photo(report_id):
    report_or_404(report_id)
    photo = get_report_photo(report_id)
    if not photo:
        return "No photo", 404
    return send_file(io.BytesIO(photo.data), mimetype=photo.mimetype or 'image/jpeg',
                     download_name=photo.filename or f'report_{report_id}.jpg')


# --- CUSTOM FPDF DESIGN CLASS ---
class SHERQ_PDF(FPDF):
    def header(self):
        self.set_fill_color(26, 54, 93)  # Navy blue background
        self.rect(0, 0, 210, 38, 'F')
        self.set_text_color(255, 255, 255)
        self.set_font("Helvetica", "B", 18)
        self.cell(0, 12, "OFFICIAL INSPECTION RECORD", align="C", ln=True)
        self.set_font("Helvetica", "", 10)
        self.cell(0, 4, "REGINALD SHERQ SERVICES", align="C", ln=True)
        self.ln(12)

    def footer(self):
        self.set_y(-15)
        self.set_font("Helvetica", "I", 8)
        self.set_text_color(160, 174, 192)
        self.cell(0, 10, "Generated by REGINALD SHERQ SERVICES", align="C")

# --- INJECTED GLOBAL FRONTEND CSS OVERRIDES ---
@app.context_processor
def inject_custom_css():
    css_fix = """
    <style>
    .modal-content, [id*="edit"], [class*="edit"], form[action*="edit"], form[action*="update"] {
        background-color: #ffffff !important;
        opacity: 1 !important;
    }
    .modal, .modal-dialog, [id*="edit"] {
        z-index: 99999 !important;
        position: relative;
    }
    input, select, textarea {
        pointer-events: auto !important;
        position: relative !important;
        z-index: 999999 !important;
        background-color: #ffffff !important;
        color: #000000 !important;
    }
    </style>
    """
    return dict(custom_css_override=css_fix)

# --- EMAIL ROUTE WITH PDF ATTACHMENT ---
@app.route('/send_report_email/<int:report_id>', methods=['POST'])
def send_report_email(report_id):
    if not session.get('admin_logged_in'):
        return jsonify({"success": False, "error": "Unauthorized"}), 403
    data = request.get_json()
    recipient = data.get('email')
    if not recipient:
        return jsonify({"success": False, "error": "No recipient email provided."}), 400

    report = report_or_404(report_id)
    unit, category = get_unit_and_category(report.qr_code_id)
    responses = json.loads(report.responses)
    current_questions = {
        'q1': 'Is it mounted correctly?', 'q2': 'Is it visible?', 'q3': 'No physical damage?',
        'q4': 'Instructions legible?', 'q5': 'Safety pin in place?', 'q6': 'Tamper seal intact?',
        'q7': 'Pressure gauge green?', 'q8': 'Full weight?', 'q9': 'Hose clear?',
        'q10': 'Service tag present?', 'q11': 'Serviced in 12 months?', 'q12': 'Correct risk type?',
        'h1': 'Hose accessible?', 'h2': 'Signage visible?', 'h3': 'Hose good condition?',
        'h4': 'Drum secure?', 'h5': 'Valve opens?', 'h6': 'Water pressure OK?',
        'h7': 'Unwinds smoothly?', 'h8': 'Nozzle works?', 'h9': 'Tags updated?', 'h10': 'Tested recently?',
        'y1': 'Hydrant accessible?', 'y2': 'Clear signage?', 'y3': '1m clearance?', 'y4': 'No damage?',
        'y5': 'Caps present?', 'y6': 'Threads clean?', 'y7': 'Properly painted?', 'y8': 'Valve smooth?',
        'y9': 'No leakage?', 'y10': 'Stems good?', 'y11': 'Reliable supply?', 'y12': 'Pressure adequate?',
        'y13': 'Flow test done?', 'y14': 'Couplings compatible?', 'y15': 'Gaskets good?', 'y16': 'Leak-free use?',
        'y17': 'Drains properly?', 'y18': 'No pooling?', 'y19': 'Compliant?', 'y20': 'Inspected recently?',
        'y21': 'Records updated?', 'y22': 'Maintenance records available?', 'y23': 'Serviced regularly?', 'y24': 'Repairs required?'
    }
    
    if report.category and "Recovery" in report.category:
        for key in responses.keys():
            if key not in current_questions:
                current_questions[key] = key

    try:
        pdf_bytes = build_reports_pdf([report])

        subject_heading = f"Reginald SHERQ | Download Official Inspection Report for {report.qr_code_id}"
        msg = Message(subject=subject_heading, sender=app.config['MAIL_USERNAME'], recipients=[recipient])
        msg.body = f"Good day,\n\nPlease find attached the official completed inspection report PDF file for {category}.\n\nBest Regards,\nReginald SHERQ Management System"
        msg.attach(filename=f"Inspection_Report_{report.qr_code_id}.pdf", content_type="application/pdf", data=pdf_bytes)
        mail.send(msg)
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)})

@app.route('/view_report/<int:report_id>')
def view_report(report_id):
    report = report_or_404(report_id)
    unit, category = get_unit_and_category(report.qr_code_id)
    responses = json.loads(report.responses)
    current_questions = {
        'q1': 'Is it mounted correctly?', 'q2': 'Is it visible?', 'q3': 'No physical damage?',
        'q4': 'Instructions legible?', 'q5': 'Safety pin in place?', 'q6': 'Tamper seal intact?',
        'q7': 'Pressure gauge green?', 'w8': 'Full weight?', 'q9': 'Hose clear?',
        'q10': 'Service tag present?', 'q11': 'Serviced in 12 months?', 'q12': 'Correct risk type?',
        'h1': 'Hose accessible?', 'h2': 'Signage visible?', 'h3': 'Hose good condition?',
        'h4': 'Drum secure?', 'h5': 'Valve opens?', 'h6': 'Water pressure OK?',
        'h7': 'Unwinds smoothly?', 'h8': 'Nozzle works?', 'h9': 'Tags updated?', 'h10': 'Tested recently?',
        'y1': 'Hydrant accessible?', 'y2': 'Clear signage?', 'y3': '1m clearance?', 'y4': 'No damage?',
        'y5': 'Caps present?', 'y6': 'Threads clean?', 'y7': 'Properly painted?', 'y8': 'Valve smooth?',
        'y9': 'No leakage?', 'y10': 'Stems good?', 'y11': 'Reliable supply?', 'y12': 'Pressure adequate?',
        'y13': 'Flow test done?', 'y14': 'Couplings compatible?', 'y15': 'Gaskets good?', 'y16': 'Leak-free use?',
        'y17': 'Drains properly?', 'y18': 'No pooling?', 'y19': 'Compliant?', 'y20': 'Inspected recently?',
        'y21': 'Records updated?', 'y22': 'Maintenance records available?', 'y23': 'Serviced regularly?', 'y24': 'Repairs required?'
    }

    if report.category and "Recovery" in report.category:
        for key in responses.keys():
            if key not in current_questions:
                current_questions[key] = key

    return render_template('view_report.html', report=report, unit=unit, responses=responses, current_questions=current_questions, photo=get_report_photo(report.id), signature=get_report_signature(report.id))

@app.route('/admin/alerts')
def admin_alerts():
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    raw_alerts = reports_q().filter(InspectionReport.category.like('%Recovery%'), InspectionReport.deleted_at.is_(None)).order_by(InspectionReport.inspection_date.desc()).all()
    misplaced_alerts = []
    for alert in raw_alerts:
        try:
            res_data = json.loads(alert.responses)
            if res_data.get("Superseded By Report"):
                continue  # this alert was attended and replaced by a newer recovery log
            if res_data.get("Is Unit Returned To Authorized Position?") == "NO" or alert.report_status == 'In Progress':
                asset_obj, cat = get_unit_and_category(alert.qr_code_id)
                loc = asset_obj.authorized_location if asset_obj else "System Track Misplaced"
                misplaced_alerts.append({
                    'id': alert.id,
                    'report_status': alert.report_status,
                    'qr_code_id': alert.qr_code_id, 'authorized_location': loc, 'inspector_name': alert.inspector_name,
                    'comments': res_data.get("Operational Comments / Reason for Move", "No operational obstacle reported."),
                    'responsible': res_data.get("Reported Escalation Manager", "Management Response Team"),
                    'due_date': res_data.get("Expected Target Resolution Date", "Immediate Attention Required")
                })
        except Exception:
            continue
    return render_template('alerts.html', misplaced_alerts=misplaced_alerts)

@app.route('/admin/resolve_alert/<int:report_id>')
def resolve_alert(report_id):
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    report = report_or_404(report_id)
    unit, category = get_unit_and_category(report.qr_code_id)
    report.report_status = 'Completed'
    if unit:
        unit.status = 'In Position'
    db.session.commit()
    return redirect(url_for('admin_alerts'))

@app.route('/admin/dashboard',methods=['GET', 'POST'])
def admin_dashboard():
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    all_reports = reports_q().filter(InspectionReport.deleted_at.is_(None)).order_by(InspectionReport.inspection_date.desc()).limit(10).all()
    total_inspections = reports_q().filter(InspectionReport.deleted_at.is_(None)).count()
    completed = reports_q().filter_by(report_status='Completed', deleted_at=None).count()
    in_progress = reports_q().filter_by(report_status='In Progress', deleted_at=None).count()
    created = reports_q().filter_by(report_status='Created', deleted_at=None).count()
    raw_alerts = reports_q().filter(InspectionReport.category.like('%Recovery%'), InspectionReport.deleted_at.is_(None)).order_by(InspectionReport.inspection_date.desc()).all()
    misplaced_alerts = []
    for alert in raw_alerts:
        try:
            res_data = json.loads(alert.responses)
            if res_data.get("Is Unit Returned To Authorized Position?") == "NO":
                asset_obj, cat = get_unit_and_category(alert.qr_code_id)
                loc = asset_obj.authorized_location if asset_obj else "System Track Misplaced"
                misplaced_alerts.append({
                    'qr_code_id': alert.qr_code_id, 'authorized_location': loc, 'inspector_name': alert.inspector_name,
                    'comments': res_data.get("Operational Comments / Reason for Move", "No operational obstacle reported."),
                    'responsible': res_data.get("Reported Escalation Manager", "Management Response Team"),
                    'due_date': res_data.get("Expected Target Resolution Date", "Immediate Attention Required")
                })
        except Exception:
            continue
    return render_template('admin_dashboard.html', reports=all_reports, total=total_inspections, completed_count=completed, in_progress_count=in_progress, created_count=created, findings_count=count_reports_with_findings(), misplaced_alerts=misplaced_alerts)

@app.route('/admin/register')
def register():
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    raw_extinguishers = site_filter(Extinguisher.query, Extinguisher).all()
    raw_hoses = site_filter(HoseReel.query, HoseReel).all()
    raw_hydrants = site_filter(Hydrant.query, Hydrant).all()
    extinguishers = [{'qr_code_id': item.qr_code_id, 'type': item.extinguisher_type, 'unit_weight': item.unit_weight, 'location': item.authorized_location, 'status': item.status or 'In Position'} for item in raw_extinguishers]
    hoses = [{'qr_code_id': item.qr_code_id, 'unit_weight': item.unit_weight or 'Standard 30m', 'location': item.authorized_location, 'status': item.status or 'In Position'} for item in raw_hoses]
    hydrants = [{'qr_code_id': item.qr_code_id, 'unit_weight': item.unit_weight or 'Standard Flow', 'location': item.authorized_location, 'status': item.status or 'In Position'} for item in raw_hydrants]

    # Attach the latest "why it was made inactive" note to each inactive asset
    latest_notes = {}
    for note in AssetStatusNote.query.filter_by(action='Inactive').order_by(AssetStatusNote.created_at.asc()).all():
        latest_notes[note.qr_code_id] = note
    for item in extinguishers + hoses + hydrants:
        note = latest_notes.get(item['qr_code_id']) if item['status'] == 'Inactive' else None
        item['inactive_reason'] = note.reason if note else None
        item['inactive_by'] = note.done_by if note else None
        item['inactive_at'] = (note.created_at + timedelta(hours=2)).strftime('%Y-%m-%d %H:%M') if note and note.created_at else None  # South African time
    return render_template('register.html', extinguishers=extinguishers, hoses=hoses, hydrants=hydrants)

@app.route('/admin/add_asset/<category>', methods=['GET', 'POST'])
def add_asset(category):
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    if category in ['extinguisher', 'extinguishers', 'Fire Extinguisher']:
        next_num = Extinguisher.query.count() + 1
        generated_id = f"EQ-{next_num:03d}"
    elif category in ['hose_reel', 'hose', 'Fire Hose Reel']:
        next_num = HoseReel.query.count() + 1
        generated_id = f"HSR-{next_num:03d}"
    else:
        next_num = Hydrant.query.count() + 1
        generated_id = f"HYD-{next_num:03d}"
    if request.method == 'POST':
        form_location = request.form.get('location')
        form_weight = request.form.get('weight') or request.form.get('unit_weight')
        if category in ['extinguisher', 'extinguishers', 'Fire Extinguisher']:
            new_asset = Extinguisher(qr_code_id=generated_id, extinguisher_type=request.form.get('type', 'ABC Powder'), unit_weight=form_weight, authorized_location=form_location, status='In Position')
        elif category in ['hose_reel', 'hose', 'Fire Hose Reel']:
            new_asset = HoseReel(qr_code_id=generated_id, unit_weight=form_weight or 'Standard 30m', authorized_location=form_location, status='In Position')
        else:
            new_asset = Hydrant(qr_code_id=generated_id, unit_weight=form_weight or 'Standard Flow', authorized_location=form_location, status='In Position')
        ids = current_site_ids()
        chosen = request.form.get('site_id', type=int)
        # Belongs to the logged-in person's site (if they have several, the one they picked)
        new_asset.site_id = (chosen if chosen in ids else ids[0]) if ids else None
        db.session.add(new_asset)
        db.session.commit()
        return redirect(url_for('register'))
    return render_template('add_asset.html', category=category, next_id=generated_id,
                           my_sites=session.get('sites') if current_site_ids() else [])

@app.route('/admin/view_history/<qr_id>')
def view_history(qr_id):
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    unit, category = unit_or_404(qr_id)
    historical_reports = reports_q().filter_by(qr_code_id=qr_id, deleted_at=None).order_by(InspectionReport.inspection_date.desc()).all()
    return render_template('history.html', qr_code_id=qr_id, unit=unit, category=category, reports=historical_reports)

# --- DOWNLOAD INSPECTION REPORTS AS PDF ---
REPORT_QUESTIONS = {
    'q1': 'Is it mounted correctly?', 'q2': 'Is it visible?', 'q3': 'No physical damage?',
    'q4': 'Instructions legible?', 'q5': 'Safety pin in place?', 'q6': 'Tamper seal intact?',
    'q7': 'Pressure gauge green?', 'q8': 'Full weight?', 'q9': 'Hose clear?',
    'q10': 'Service tag present?', 'q11': 'Serviced in 12 months?', 'q12': 'Correct risk type?',
    'h1': 'Hose accessible?', 'h2': 'Signage visible?', 'h3': 'Hose good condition?',
    'h4': 'Drum secure?', 'h5': 'Valve opens?', 'h6': 'Water pressure OK?',
    'h7': 'Unwinds smoothly?', 'h8': 'Nozzle works?', 'h9': 'Tags updated?', 'h10': 'Tested recently?',
    'y1': 'Hydrant accessible?', 'y2': 'Clear signage?', 'y3': '1m clearance?', 'y4': 'No damage?',
    'y5': 'Caps present?', 'y6': 'Threads clean?', 'y7': 'Properly painted?', 'y8': 'Valve smooth?',
    'y9': 'No leakage?', 'y10': 'Stems good?', 'y11': 'Reliable supply?', 'y12': 'Pressure adequate?',
    'y13': 'Flow test done?', 'y14': 'Couplings compatible?', 'y15': 'Gaskets good?', 'y16': 'Leak-free use?',
    'y17': 'Drains properly?', 'y18': 'No pooling?', 'y19': 'Compliant?', 'y20': 'Inspected recently?',
    'y21': 'Records updated?', 'y22': 'Maintenance records available?', 'y23': 'Serviced regularly?', 'y24': 'Repairs required?'
}


def _pdf_text(value):
    # The PDF font only supports basic Latin characters; replace anything else
    text_value = str(value if value is not None else '')
    for fancy, plain in {'\u2013': '-', '\u2014': '-', '\u2018': "'", '\u2019': "'",
                         '\u201c': '"', '\u201d': '"', '\u2026': '...'}.items():
        text_value = text_value.replace(fancy, plain)
    return text_value.encode('latin-1', 'replace').decode('latin-1')


def build_reports_pdf(reports):
    """Builds one PDF with a page per inspection report (same design as the emailed report)."""
    pdf = SHERQ_PDF()
    pdf.set_margins(15, 20, 15)
    for report in reports:
        unit, category = get_unit_and_category(report.qr_code_id)
        try:
            responses = json.loads(report.responses or '{}')
        except ValueError:
            responses = {}

        pdf.add_page()
        pdf.set_fill_color(247, 250, 252)
        pdf.set_text_color(45, 55, 72)
        pdf.set_font("Helvetica", "B", 10)
        pdf.cell(90, 8, _pdf_text(f" Asset Reference: {report.qr_code_id}"), border=1, fill=True)
        is_recovery = bool(report.category and 'Recovery' in report.category)
        category_label = f"{category} (Recovery)" if is_recovery else category
        pdf.cell(90, 8, _pdf_text(f" Asset Category: {category_label}"), border=1, fill=True, ln=True)
        pdf.cell(90, 8, _pdf_text(f" Assigned Location: {unit.authorized_location if unit else 'N/A'}"), border=1, fill=True)
        pdf.cell(90, 8, _pdf_text(f" Inspector: {report.inspector_name or 'N/A'}"), border=1, fill=True, ln=True)
        pdf.cell(90, 8, _pdf_text(f" Inspection Date: {report.inspection_date}"), border=1, fill=True)
        pdf.cell(90, 8, _pdf_text(f" Operational Status: {report.report_status}"), border=1, fill=True, ln=True)
        pdf.ln(10)

        pdf.set_font("Helvetica", "B", 11)
        pdf.set_text_color(26, 54, 93)
        pdf.cell(140, 10, "Checklist Audit Question", border="B")
        pdf.cell(40, 10, "Response Metric", border="B", align="C", ln=True)
        pdf.set_font("Helvetica", "", 10)
        pdf.set_text_color(74, 85, 104)

        for key, val in responses.items():
            if key.endswith('_comment'):
                continue  # printed underneath its question below
            question_text = _pdf_text(REPORT_QUESTIONS.get(key, key))
            status_val = _pdf_text(val).upper()
            if len(status_val) > 18:
                # Long free-text answers (e.g. recovery comments) get their own full-width line
                pdf.set_x(pdf.l_margin)
                pdf.set_font("Helvetica", "B", 10)
                pdf.multi_cell(180, 7, question_text, new_x="LMARGIN", new_y="NEXT")
                pdf.set_font("Helvetica", "", 10)
                pdf.multi_cell(180, 7, _pdf_text(val), border="B", new_x="LMARGIN", new_y="NEXT")
                continue
            pdf.cell(140, 9, question_text, border="B")
            if status_val == 'YES':
                pdf.set_text_color(40, 167, 69)
            elif status_val == 'NO':
                pdf.set_text_color(220, 53, 69)
            else:
                pdf.set_text_color(108, 117, 125)
            pdf.cell(40, 9, status_val, border="B", align="C", ln=True)
            pdf.set_text_color(74, 85, 104)
            comment = responses.get(f"{key}_comment")
            if comment:
                pdf.set_x(pdf.l_margin)
                pdf.set_font("Helvetica", "I", 9)
                pdf.multi_cell(180, 6, _pdf_text(f"Comment: {comment}"), border="B", new_x="LMARGIN", new_y="NEXT")
                pdf.set_font("Helvetica", "", 10)

        signature = get_report_signature(report.id)
        if signature:
            try:
                if pdf.get_y() + 45 > pdf.h - 20:
                    pdf.add_page()
                pdf.ln(6)
                pdf.set_font("Helvetica", "B", 11)
                pdf.set_text_color(26, 54, 93)
                pdf.cell(0, 10, "Signature", border="B", ln=True)
                pdf.ln(2)
                pdf.image(io.BytesIO(signature.data), x=pdf.l_margin, w=60, h=24)
                pdf.set_font("Helvetica", "", 9)
                pdf.set_text_color(74, 85, 104)
                signed_on = signature.created_at.strftime('%Y-%m-%d %H:%M') if signature.created_at else ''
                pdf.cell(0, 6, _pdf_text(f"Signed by: {signature.signer_name or report.inspector_name or 'N/A'}   {signed_on} (UTC)"), ln=True)
            except Exception as e:
                print("Could not add signature to PDF:", e)

        photo = get_report_photo(report.id)
        if photo and (photo.mimetype or '').startswith('image/'):
            try:
                from PIL import Image
                img = Image.open(io.BytesIO(photo.data))
                w_px, h_px = img.size
                width_mm = 120
                height_mm = width_mm * h_px / w_px
                if height_mm > 150:
                    height_mm = 150
                    width_mm = height_mm * w_px / h_px
                if pdf.get_y() + height_mm + 20 > pdf.h - 20:
                    pdf.add_page()
                pdf.ln(8)
                pdf.set_font("Helvetica", "B", 11)
                pdf.set_text_color(26, 54, 93)
                pdf.cell(0, 10, "Inspection Photo", border="B", ln=True)
                pdf.ln(4)
                pdf.image(io.BytesIO(photo.data), x=(pdf.w - width_mm) / 2, w=width_mm, h=height_mm)
                pdf.set_text_color(74, 85, 104)
            except Exception as e:
                print("Could not add photo to PDF:", e)
        elif photo:
            pdf.ln(6)
            pdf.set_font("Helvetica", "I", 10)
            pdf.cell(0, 8, _pdf_text(f"Attached document: {photo.filename} (view it on the online report)"), ln=True)
    return bytes(pdf.output())


@app.route('/admin/download_report/<int:report_id>')
def download_report(report_id):
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    report = report_or_404(report_id)
    pdf_bytes = build_reports_pdf([report])
    filename = f"Inspection_Report_{report.qr_code_id}_{report.inspection_date}.pdf"
    return send_file(io.BytesIO(pdf_bytes), mimetype='application/pdf', as_attachment=True, download_name=filename)


@app.route('/admin/download_reports/<qr_id>')
def download_all_reports(qr_id):
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    unit_or_404(qr_id)
    reports = reports_q().filter_by(qr_code_id=qr_id, deleted_at=None).order_by(InspectionReport.inspection_date.desc()).all()
    if not reports:
        return redirect(url_for('view_history', qr_id=qr_id))
    pdf_bytes = build_reports_pdf(reports)
    return send_file(io.BytesIO(pdf_bytes), mimetype='application/pdf', as_attachment=True, download_name=f"All_Inspection_Reports_{qr_id}.pdf")

@app.route('/admin/edit_asset/<category>/<qr_id>', methods=['GET', 'POST'])
def edit_asset(category, qr_id):
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    unit, assigned_category = unit_or_404(qr_id)
    if request.method == 'POST':
        if unit:
            unit.authorized_location = request.form.get('location') or request.form.get('authorized_location')
            unit.unit_weight = request.form.get('unit_weight') or request.form.get('weight')
            if hasattr(unit, 'extinguisher_type'):
                unit.extinguisher_type = request.form.get('type') or request.form.get('extinguisher_type')
            db.session.commit()
            return redirect(url_for('register'))
    return render_template('edit_asset.html', category=category, qr_id=qr_id, item=unit)

@app.route('/admin/toggle_inactive/<category>/<qr_id>', methods=['GET', 'POST'])
def toggle_inactive(category, qr_id):
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    reason = (request.form.get('reason') or '').strip()
    done_by = (request.form.get('done_by') or '').strip()
    # A reason is required: without one (or when opened as a plain link) nothing changes
    if request.method != 'POST' or not reason or not done_by:
        return redirect(url_for('register'))
    unit, assigned_category = unit_or_404(qr_id)
    if unit:
        unit.status = 'Inactive'
        db.session.add(AssetStatusNote(qr_code_id=qr_id, action='Inactive', reason=reason[:1000], done_by=done_by[:150]))
        db.session.commit()
    return redirect(url_for('register'))

@app.route('/admin/set_active/<category>/<qr_id>')
def set_active(category, qr_id):
    """Brings an inactive asset back into use (status back to 'In Position')."""
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    unit, assigned_category = unit_or_404(qr_id)
    if unit:
        unit.status = 'In Position'
        db.session.add(AssetStatusNote(qr_code_id=qr_id, action='Active', done_by=session.get('username')))
        db.session.commit()
    return redirect(url_for('register'))

@app.route('/admin/inspection_register')
def inspection_register():
    if not session.get('admin_logged_in'): 
        return redirect(url_for('login'))
    
    # We filter by deleted_at is None so only active items are shown
    all_inspections = reports_q().filter(InspectionReport.deleted_at.is_(None)).order_by(InspectionReport.inspection_date.desc()).all()
    
    # We also update stats to count only non-deleted items
    stats = {
        'total': reports_q().filter(InspectionReport.deleted_at.is_(None)).count(), 
        'completed': reports_q().filter_by(report_status='Completed', deleted_at=None).count(),
        'in_progress': reports_q().filter_by(report_status='In Progress', deleted_at=None).count(), 
        'created': reports_q().filter_by(report_status='Created', deleted_at=None).count(),
        'findings': count_reports_with_findings()
    }
    return render_template('inspection_register.html', inspections=all_inspections, stats=stats)

@app.route('/admin/employees', methods=['GET', 'POST'])
def employee_management():
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    if request.method == 'POST':
        emp_num = request.form.get('employee_number', '').strip()
        name = request.form.get('full_name', '').strip()
        email = request.form.get('email', '').strip()
        role = request.form.get('role', 'Inspector')
        if Employee.query.filter_by(employee_number=emp_num).first():
            pass  # duplicate employee number: not saved (no pop-up message)
        else:
            db.session.add(Employee(employee_number=emp_num, full_name=name, email=email, role=role))
            db.session.commit()
    return render_template('employee_management.html', employees=Employee.query.order_by(Employee.employee_number.asc()).all())

@app.route('/admin/employees/update/<int:id>', methods=['POST'])
def update_employee(id):
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    emp = Employee.query.get_or_404(id)
    emp.full_name = request.form.get('full_name', '').strip()
    emp.email = request.form.get('email', '').strip()
    emp.role = request.form.get('role')
    db.session.commit()
    return redirect(url_for('employee_management'))

@app.route('/admin/employees/delete/<int:id>')
def delete_employee(id):
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    db.session.delete(Employee.query.get_or_404(id))
    db.session.commit()
    return redirect(url_for('employee_management'))

@app.route('/api/validate_inspector', methods=['POST'])
def validate_inspector():
    emp = Employee.query.filter_by(employee_number=(request.get_json() or {}).get('employee_number', '').strip()).first()
    return jsonify({"valid": True, "inspector_name": emp.full_name}) if emp else jsonify({"valid": False, "message": "Access Denied"}), 401 if not emp else 200

@app.route('/delete_inspection/<int:report_id>', methods=['POST'])
def delete_inspection(report_id):
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    report = report_or_404(report_id)
    report.deleted_at = date.today() # Mark date for 30-day countdown
    db.session.commit()
    return redirect(url_for('inspection_register'))

     

app.add_url_rule('/admin/employees', endpoint='employee_management', view_func=employee_management)
app.add_url_rule('/admin/register', endpoint='register', view_func=register)
app.add_url_rule('/admin/inspection_register', endpoint='inspection_register', view_func=inspection_register)

@app.route('/login-dashboard', methods=['GET', 'POST'])
def login_dashboard():
    if request.method == 'POST':
        username = request.form.get('username')
        password = request.form.get('password')
        user = User.query.filter_by(username=username).first()
        
        if user and user.password_hash == password:
            session['admin_logged_in'] = True
            session['username'] = user.username
            return redirect(url_for('admin_dashboard'))
        else:
            flash("Invalid login", "danger")
            
    return render_template('log_dashboard.html') # A clean version for the home page


# --- LOGIN BEFORE A CHECKLIST ---
# Anyone may scan a sticker and see the equipment details. Pressing "YES, CONFIRMED" or
# "NO, MISPLACED" asks them to log in first, with the same email + password they use on
# SHERQ Online / the dashboard. They stay signed in until the browser is closed.
def checklist_person():
    """The person signed in for checklists: {'email', 'role', 'site_ids'}, or None."""
    person = session.get('checklist_user')
    if person:
        return person
    # Already logged in through SHERQ Online or the Fire login page: no need to log in again
    if session.get('login_required') and session.get('admin_logged_in') and session.get('role'):
        return {'email': session.get('username'), 'role': session.get('role'),
                'site_ids': session.get('site_ids') or []}
    return None


def checklist_site_ok(person, unit):
    """Inspectors and clients may only do checklists for their own site's equipment."""
    if person.get('role') not in ('inspector', 'client'):
        return True
    site_ids = [int(i) for i in (person.get('site_ids') or [])]
    return not site_ids or unit.site_id is None or unit.site_id in site_ids


def checklist_login_needed(qr_code_id, unit):
    """Returns a page to show instead of the checklist, or None when the person may carry on."""
    person = checklist_person()
    if not person:
        if request.method == 'POST':
            next_url = url_for('details', qr_code_id=qr_code_id)
        else:
            next_url = request.full_path.rstrip('?')
        return redirect(url_for('checklist_login', next=next_url))
    if not checklist_site_ok(person, unit):
        other = url_for('checklist_logout', next=url_for('details', qr_code_id=qr_code_id))
        return (render_template('login.html', form_action=None, back_url=url_for('scan_landing'),
                                blocked_message=f"This equipment belongs to another client, so {person.get('email')} "
                                                f"can't do its checklist.",
                                other_login_url=other), 403)
    return None


def safe_next(value, fallback):
    value = value or ''
    return value if value.startswith('/') and not value.startswith('//') else fallback


@app.route('/checklist-login', methods=['GET', 'POST'])
def checklist_login():
    next_url = safe_next(request.values.get('next'), url_for('scan_landing'))
    if request.method == 'GET' and checklist_person():
        return redirect(next_url)
    if request.method == 'POST':
        user = find_login_user((request.form.get('username') or '').strip(), request.form.get('password') or '')
        if user == 'disabled':
            flash("This account has been disabled. Please contact management.", "danger")
        elif user == 'nosite':
            flash("This login is not linked to a client yet. Please contact management.", "danger")
        elif user:
            session['checklist_user'] = {
                'email': user['email'],
                'role': user['role'],
                'site_ids': [int(i) for i, _ in (user.get('sites') or [])],
            }
            return redirect(next_url)
        else:
            flash("Invalid username or password.", "danger")
    # "Back" goes to the equipment the person was looking at
    back_url = url_for('scan_landing')
    parts = next_url.split('?')[0].strip('/').split('/')
    if len(parts) == 2 and parts[0] in ('questionnaire', 'recovery', 'details') and parts[1]:
        back_url = url_for('details', qr_code_id=parts[1])
    return render_template('login.html', form_action=url_for('checklist_login', next=next_url),
                           back_url=back_url,
                           subtitle="Please log in to continue with the checklist")


@app.route('/checklist-logout')
def checklist_logout():
    session.pop('checklist_user', None)
    return redirect(safe_next(request.args.get('next'), url_for('scan_landing')))


@app.route('/scan/<string:qr_code_id>')
def scan_asset(qr_code_id):
    unit, category = scan_unit(qr_code_id)
    return render_template('details.html', unit=unit, category=category, checklist_user=checklist_person()) if unit else ("Not Found", 404)

@app.route('/details/<string:qr_code_id>')
def details(qr_code_id):
    unit, category = scan_unit(qr_code_id)
    return render_template('details.html', unit=unit, category=category, checklist_user=checklist_person()) if unit else ("Not Found", 404)

@app.route('/questionnaire/<string:qr_code_id>')
def load_questionnaire(qr_code_id):
    unit, category = scan_unit(qr_code_id)
    if not unit: return "Not Found", 404
    stop = checklist_login_needed(qr_code_id, unit)
    if stop: return stop
    return render_template('questionnaire.html', unit=unit, category=category, today_date=date.today().isoformat(), employees=Employee.query.order_by(Employee.full_name.asc()).all())

@app.route('/recovery/<string:qr_code_id>')
def load_recovery(qr_code_id):
    unit, category = scan_unit(qr_code_id)
    if not unit: return "Not Found", 404
    stop = checklist_login_needed(qr_code_id, unit)
    if stop: return stop
    # ?alert=<id> means the admin pressed "Attend" on the Alerts page
    alert_id = request.args.get('alert', type=int)
    return render_template('recovery.html', unit=unit, category=category, alert_id=alert_id, employees=Employee.query.order_by(Employee.full_name.asc()).all())

@app.route('/submit_recovery/<string:qr_code_id>', methods=['POST'])
def submit_recovery(qr_code_id):
    unit, category = scan_unit(qr_code_id)
    if not unit: return "Not Found", 404
    stop = checklist_login_needed(qr_code_id, unit)
    if stop: return stop
    clean_resp = 'yes' if 'yes' in request.form.get('will_recover', '').lower() else 'no'
    res_dict = {"Is Unit Returned To Authorized Position?": clean_resp.upper(), "Operational Comments / Reason for Move": request.form.get('comments', 'No comments.')}
    if clean_resp == 'no':
        res_dict.update({"Reported Escalation Manager": request.form.get('responsible', 'N/A'), "Expected Target Resolution Date": request.form.get('due_date')})
    existing = find_duplicate_report(qr_code_id, request.form.get('inspector_name'), date.today(), f"Recovery Checklist: {category}", json.dumps(res_dict))
    if existing:
        return redirect(url_for('view_report', report_id=existing.id))
    new_report = InspectionReport(qr_code_id=qr_code_id, inspector_name=request.form.get('inspector_name'), inspection_date=date.today(), category=f"Recovery Checklist: {category}", responses=json.dumps(res_dict), report_status="In Progress" if clean_resp == 'no' else "Completed", site_id=unit.site_id)
    db.session.add(new_report)
    if unit: unit.status = 'In Position' if clean_resp == 'yes' else 'Displaced'
    db.session.commit()

    # Opened with "Attend" from the Alerts page: close the alert that was attended
    try:
        alert_id = request.form.get('alert_id', type=int)
        old_alert = InspectionReport.query.get(alert_id) if alert_id else None
        if (old_alert and old_alert.id != new_report.id and old_alert.qr_code_id == qr_code_id
                and 'Recovery' in (old_alert.category or '') and old_alert.deleted_at is None):
            old_alert.report_status = 'Completed'
            if clean_resp == 'no':
                # Still cannot be moved: the new log (with its new reason and dates) becomes the alert
                old_data = json.loads(old_alert.responses or '{}')
                old_data["Superseded By Report"] = new_report.id
                old_alert.responses = json.dumps(old_data)
            db.session.commit()
    except Exception as e:
        db.session.rollback()
        print("Failed to update attended alert:", e)

    # Save the recovery photo (taken with the camera or chosen from files)
    try:
        photo_file = request.files.get('inspection_photo_camera')
        if not photo_file or not photo_file.filename:
            photo_file = request.files.get('inspection_photo_file')
        if save_inspection_photo(new_report.id, photo_file):
            db.session.commit()
    except Exception as e:
        db.session.rollback()
        print("Failed to save recovery photo:", e)
    try:
        if save_inspection_signature(new_report.id, request.form.get('signature_data'), request.form.get('inspector_name')):
            db.session.commit()
    except Exception as e:
        db.session.rollback()
        print("Failed to save signature:", e)
    return redirect(url_for('view_report', report_id=new_report.id))

@app.route('/submit_inspection/<string:qr_code_id>', methods=['POST'])
def submit_inspection(qr_code_id):
    unit, category = scan_unit(qr_code_id)
    if not unit: return "Not Found", 404
    stop = checklist_login_needed(qr_code_id, unit)
    if stop: return stop
    # Keep the checklist answers plus any comments the inspector typed (empty comment boxes are skipped)
    resp = {k: v.strip() for k, v in request.form.items()
            if k not in ['inspector_name', 'inspection_date', 'signature_data'] and (not k.endswith('_comment') or v.strip())}
    inspector_name = (request.form.get('inspector_name') or '').strip()
    inspection_date = date.fromisoformat(request.form.get('inspection_date', str(date.today())))
    responses_json = json.dumps(resp)
    existing = find_duplicate_report(qr_code_id, inspector_name, inspection_date, category, responses_json)
    if existing:
        return redirect(url_for('inspection_done', report_id=existing.id))
    new_report = InspectionReport(qr_code_id=qr_code_id, inspector_name=inspector_name, inspection_date=inspection_date, category=category, responses=responses_json, report_status='Completed', site_id=unit.site_id)
    db.session.add(new_report)
    unit.status = 'In Position'
    db.session.commit()
    # Save the inspection photo (taken with the camera or chosen from files)
    try:
        photo_file = request.files.get('inspection_photo_camera')
        if not photo_file or not photo_file.filename:
            photo_file = request.files.get('inspection_photo_file')
        if save_inspection_photo(new_report.id, photo_file):
            db.session.commit()
    except Exception as e:
        db.session.rollback()
        print("Failed to save inspection photo:", e)
    try:
        if save_inspection_signature(new_report.id, request.form.get('signature_data'), inspector_name):
            db.session.commit()
    except Exception as e:
        db.session.rollback()
        print("Failed to save signature:", e)
    return redirect(url_for('inspection_done', report_id=new_report.id))


@app.route('/inspection_done/<int:report_id>')
def inspection_done(report_id):
    # Thank-you page is shown via a normal link, so refreshing it can't submit the inspection again
    report = report_or_404(report_id)
    unit, category = get_unit_and_category(report.qr_code_id)
    return render_template('thank_you.html', unit=unit, category=category, unit_id=report.qr_code_id,
                           inspector_name=report.inspector_name, report_id=report.id)

# Add this to your app.py
@app.route('/admin/print_qr/<qr_code_id>')
def print_qr(qr_code_id):
    # This renders a dedicated page just for the sticker
    return render_template('print_sticker.html', qr_code_id=qr_code_id)

@app.route('/scan_landing')
def scan_landing():
    # This serves as the simple landing page for mobile users
    return render_template('scan_landing.html')

@app.route('/admin/recycle_bin')
def recycle_bin():
    if not session.get('admin_logged_in'): 
        return redirect(url_for('login'))
    
    # 1. Cleanup: Permanently delete anything > 30 days old (using current date)
    threshold = datetime.utcnow().date() - timedelta(days=30)
    
    # Ensure we only check items that actually have a deletion date
    old_items = InspectionReport.query.filter(
        InspectionReport.deleted_at.isnot(None), 
        InspectionReport.deleted_at < threshold
    ).all()
    
    for item in old_items:
        InspectionPhoto.query.filter_by(report_id=item.id).delete()
        InspectionSignature.query.filter_by(report_id=item.id).delete()
        db.session.delete(item)
    db.session.commit()

    # 2. Display items that are in the bin
    trashed = reports_q().filter(InspectionReport.deleted_at.isnot(None)).all()
    
    return render_template('recycle.html', trashed=trashed)

@app.route('/restore_item/<int:report_id>', methods=['POST'])
def restore_item(report_id):
    if not session.get('admin_logged_in'): 
        return redirect(url_for('login'))
    report = report_or_404(report_id)
    report.deleted_at = None 
    db.session.commit()
    return redirect(url_for('recycle_bin'))

@app.route('/delete_permanent/<int:report_id>', methods=['POST'])
def delete_permanent(report_id):
    if not session.get('admin_logged_in'):
        return redirect(url_for('login'))
    report = report_or_404(report_id)
    if report.deleted_at is None:
        # Safety: only reports that are already in the Recycle Bin can be permanently deleted
        return redirect(url_for('recycle_bin'))
    InspectionPhoto.query.filter_by(report_id=report.id).delete()
    InspectionSignature.query.filter_by(report_id=report.id).delete()
    db.session.delete(report)
    db.session.commit()
    return redirect(url_for('recycle_bin'))

@app.route('/choose-method/<category>')
def choose_method(category):
    # Renders a page giving them a choice between scanning or choosing manually
    return render_template('choose_method.html', category=category)

@app.route('/manual-select/<category>')
def manual_select(category):
    # Formats 'fire_extinguisher' into 'Fire Extinguisher'
    formatted_category = category.replace('_', ' ').title()
    
    equipment_list = []
    
    # Query the correct database model based on the chosen category
    if formatted_category == 'Fire Extinguisher':
        raw_items = site_filter(Extinguisher.query, Extinguisher).all()
        for item in raw_items:
            equipment_list.append({
                "id": item.id_extinguishers,  # Note: Extinguisher uses id_extinguishers as primary key
                "equipment_number": item.qr_code_id,
                "location": item.authorized_location
            })
            
    elif formatted_category == 'Fire Hose Reel':
        raw_items = site_filter(HoseReel.query, HoseReel).all()
        for item in raw_items:
            equipment_list.append({
                "id": item.id,
                "equipment_number": item.qr_code_id,
                "location": item.authorized_location
            })
            
    elif formatted_category == 'Fire Hydrant':
        raw_items = site_filter(Hydrant.query, Hydrant).all()
        for item in raw_items:
            equipment_list.append({
                "id": item.id,
                "equipment_number": item.qr_code_id,
                "location": item.authorized_location
            })
    
    return render_template('manual_select.html', category=formatted_category, equipment_list=equipment_list)

from flask import render_template, request, redirect, url_for, session, flash
from werkzeug.security import check_password_hash

@app.route('/login', methods=['GET', 'POST'])
def login():
    # Direct visitors (not from SHERQ Online) skip the login page and go straight in
    if request.method == 'GET' and not session.get('login_required'):
        session['admin_logged_in'] = True
        session['username'] = session.get('username') or 'Admin'
        clear_site_session()
        return redirect(url_for('admin_dashboard'))

    if request.method == 'POST':
        login_input = (request.form.get('username') or '').strip()
        password_input = request.form.get('password') or ''

        user = find_login_user(login_input, password_input)

        if user == 'disabled':
            flash("This account has been disabled. Please contact management.", "danger")
        elif user == 'nosite':
            flash("This login is not linked to a client yet. Please contact management.", "danger")
        elif user:
            session['admin_logged_in'] = True
            session['username'] = user['email']
            session['role'] = user['role']
            # Clients and inspectors only see their own site(s); RSS staff see all sites
            set_site_session(user.get('sites') or [])
            return redirect(url_for('admin_dashboard'))
        else:
            flash("Invalid username or password.", "danger")

    return render_template('login.html')


def check_any_password(plain, stored):
    """Checks a password against bcrypt, werkzeug or (old local) plain-text values."""
    if not stored:
        return False
    if stored.startswith(('$2a$', '$2b$', '$2y$')):
        try:
            return bcrypt.checkpw(plain.encode('utf-8'), stored.encode('utf-8'))
        except ValueError:
            return False
    if stored.startswith(('pbkdf2:', 'scrypt:')):
        return check_password_hash(stored, plain)
    return plain == stored


def find_user_sites(conn, user_id):
    """
    The site(s) a login belongs to, as [(site_id, site_name), ...] (empty = none).
      - clients:    client_users (user_id -> site_id)
      - inspectors: inspector_assignments (user_id -> site_id); one inspector can have several sites
                    (this is what SHERQ Online's "Edit Assigned Sites" screen fills in)
    """
    found = {}
    insp = inspect(conn)
    for table in ('client_users', 'inspector_assignments'):
        if not insp.has_table(table):
            continue
        rows = conn.execute(text(f"""
            SELECT x.site_id, s.name
            FROM {table} x
            LEFT JOIN sites s ON s.id = x.site_id
            WHERE x.user_id = :uid
            ORDER BY s.name
        """), {'uid': user_id}).fetchall()
        for site_id, name in rows:
            if site_id is not None:
                found[int(site_id)] = name
    return sorted(found.items(), key=lambda kv: (kv[1] or '', kv[0]))


def find_login_user(login_input, password_input):
    """
    Azure: reads Resego's users table in ohs-online (via AUTH_DATABASE_URL), which has
    id/email/role/status.
    Only inspectors may log in; their username is stored in the email column.

    Local (old database): the users table has user_id/username/password_hash,
    so we fall back to that and your local test login keeps working.
    """
    if not login_input or not password_input:
        return None

    engine = db.engines['auth'] if auth_db_url else db.engine
    user_columns = {col['name'] for col in inspect(engine).get_columns('users')}

    if 'role' in user_columns:
        with engine.connect() as conn:
            # Inspectors and clients may log in. A client email can be used for more than
            # one site (one login per site), so the password decides which login it is.
            rows = conn.execute(
                text("""
                    SELECT id, email, password_hash, status, role
                    FROM users
                    WHERE LOWER(TRIM(email)) = LOWER(:login)
                      AND role IN ('inspector', 'client', 'rss_staff')
                    ORDER BY id
                """),
                {'login': login_input},
            ).mappings().all()
            matched = [r for r in rows if check_any_password(password_input, r['password_hash'])]
            if not matched:
                return None
            active = [r for r in matched if r['status'] != 'disabled']
            if not active:
                return 'disabled'
            row = active[0]
            user = {'email': row['email'], 'role': row['role'], 'sites': []}
            if row['role'] in ('client', 'inspector'):
                user['sites'] = find_user_sites(conn, row['id'])
                if not user['sites']:
                    # Not linked to any client: they may not see anything
                    return 'nosite'
            return user

    row = db.session.execute(
        text("SELECT username, password_hash FROM users WHERE username = :login"),
        {'login': login_input},
    ).mappings().first()
    if row and check_any_password(password_input, row['password_hash']):
        return {'email': row['username'], 'role': 'inspector', 'sites': []}
    return None

# --- LOGIN HANDOVER FROM SHERQ ONLINE ---
# After someone logs in on SHERQ Online (client.sherq.co.za), Resego's app sends them to
#   https://fire.sherq.co.za/sso?token=<their login token>
# The token is signed with JWT_SECRET (the same secret as SHERQ Online; set it on Azure for
# ohs-online-fire too). We check it, find the person and their client, log them in, and take
# them to the scan landing page. No second login.
def _b64url_decode(part):
    return base64.urlsafe_b64decode(part + '=' * (-len(part) % 4))


def verify_sherq_token(token):
    """Returns the token's contents (userId, role, ...) if it is genuine and not expired, else None."""
    secret = os.environ.get('JWT_SECRET')
    if not secret or not token or token.count('.') != 2:
        return None
    try:
        header_b64, payload_b64, signature_b64 = token.split('.')
        header = json.loads(_b64url_decode(header_b64))
        if header.get('alg') != 'HS256':
            return None
        expected = hmac.new(secret.encode('utf-8'), f'{header_b64}.{payload_b64}'.encode('ascii'), hashlib.sha256).digest()
        if not hmac.compare_digest(expected, _b64url_decode(signature_b64)):
            return None
        payload = json.loads(_b64url_decode(payload_b64))
        if payload.get('exp') and time.time() > float(payload['exp']):
            return None
        return payload
    except Exception:
        return None


@app.route('/sso')
def sso_login():
    payload = verify_sherq_token(request.args.get('token', ''))
    if not payload or not payload.get('userId'):
        # Not a valid handover: fall back to the normal Fire login page
        session['login_required'] = True
        return redirect(url_for('login'))
    engine = db.engines['auth'] if auth_db_url else db.engine
    with engine.connect() as conn:
        row = conn.execute(text("SELECT id, email, role, status FROM users WHERE id = :uid"),
                           {'uid': payload['userId']}).mappings().first()
        sites = find_user_sites(conn, row['id']) if row else []
    clear_site_session()
    session.pop('admin_logged_in', None)
    session['login_required'] = True
    if not row or row['status'] == 'disabled' or row['role'] not in ('inspector', 'client', 'rss_staff'):
        flash("This account cannot use the Fire app. Please contact management.", "danger")
        return redirect(url_for('login'))
    if row['role'] in ('inspector', 'client') and not sites:
        flash("This login is not linked to a client yet. Please contact management.", "danger")
        return redirect(url_for('login'))
    session['admin_logged_in'] = True
    session['username'] = row['email']
    session['role'] = row['role']
    set_site_session(sites if row['role'] in ('inspector', 'client') else [])
    # A small page that moves on to the scan landing page (and removes the token from the address bar)
    target = url_for('scan_landing')
    return (f'<!doctype html><meta charset="utf-8"><title>Signing in...</title>'
            f'<script>location.replace("{target}");</script>'
            f'<noscript><a href="{target}">Continue</a></noscript>')


# Admin-only check: which site owns how much equipment / how many reports (no client data shown)
@app.route('/admin/site-check')
def site_check():
    if not session.get('admin_logged_in') or current_site_ids() is not None:
        abort(404)   # only the admin link (all sites) can open this
    sites_engine = db.engines['auth'] if auth_db_url else db.engine
    with sites_engine.connect() as conn:
        sites = {r[0]: r[1] for r in conn.execute(text("SELECT id, name FROM sites ORDER BY name"))}
    counts = {}
    with db.engine.connect() as conn:
        for table in SITE_TABLES + ('inspection_reports',):
            for site_id, n in conn.execute(text(f"SELECT site_id, COUNT(*) FROM {table} GROUP BY site_id")):
                counts.setdefault(site_id, {})[table] = n
        try:
            done = conn.execute(text("SELECT done_at FROM fire_app_migrations WHERE name = :n"), {'n': ONE_TIME_MARKER}).first()
        except Exception:
            done = None
    rows = []
    for site_id in sorted(counts, key=lambda k: (k is None, str(sites.get(k, '')))):
        c = counts[site_id]
        name = 'NO SITE (only the admin sees these)' if site_id is None else f'{sites.get(site_id, "(unknown site)")} (id {site_id})'
        rows.append(f"<tr><td>{name}</td><td>{c.get('extinguishers', 0)}</td><td>{c.get('hose_reels', 0)}</td>"
                    f"<td>{c.get('hydrants', 0)}</td><td>{c.get('inspection_reports', 0)}</td></tr>")
    matching = [f'{n} (id {i})' for i, n in sites.items() if EXISTING_DATA_SITE_NAME.lower() in (n or '').lower()]
    return ('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>'
            'body{font-family:Arial;padding:16px} table{border-collapse:collapse} td,th{border:1px solid #ccc;padding:6px 10px}'
            '</style></head><body><h2>Site check</h2>'
            f'<p><b>Old data moved to "{EXISTING_DATA_SITE_NAME}":</b> {"YES, on " + str(done[0]) if done else "NOT YET"}</p>'
            f'<p><b>Sites whose name contains "{EXISTING_DATA_SITE_NAME}":</b> {", ".join(matching) or "none"}</p>'
            '<table><tr><th>Site</th><th>Extinguishers</th><th>Hose reels</th><th>Hydrants</th><th>Reports</th></tr>'
            + ''.join(rows) + '</table>'
            f'<p><b>All sites:</b> {", ".join(f"{n} (id {i})" for i, n in sites.items())}</p></body></html>')


@app.route('/logout')
def logout():
    session.pop('checklist_user', None)
    session.pop('admin_logged_in', None)
    session.pop('username', None)
    clear_site_session()
    if not session.get('login_required'):
        # Direct visitors have no login page, so send them back to the start page
        return redirect(url_for('home'))
    return redirect(url_for('login'))

if __name__ == '__main__':
    with app.app_context():
        db.create_all()
    
    app.run(host='0.0.0.0', port=5000, debug=True)
       
        

    
        

    
    
