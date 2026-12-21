"""Employee registration, attendance, advances, and salary payroll service."""

from __future__ import annotations

import calendar
from datetime import date, datetime, timezone
from typing import Any
import uuid

from ..db import db_session


def _days_in_month(pay_month: str) -> int:
    try:
        year, month = map(int, pay_month.split("-")[:2])
        return calendar.monthrange(year, month)[1]
    except Exception:
        return 30


def list_employees_and_payroll(
    user_id: str,
    pay_month: str | None = None,
    att_date: str | None = None,
    db_path: str | None = None,
) -> dict[str, Any]:
    """Return staff directory, attendance for att_date, and full monthly salary/advance/pending math."""
    today = date.today()
    target_month = (pay_month or today.strftime("%Y-%m"))[:7]
    target_date = (att_date or today.isoformat())[:10]
    month_days = _days_in_month(target_month)

    with db_session(db_path) as conn:
        emp_rows = conn.execute(
            """
            SELECT * FROM employees
            WHERE owner_user_id = ?
            ORDER BY CASE status WHEN 'Active' THEN 0 ELSE 1 END, full_name ASC
            """,
            (user_id,),
        ).fetchall()

        day_att_rows = conn.execute(
            """
            SELECT employee_id, status, note
            FROM employee_attendance
            WHERE owner_user_id = ? AND att_date = ?
            """,
            (user_id, target_date),
        ).fetchall()

        month_att_rows = conn.execute(
            """
            SELECT employee_id, status, COUNT(*) AS cnt
            FROM employee_attendance
            WHERE owner_user_id = ? AND substr(att_date, 1, 7) = ?
            GROUP BY employee_id, status
            """,
            (user_id, target_month),
        ).fetchall()

        adv_rows = conn.execute(
            """
            SELECT a.*, e.full_name AS employee_name
            FROM employee_advances a
            JOIN employees e ON a.employee_id = e.id
            WHERE a.owner_user_id = ? AND substr(a.advance_date, 1, 7) = ?
            ORDER BY a.advance_date DESC, a.id DESC
            """,
            (user_id, target_month),
        ).fetchall()

        pay_rows = conn.execute(
            """
            SELECT p.*, e.full_name AS employee_name
            FROM employee_salary_payments p
            JOIN employees e ON p.employee_id = e.id
            WHERE p.owner_user_id = ? AND p.pay_month = ?
            ORDER BY p.pay_date DESC, p.id DESC
            """,
            (user_id, target_month),
        ).fetchall()

    day_att_map = {r["employee_id"]: {"status": r["status"], "note": r["note"]} for r in day_att_rows}

    month_att_map: dict[str, dict[str, int]] = {}
    for r in month_att_rows:
        bucket = month_att_map.setdefault(
            r["employee_id"],
            {"present": 0, "half_day": 0, "absent": 0, "paid_leave": 0},
        )
        bucket[r["status"]] = int(r["cnt"])

    adv_by_emp: dict[str, float] = {}
    for r in adv_rows:
        adv_by_emp[r["employee_id"]] = adv_by_emp.get(r["employee_id"], 0.0) + float(r["amount"])

    paid_by_emp: dict[str, float] = {}
    for r in pay_rows:
        paid_by_emp[r["employee_id"]] = paid_by_emp.get(r["employee_id"], 0.0) + float(r["amount"])

    staff_list: list[dict[str, Any]] = []
    for emp in emp_rows:
        eid = emp["id"]
        monthly_sal = round(float(emp["monthly_salary"]), 2)
        att_counts = month_att_map.get(eid, {"present": 0, "half_day": 0, "absent": 0, "paid_leave": 0})
        unpaid_units = att_counts["absent"] + 0.5 * att_counts["half_day"]
        deduction = round(unpaid_units * (monthly_sal / max(month_days, 1)), 2)
        earned_sal = round(max(0.0, monthly_sal - deduction), 2)
        adv_taken = round(adv_by_emp.get(eid, 0.0), 2)
        sal_paid = round(paid_by_emp.get(eid, 0.0), 2)
        pending_sal = round(earned_sal - adv_taken - sal_paid, 2)

        today_att = day_att_map.get(eid, {"status": "unmarked", "note": ""})
        staff_list.append(
            {
                **dict(emp),
                "today_attendance": today_att["status"],
                "today_note": today_att["note"],
                "attendance_summary": att_counts,
                "days_in_month": month_days,
                "deduction": deduction,
                "earned_salary": earned_sal,
                "advance_taken": adv_taken,
                "salary_paid": sal_paid,
                "pending_salary": pending_sal,
            }
        )

    active_staff = [s for s in staff_list if s["status"] == "Active"]
    summary = {
        "total_staff": len(staff_list),
        "active_staff": len(active_staff),
        "present_on_date": sum(1 for s in active_staff if s["today_attendance"] in ("present", "half_day", "paid_leave")),
        "total_monthly_salary": round(sum(s["monthly_salary"] for s in active_staff), 2),
        "total_earned": round(sum(s["earned_salary"] for s in staff_list), 2),
        "total_advances": round(sum(s["advance_taken"] for s in staff_list), 2),
        "total_paid": round(sum(s["salary_paid"] for s in staff_list), 2),
        "total_pending": round(sum(max(0.0, s["pending_salary"]) for s in staff_list), 2),
    }

    return {
        "pay_month": target_month,
        "att_date": target_date,
        "summary": summary,
        "employees": staff_list,
        "advances": [dict(r) for r in adv_rows],
        "payments": [dict(r) for r in pay_rows],
    }


def create_employee(user_id: str, payload: dict[str, Any], db_path: str | None = None) -> dict[str, Any]:
    emp_id = f"emp-{uuid.uuid4().hex[:8]}"
    now_iso = datetime.now(timezone.utc).isoformat()
    joining_date = (payload.get("joining_date") or date.today().isoformat())[:10]

    with db_session(db_path) as conn:
        conn.execute(
            """
            INSERT INTO employees (
                id, owner_user_id, full_name, phone, role, address,
                joining_date, monthly_salary, emergency_contact, notes, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                emp_id,
                user_id,
                str(payload["full_name"]).strip(),
                str(payload["phone"]).strip(),
                str(payload.get("role") or "Staff").strip(),
                str(payload.get("address") or "").strip(),
                joining_date,
                round(max(0.0, float(payload.get("monthly_salary") or 0.0)), 2),
                str(payload.get("emergency_contact") or "").strip(),
                str(payload.get("notes") or "").strip(),
                str(payload.get("status") or "Active").strip(),
                now_iso,
            ),
        )
        row = dict(conn.execute("SELECT * FROM employees WHERE id = ?", (emp_id,)).fetchone())
    return {"employee": row}


def update_employee(
    user_id: str,
    employee_id: str,
    payload: dict[str, Any],
    db_path: str | None = None,
) -> dict[str, Any]:
    with db_session(db_path) as conn:
        existing = conn.execute(
            "SELECT * FROM employees WHERE id = ? AND owner_user_id = ?",
            (employee_id, user_id),
        ).fetchone()
        if not existing:
            raise ValueError("Employee not found.")

        conn.execute(
            """
            UPDATE employees
            SET full_name = ?, phone = ?, role = ?, address = ?, joining_date = ?,
                monthly_salary = ?, emergency_contact = ?, notes = ?, status = ?
            WHERE id = ? AND owner_user_id = ?
            """,
            (
                str(payload.get("full_name") or existing["full_name"]).strip(),
                str(payload.get("phone") or existing["phone"]).strip(),
                str(payload.get("role") or existing["role"]).strip(),
                str(payload.get("address", existing["address"])).strip(),
                str(payload.get("joining_date") or existing["joining_date"])[:10],
                round(max(0.0, float(payload.get("monthly_salary", existing["monthly_salary"]))), 2),
                str(payload.get("emergency_contact", existing["emergency_contact"])).strip(),
                str(payload.get("notes", existing["notes"])).strip(),
                str(payload.get("status") or existing["status"]).strip(),
                employee_id,
                user_id,
            ),
        )
        row = dict(conn.execute("SELECT * FROM employees WHERE id = ?", (employee_id,)).fetchone())
    return {"employee": row}


def delete_employee(user_id: str, employee_id: str, db_path: str | None = None) -> dict[str, str]:
    with db_session(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM employees WHERE id = ? AND owner_user_id = ?",
            (employee_id, user_id),
        )
        if cur.rowcount == 0:
            raise ValueError("Employee not found.")
    return {"status": "deleted", "employee_id": employee_id}


def set_attendance(
    user_id: str,
    employee_id: str,
    att_date: str,
    status: str,
    note: str = "",
    db_path: str | None = None,
) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    clean_date = att_date[:10]
    with db_session(db_path) as conn:
        emp = conn.execute(
            "SELECT id FROM employees WHERE id = ? AND owner_user_id = ?",
            (employee_id, user_id),
        ).fetchone()
        if not emp:
            raise ValueError("Employee not found.")

        conn.execute(
            """
            INSERT INTO employee_attendance (owner_user_id, employee_id, att_date, status, note, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(employee_id, att_date) DO UPDATE SET
                status = excluded.status,
                note = excluded.note,
                updated_at = excluded.updated_at
            """,
            (user_id, employee_id, clean_date, status, note.strip(), now_iso),
        )
    return {"employee_id": employee_id, "att_date": clean_date, "status": status}


def mark_all_present(user_id: str, att_date: str, db_path: str | None = None) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    clean_date = att_date[:10]
    with db_session(db_path) as conn:
        active = conn.execute(
            "SELECT id FROM employees WHERE owner_user_id = ? AND status = 'Active'",
            (user_id,),
        ).fetchall()
        for row in active:
            conn.execute(
                """
                INSERT INTO employee_attendance (owner_user_id, employee_id, att_date, status, note, updated_at)
                VALUES (?, ?, ?, 'present', '', ?)
                ON CONFLICT(employee_id, att_date) DO UPDATE SET
                    status = 'present',
                    updated_at = excluded.updated_at
                """,
                (user_id, row["id"], clean_date, now_iso),
            )
    return {"att_date": clean_date, "marked_count": len(active)}


def record_advance(
    user_id: str,
    employee_id: str,
    advance_date: str,
    amount: float,
    reason: str = "",
    db_path: str | None = None,
) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    clean_date = advance_date[:10]
    with db_session(db_path) as conn:
        emp = conn.execute(
            "SELECT id FROM employees WHERE id = ? AND owner_user_id = ?",
            (employee_id, user_id),
        ).fetchone()
        if not emp:
            raise ValueError("Employee not found.")
        cur = conn.execute(
            """
            INSERT INTO employee_advances (owner_user_id, employee_id, advance_date, amount, reason, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (user_id, employee_id, clean_date, round(float(amount), 2), reason.strip(), now_iso),
        )
        row = dict(conn.execute("SELECT * FROM employee_advances WHERE id = ?", (cur.lastrowid,)).fetchone())
    return {"advance": row}


def remove_advance(user_id: str, advance_id: int, db_path: str | None = None) -> dict[str, str]:
    with db_session(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM employee_advances WHERE id = ? AND owner_user_id = ?",
            (advance_id, user_id),
        )
        if cur.rowcount == 0:
            raise ValueError("Advance record not found.")
    return {"status": "deleted"}


def record_salary_payment(
    user_id: str,
    employee_id: str,
    pay_month: str,
    pay_date: str,
    amount: float,
    payment_mode: str = "Cash",
    note: str = "",
    db_path: str | None = None,
) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    with db_session(db_path) as conn:
        emp = conn.execute(
            "SELECT id FROM employees WHERE id = ? AND owner_user_id = ?",
            (employee_id, user_id),
        ).fetchone()
        if not emp:
            raise ValueError("Employee not found.")
        cur = conn.execute(
            """
            INSERT INTO employee_salary_payments (
                owner_user_id, employee_id, pay_month, pay_date, amount, payment_mode, note, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                employee_id,
                pay_month[:7],
                pay_date[:10],
                round(float(amount), 2),
                payment_mode.strip() or "Cash",
                note.strip(),
                now_iso,
            ),
        )
        row = dict(conn.execute("SELECT * FROM employee_salary_payments WHERE id = ?", (cur.lastrowid,)).fetchone())
    return {"payment": row}


def remove_salary_payment(user_id: str, payment_id: int, db_path: str | None = None) -> dict[str, str]:
    with db_session(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM employee_salary_payments WHERE id = ? AND owner_user_id = ?",
            (payment_id, user_id),
        )
        if cur.rowcount == 0:
            raise ValueError("Salary payment record not found.")
    return {"status": "deleted"}
