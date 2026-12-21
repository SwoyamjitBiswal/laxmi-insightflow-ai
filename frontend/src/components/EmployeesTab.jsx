import React, { useEffect, useState } from 'react';
import {
  Banknote,
  CalendarCheck,
  CheckCheck,
  Download,
  Edit3,
  MapPin,
  Phone,
  Plus,
  Search,
  Trash2,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { api, formatCurrency } from '../api';
import LoadingSkeleton from './LoadingSkeleton';

const todayIso = () => new Date().toISOString().slice(0, 10);
const currentMonthIso = () => new Date().toISOString().slice(0, 7);

const EMPTY_EMP_FORM = {
  full_name: '',
  phone: '',
  role: 'Salesperson',
  monthly_salary: '',
  joining_date: todayIso(),
  address: '',
  emergency_contact: '',
  notes: '',
  status: 'Active',
};

const ATT_BUTTONS = [
  { key: 'present', label: 'Present', activeCls: 'bg-emerald-500 text-slate-950 border-emerald-400 font-bold' },
  { key: 'half_day', label: 'Half Day', activeCls: 'bg-amber-400 text-slate-950 border-amber-300 font-bold' },
  { key: 'paid_leave', label: 'Paid Leave', activeCls: 'bg-sky-400 text-slate-950 border-sky-300 font-bold' },
  { key: 'absent', label: 'Absent', activeCls: 'bg-rose-500 text-white border-rose-400 font-bold' },
];

export default function EmployeesTab({ currency = '₹', onNotify }) {
  const [subTab, setSubTab] = useState('directory'); // 'directory' | 'attendance' | 'payroll'
  const [payMonth, setPayMonth] = useState(currentMonthIso());
  const [attDate, setAttDate] = useState(todayIso());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Employee form state
  const [showEmpForm, setShowEmpForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [empForm, setEmpForm] = useState(EMPTY_EMP_FORM);
  const [savingEmp, setSavingEmp] = useState(false);

  // Attendance notes per employee
  const [attNotes, setAttNotes] = useState({});
  const [markingAll, setMarkingAll] = useState(false);

  // Advance form state
  const [advForm, setAdvForm] = useState({
    employee_id: '',
    advance_date: todayIso(),
    amount: '',
    reason: '',
  });
  const [savingAdv, setSavingAdv] = useState(false);

  // Salary Payment form state
  const [payForm, setPayForm] = useState({
    employee_id: '',
    pay_date: todayIso(),
    amount: '',
    payment_mode: 'Cash',
    note: '',
  });
  const [savingPay, setSavingPay] = useState(false);

  const money = (v) => formatCurrency(v, currency, 0);

  const loadData = async (month = payMonth, dateStr = attDate) => {
    setLoading(true);
    try {
      const res = await api.getEmployees({ payMonth: month, attDate: dateStr });
      setData(res);
      if (res.employees?.length > 0) {
        const firstActive = res.employees.find((e) => e.status === 'Active') || res.employees[0];
        setAdvForm((prev) => ({ ...prev, employee_id: prev.employee_id || firstActive.id }));
        setPayForm((prev) => ({ ...prev, employee_id: prev.employee_id || firstActive.id }));
      }
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(payMonth, attDate);
  }, [payMonth, attDate]);

  const handleEmpSubmit = async (e) => {
    e.preventDefault();
    if (!empForm.full_name.trim() || !empForm.phone.trim()) {
      onNotify('Please enter employee name and phone number.', 'error');
      return;
    }
    setSavingEmp(true);
    try {
      const payload = {
        ...empForm,
        monthly_salary: Number(empForm.monthly_salary || 0),
      };
      if (editingId) {
        await api.updateEmployee(editingId, payload);
        onNotify(`Updated ${empForm.full_name}'s details.`, 'success');
      } else {
        await api.createEmployee(payload);
        onNotify(`Added ${empForm.full_name} to your staff list.`, 'success');
      }
      setEmpForm({ ...EMPTY_EMP_FORM, joining_date: todayIso() });
      setEditingId(null);
      setShowEmpForm(false);
      await loadData(payMonth, attDate);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setSavingEmp(false);
    }
  };

  const handleStartEdit = (emp) => {
    setEditingId(emp.id);
    setEmpForm({
      full_name: emp.full_name || '',
      phone: emp.phone || '',
      role: emp.role || 'Staff',
      monthly_salary: String(emp.monthly_salary ?? ''),
      joining_date: emp.joining_date || todayIso(),
      address: emp.address || '',
      emergency_contact: emp.emergency_contact || '',
      notes: emp.notes || '',
      status: emp.status || 'Active',
    });
    setShowEmpForm(true);
    setSubTab('directory');
  };

  const handleDeleteEmployee = async (emp) => {
    if (!window.confirm(`Remove ${emp.full_name} and all their attendance/salary records?`)) return;
    try {
      await api.deleteEmployee(emp.id);
      onNotify(`Removed ${emp.full_name}.`, 'success');
      await loadData(payMonth, attDate);
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleMarkAttendance = async (emp, status) => {
    try {
      const note = attNotes[emp.id] ?? emp.today_note ?? '';
      await api.markAttendance(emp.id, { att_date: attDate, status, note });
      onNotify(`${emp.full_name} marked ${status.replace('_', ' ')} for ${attDate}.`, 'success');
      await loadData(payMonth, attDate);
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleMarkAllPresent = async () => {
    setMarkingAll(true);
    try {
      const res = await api.markAllPresent(attDate);
      onNotify(`Marked ${res.marked_count} active staff present for ${attDate}.`, 'success');
      await loadData(payMonth, attDate);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setMarkingAll(false);
    }
  };

  const handleAddAdvance = async (e) => {
    e.preventDefault();
    if (!advForm.employee_id || Number(advForm.amount) <= 0) {
      onNotify('Select an employee and enter an advance amount greater than 0.', 'error');
      return;
    }
    setSavingAdv(true);
    try {
      await api.addAdvance(advForm.employee_id, {
        advance_date: advForm.advance_date,
        amount: Number(advForm.amount),
        reason: advForm.reason,
      });
      onNotify('Advance money recorded and deducted from pending salary.', 'success');
      setAdvForm((prev) => ({ ...prev, amount: '', reason: '' }));
      await loadData(payMonth, attDate);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setSavingAdv(false);
    }
  };

  const handleDeleteAdvance = async (advanceId) => {
    try {
      await api.deleteAdvance(advanceId);
      onNotify('Advance entry deleted.', 'success');
      await loadData(payMonth, attDate);
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleAddPayment = async (e) => {
    e.preventDefault();
    if (!payForm.employee_id || Number(payForm.amount) <= 0) {
      onNotify('Select an employee and enter a payment amount greater than 0.', 'error');
      return;
    }
    setSavingPay(true);
    try {
      await api.addSalaryPayment(payForm.employee_id, {
        pay_month: payMonth,
        pay_date: payForm.pay_date,
        amount: Number(payForm.amount),
        payment_mode: payForm.payment_mode,
        note: payForm.note,
      });
      onNotify('Salary payment saved and pending balance updated.', 'success');
      setPayForm((prev) => ({ ...prev, amount: '', note: '' }));
      await loadData(payMonth, attDate);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setSavingPay(false);
    }
  };

  const handleDeletePayment = async (paymentId) => {
    try {
      await api.deleteSalaryPayment(paymentId);
      onNotify('Salary payment entry deleted.', 'success');
      await loadData(payMonth, attDate);
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleQuickPayPending = (emp) => {
    const due = Math.max(0, Math.round(emp.pending_salary || 0));
    setPayForm({
      employee_id: emp.id,
      pay_date: todayIso(),
      amount: due > 0 ? String(due) : '',
      payment_mode: 'Cash',
      note: `Salary settlement for ${payMonth}`,
    });
    setSubTab('payroll');
    onNotify(`Pre-filled ${emp.full_name}'s pending salary (${money(due)}). Click "Save Salary Payment" below.`, 'info');
  };

  const handleQuickAdvance = (emp) => {
    setAdvForm({
      employee_id: emp.id,
      advance_date: todayIso(),
      amount: '',
      reason: '',
    });
    setSubTab('payroll');
    onNotify(`Selected ${emp.full_name} in the Record Advance box below.`, 'info');
  };

  const handleDownloadPayroll = async () => {
    try {
      await api.downloadPayrollCsv(payMonth);
      onNotify(`Exported staff payroll sheet for ${payMonth}.`, 'success');
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  if (loading && !data) {
    return <LoadingSkeleton variant="table" />;
  }

  const summary = data?.summary || {
    total_staff: 0,
    active_staff: 0,
    present_on_date: 0,
    total_monthly_salary: 0,
    total_earned: 0,
    total_advances: 0,
    total_paid: 0,
    total_pending: 0,
  };
  const employees = data?.employees || [];
  const advances = data?.advances || [];
  const payments = data?.payments || [];

  const filteredEmployees = employees.filter((e) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      (e.full_name || '').toLowerCase().includes(q) ||
      (e.phone || '').toLowerCase().includes(q) ||
      (e.role || '').toLowerCase().includes(q) ||
      (e.address || '').toLowerCase().includes(q)
    );
  });

  const activeEmployees = employees.filter((e) => e.status === 'Active');

  return (
    <div className="space-y-6">
      {/* Header & Month/Date Controls */}
      <div className="rounded-2xl border border-amber-500/25 bg-gradient-to-r from-amber-500/10 via-slate-900/90 to-slate-900/90 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Users className="h-4 w-4 text-amber-400" />
            Staff, Attendance, Advances &amp; Salary Register
          </h2>
          <p className="text-xs text-slate-300 max-w-2xl">
            Register your shop/godown workers, mark daily attendance in one tap, record advance cash taken, and track
            exact pending salary automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[10px] text-slate-400 mb-1">Salary Month</label>
            <input
              type="month"
              value={payMonth}
              onChange={(e) => setPayMonth(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-400 mb-1">Attendance Date</label>
            <input
              type="date"
              value={attDate}
              onChange={(e) => setAttDate(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
            />
          </div>
          <button
            onClick={handleDownloadPayroll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3.5 py-2 text-xs font-semibold text-emerald-200 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> Export Payroll (.CSV)
          </button>
        </div>
      </div>

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] text-slate-400">ACTIVE STAFF</div>
          <div className="text-2xl font-bold text-white mt-1">{summary.active_staff}</div>
          <div className="text-xs text-slate-400 mt-0.5">{summary.total_staff} total registered</div>
        </div>
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 p-4">
          <div className="text-[11px] text-emerald-300">PRESENT ON {attDate}</div>
          <div className="text-2xl font-bold text-emerald-300 mt-1">
            {summary.present_on_date} / {summary.active_staff}
          </div>
          <div className="text-xs text-emerald-200/70 mt-0.5">Includes present &amp; half-day</div>
        </div>
        <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-4">
          <div className="text-[11px] text-amber-300">ADVANCES TAKEN ({payMonth})</div>
          <div className="text-2xl font-bold text-amber-300 mt-1">{money(summary.total_advances)}</div>
          <div className="text-xs text-amber-200/70 mt-0.5">Auto-deducted from salary</div>
        </div>
        <div className="rounded-xl border border-cyan-500/25 bg-cyan-950/20 p-4">
          <div className="text-[11px] text-cyan-300">PENDING SALARY ({payMonth})</div>
          <div className="text-2xl font-bold text-cyan-300 mt-1">{money(summary.total_pending)}</div>
          <div className="text-xs text-slate-300 mt-0.5">
            Earned {money(summary.total_earned)} • Paid {money(summary.total_paid)}
          </div>
        </div>
      </div>

      {/* 3 Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setSubTab('directory')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold border transition cursor-pointer ${
              subTab === 'directory'
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : 'bg-slate-900/70 text-slate-300 border-slate-800 hover:bg-slate-800'
            }`}
          >
            <Users className="h-3.5 w-3.5" /> 1. Staff Directory ({employees.length})
          </button>
          <button
            onClick={() => setSubTab('attendance')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold border transition cursor-pointer ${
              subTab === 'attendance'
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : 'bg-slate-900/70 text-slate-300 border-slate-800 hover:bg-slate-800'
            }`}
          >
            <CalendarCheck className="h-3.5 w-3.5" /> 2. Daily Attendance
          </button>
          <button
            onClick={() => setSubTab('payroll')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold border transition cursor-pointer ${
              subTab === 'payroll'
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : 'bg-slate-900/70 text-slate-300 border-slate-800 hover:bg-slate-800'
            }`}
          >
            <Wallet className="h-3.5 w-3.5" /> 3. Salary, Advances &amp; Pending Pay
          </button>
        </div>

        {subTab === 'directory' && (
          <button
            onClick={() => {
              if (showEmpForm && !editingId) {
                setShowEmpForm(false);
              } else {
                setEditingId(null);
                setEmpForm({ ...EMPTY_EMP_FORM, joining_date: todayIso() });
                setShowEmpForm(true);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-300 via-amber-400 to-yellow-500 hover:from-amber-200 hover:to-yellow-400 px-4 py-2 text-xs font-bold text-slate-950 cursor-pointer"
          >
            <UserPlus className="h-3.5 w-3.5" /> {showEmpForm && !editingId ? 'Close Form' : '+ Add New Employee'}
          </button>
        )}
      </div>

      {/* TAB 1: STAFF DIRECTORY */}
      {subTab === 'directory' && (
        <div className="space-y-4">
          {showEmpForm && (
            <form
              onSubmit={handleEmpSubmit}
              className="rounded-2xl border border-amber-500/35 bg-slate-900/90 p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white">
                  {editingId ? 'Edit Employee Details' : 'Register New Employee'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setShowEmpForm(false);
                    setEditingId(null);
                  }}
                  className="text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Full Name *</label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. Ramesh Kumar"
                    value={empForm.full_name}
                    onChange={(e) => setEmpForm({ ...empForm, full_name: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Phone Number *</label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. 9876543210"
                    value={empForm.phone}
                    onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Role / Work</label>
                  <input
                    type="text"
                    list="staff-role-options"
                    placeholder="Salesperson, Driver..."
                    value={empForm.role}
                    onChange={(e) => setEmpForm({ ...empForm, role: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                  <datalist id="staff-role-options">
                    <option value="Salesperson" />
                    <option value="Cashier" />
                    <option value="Godown Helper" />
                    <option value="Delivery Driver" />
                    <option value="Accountant" />
                    <option value="Shop Manager" />
                  </datalist>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Monthly Salary ({currency}) *</label>
                  <input
                    required
                    type="number"
                    min={0}
                    step="1"
                    placeholder="e.g. 15000"
                    value={empForm.monthly_salary}
                    onChange={(e) => setEmpForm({ ...empForm, monthly_salary: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Joining Date</label>
                  <input
                    type="date"
                    value={empForm.joining_date}
                    onChange={(e) => setEmpForm({ ...empForm, joining_date: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Emergency / Family Phone</label>
                  <input
                    type="text"
                    placeholder="Optional backup number"
                    value={empForm.emergency_contact}
                    onChange={(e) => setEmpForm({ ...empForm, emergency_contact: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Status</label>
                  <select
                    value={empForm.status}
                    onChange={(e) => setEmpForm({ ...empForm, status: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive (Left)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">ID / Shift Notes</label>
                  <input
                    type="text"
                    placeholder="e.g. Morning shift, Aadhaar verified"
                    value={empForm.notes}
                    onChange={(e) => setEmpForm({ ...empForm, notes: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Home Address</label>
                <input
                  type="text"
                  placeholder="House/Street, Area, City"
                  value={empForm.address}
                  onChange={(e) => setEmpForm({ ...empForm, address: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingEmp}
                  className="rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 px-5 py-2 text-xs font-bold text-slate-950 cursor-pointer"
                >
                  {savingEmp ? 'Saving...' : editingId ? 'Update Employee' : 'Save Employee'}
                </button>
              </div>
            </form>
          )}

          {employees.length > 0 && (
            <div className="flex items-center gap-2 max-w-md">
              <div className="relative flex-1">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search staff by name, phone, role or address..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900/80 pl-8 pr-3 py-2 text-xs text-white"
                />
              </div>
            </div>
          )}

          {filteredEmployees.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center space-y-3">
              <Users className="h-8 w-8 text-amber-400 mx-auto" />
              <div className="text-sm font-semibold text-white">
                {employees.length === 0 ? 'No employees registered yet' : 'No matching employee found'}
              </div>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Click &ldquo;+ Add New Employee&rdquo; to save your staff&apos;s name, phone, address, and monthly
                salary. Then mark attendance and advances easily!
              </p>
              {employees.length === 0 && (
                <button
                  onClick={() => setShowEmpForm(true)}
                  className="rounded-lg bg-amber-400 hover:bg-amber-300 px-4 py-2 text-xs font-bold text-slate-950 cursor-pointer"
                >
                  + Add Your First Employee
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredEmployees.map((emp) => (
                <div
                  key={emp.id}
                  className={`rounded-xl border p-4 space-y-3 ${
                    emp.status === 'Active'
                      ? 'border-slate-800 bg-slate-900/75'
                      : 'border-slate-800/60 bg-slate-900/40 opacity-70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-white">{emp.full_name}</span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                            emp.status === 'Active'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-slate-700 text-slate-300'
                          }`}
                        >
                          {emp.status}
                        </span>
                      </div>
                      <div className="text-xs text-amber-300 font-medium mt-0.5">{emp.role}</div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleStartEdit(emp)}
                        title="Edit employee"
                        className="rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 p-1.5 text-slate-300 cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => handleDeleteEmployee(emp)}
                        title="Delete employee"
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 p-1.5 text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1 text-xs text-slate-300">
                    <div className="flex items-center gap-1.5">
                      <Phone className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                      <span>{emp.phone}</span>
                      {emp.emergency_contact && (
                        <span className="text-slate-500">(Emergency: {emp.emergency_contact})</span>
                      )}
                    </div>
                    {emp.address && (
                      <div className="flex items-start gap-1.5 text-slate-400">
                        <MapPin className="h-3.5 w-3.5 text-slate-500 shrink-0 mt-0.5" />
                        <span>{emp.address}</span>
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500">
                      Joined: {emp.joining_date} {emp.notes ? `• ${emp.notes}` : ''}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-center">
                    <div>
                      <div className="text-[10px] text-slate-400">Monthly Pay</div>
                      <div className="text-xs font-bold text-white">{money(emp.monthly_salary)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">Advance</div>
                      <div className="text-xs font-bold text-amber-300">{money(emp.advance_taken)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">Pending</div>
                      <div
                        className={`text-xs font-bold ${
                          emp.pending_salary > 0 ? 'text-cyan-300' : 'text-emerald-300'
                        }`}
                      >
                        {money(emp.pending_salary)}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DAILY ATTENDANCE */}
      {subTab === 'attendance' && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white">Daily Attendance Sheet — {attDate}</h3>
              <p className="text-xs text-slate-400">
                Tap Present, Half Day, Paid Leave, or Absent. Absent &amp; Half-Day automatically adjust this
                month&apos;s salary.
              </p>
            </div>
            {activeEmployees.length > 0 && (
              <button
                onClick={handleMarkAllPresent}
                disabled={markingAll}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 px-4 py-2 text-xs font-bold text-slate-950 cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                {markingAll ? 'Marking...' : 'Mark All Active Staff Present'}
              </button>
            )}
          </div>

          {activeEmployees.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
              No active staff registered yet. Add employees in the &ldquo;Staff Directory&rdquo; tab first.
            </div>
          ) : (
            <div className="space-y-3">
              {activeEmployees.map((emp) => {
                const counts = emp.attendance_summary || { present: 0, half_day: 0, absent: 0, paid_leave: 0 };
                return (
                  <div
                    key={emp.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-48">
                      <div className="text-sm font-semibold text-white">
                        {emp.full_name}{' '}
                        <span className="text-xs font-normal text-amber-300">({emp.role})</span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {payMonth}: <span className="text-emerald-300">{counts.present}P</span> •{' '}
                        <span className="text-amber-300">{counts.half_day}H</span> •{' '}
                        <span className="text-sky-300">{counts.paid_leave}L</span> •{' '}
                        <span className="text-rose-300">{counts.absent}A</span>
                      </div>
                    </div>

                    <input
                      type="text"
                      placeholder="Optional note (e.g. half day)"
                      value={attNotes[emp.id] !== undefined ? attNotes[emp.id] : emp.today_note || ''}
                      onChange={(e) => setAttNotes((prev) => ({ ...prev, [emp.id]: e.target.value }))}
                      className="flex-1 min-w-40 max-w-xs rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
                    />

                    <div className="flex flex-wrap items-center gap-1.5">
                      {ATT_BUTTONS.map((btn) => {
                        const isSelected = emp.today_attendance === btn.key;
                        return (
                          <button
                            key={btn.key}
                            onClick={() => handleMarkAttendance(emp, btn.key)}
                            className={`rounded-lg border px-3 py-1.5 text-xs transition cursor-pointer ${
                              isSelected
                                ? btn.activeCls
                                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            {btn.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SALARY, ADVANCES & PENDING PAY */}
      {subTab === 'payroll' && (
        <div className="space-y-6">
          {/* Monthly Salary Register Table */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Banknote className="h-4 w-4 text-emerald-400" />
                  Monthly Salary &amp; Pending Balance — {payMonth}
                </h3>
                <p className="text-xs text-slate-400">
                  Pending Salary = Earned Salary (after absent/half-day deduction) − Advance Taken − Salary Paid
                </p>
              </div>
            </div>

            {employees.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">
                Add employees in &ldquo;Staff Directory&rdquo; to manage their salaries and advances.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-2.5 pr-3">Employee</th>
                      <th className="py-2.5 px-3 text-right">Monthly Salary</th>
                      <th className="py-2.5 px-3 text-center">Attendance</th>
                      <th className="py-2.5 px-3 text-right">Leave Cut</th>
                      <th className="py-2.5 px-3 text-right">Earned</th>
                      <th className="py-2.5 px-3 text-right">Advance Taken</th>
                      <th className="py-2.5 px-3 text-right">Paid</th>
                      <th className="py-2.5 px-3 text-right">Pending Salary</th>
                      <th className="py-2.5 pl-3 text-right">Quick Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {employees.map((emp) => {
                      const att = emp.attendance_summary || { present: 0, half_day: 0, absent: 0, paid_leave: 0 };
                      return (
                        <tr key={emp.id} className="hover:bg-slate-800/40">
                          <td className="py-2.5 pr-3">
                            <div className="font-semibold text-white">{emp.full_name}</div>
                            <div className="text-[11px] text-slate-400">{emp.role}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-200">{money(emp.monthly_salary)}</td>
                          <td className="py-2.5 px-3 text-center text-[11px]">
                            <span className="text-emerald-300">{att.present}P</span> /{' '}
                            <span className="text-amber-300">{att.half_day}H</span> /{' '}
                            <span className="text-rose-300">{att.absent}A</span>
                          </td>
                          <td className="py-2.5 px-3 text-right text-rose-300">{money(emp.deduction)}</td>
                          <td className="py-2.5 px-3 text-right text-white font-medium">{money(emp.earned_salary)}</td>
                          <td className="py-2.5 px-3 text-right text-amber-300 font-medium">{money(emp.advance_taken)}</td>
                          <td className="py-2.5 px-3 text-right text-emerald-300">{money(emp.salary_paid)}</td>
                          <td className="py-2.5 px-3 text-right font-bold">
                            {emp.pending_salary > 0 ? (
                              <span className="text-cyan-300">{money(emp.pending_salary)}</span>
                            ) : emp.pending_salary < 0 ? (
                              <span className="text-rose-300" title="Overpaid / extra advance carried">
                                {money(emp.pending_salary)}
                              </span>
                            ) : (
                              <span className="text-emerald-400">Settled</span>
                            )}
                          </td>
                          <td className="py-2.5 pl-3 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              onClick={() => handleQuickAdvance(emp)}
                              className="rounded border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-2 py-1 text-[11px] font-medium text-amber-200 cursor-pointer"
                            >
                              + Advance
                            </button>
                            <button
                              onClick={() => handleQuickPayPending(emp)}
                              className="rounded border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-2 py-1 text-[11px] font-semibold text-emerald-200 cursor-pointer"
                            >
                              Pay Salary
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Two Side-by-Side Panels: Record Advance & Pay Salary */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Advance Money Panel */}
            <div className="rounded-xl border border-amber-500/25 bg-slate-900/75 p-5 space-y-4">
              <div>
                <h4 className="text-sm font-bold text-amber-300">Record Advance Money Taken</h4>
                <p className="text-xs text-slate-400">
                  When staff takes cash in advance before month-end, record it here so it is automatically subtracted.
                </p>
              </div>

              <form onSubmit={handleAddAdvance} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Employee *</label>
                  <select
                    required
                    value={advForm.employee_id}
                    onChange={(e) => setAdvForm({ ...advForm, employee_id: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="">Select Employee</option>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.full_name} ({e.role})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Date</label>
                  <input
                    type="date"
                    value={advForm.advance_date}
                    onChange={(e) => setAdvForm({ ...advForm, advance_date: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Advance Amount ({currency}) *</label>
                  <input
                    required
                    type="number"
                    min={1}
                    step="1"
                    placeholder="e.g. 2000"
                    value={advForm.amount}
                    onChange={(e) => setAdvForm({ ...advForm, amount: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Reason / Note</label>
                  <input
                    type="text"
                    placeholder="e.g. Medical / Festival"
                    value={advForm.reason}
                    onChange={(e) => setAdvForm({ ...advForm, reason: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div className="sm:col-span-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={savingAdv || employees.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 px-4 py-2 text-xs font-bold text-slate-950 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> {savingAdv ? 'Saving...' : 'Save Advance'}
                  </button>
                </div>
              </form>

              <div className="border-t border-slate-800 pt-3 space-y-2 max-h-56 overflow-y-auto">
                <div className="text-[11px] font-semibold text-slate-400 uppercase">
                  Advances Given in {payMonth} ({advances.length})
                </div>
                {advances.length === 0 ? (
                  <div className="text-xs text-slate-500">No advances recorded for {payMonth}.</div>
                ) : (
                  advances.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-white">{a.employee_name}</span>
                        <span className="text-slate-400"> • {a.advance_date}</span>
                        {a.reason && <div className="text-[11px] text-slate-400">{a.reason}</div>}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-amber-300">{money(a.amount)}</span>
                        <button
                          onClick={() => handleDeleteAdvance(a.id)}
                          title="Delete advance"
                          className="text-rose-400 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Salary Payment Panel */}
            <div className="rounded-xl border border-emerald-500/25 bg-slate-900/75 p-5 space-y-4">
              <div>
                <h4 className="text-sm font-bold text-emerald-300">Pay Salary (Pending Balance)</h4>
                <p className="text-xs text-slate-400">
                  Record cash, UPI, or bank salary payouts for {payMonth} to clear pending dues.
                </p>
              </div>

              <form onSubmit={handleAddPayment} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Employee *</label>
                  <select
                    required
                    value={payForm.employee_id}
                    onChange={(e) => setPayForm({ ...payForm, employee_id: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="">Select Employee</option>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.full_name} (Pending: {money(e.pending_salary)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Payment Date</label>
                  <input
                    type="date"
                    value={payForm.pay_date}
                    onChange={(e) => setPayForm({ ...payForm, pay_date: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Amount Paid ({currency}) *</label>
                  <input
                    required
                    type="number"
                    min={1}
                    step="1"
                    placeholder="e.g. 12000"
                    value={payForm.amount}
                    onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Mode</label>
                  <select
                    value={payForm.payment_mode}
                    onChange={(e) => setPayForm({ ...payForm, payment_mode: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-slate-400 mb-1">Note</label>
                  <input
                    type="text"
                    placeholder="e.g. Full salary paid"
                    value={payForm.note}
                    onChange={(e) => setPayForm({ ...payForm, note: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div className="sm:col-span-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={savingPay || employees.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 px-4 py-2 text-xs font-bold text-slate-950 cursor-pointer"
                  >
                    <Banknote className="h-3.5 w-3.5" /> {savingPay ? 'Saving...' : 'Save Salary Payment'}
                  </button>
                </div>
              </form>

              <div className="border-t border-slate-800 pt-3 space-y-2 max-h-56 overflow-y-auto">
                <div className="text-[11px] font-semibold text-slate-400 uppercase">
                  Salary Payments in {payMonth} ({payments.length})
                </div>
                {payments.length === 0 ? (
                  <div className="text-xs text-slate-500">No salary payments recorded for {payMonth}.</div>
                ) : (
                  payments.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-white">{p.employee_name}</span>
                        <span className="text-slate-400">
                          {' '}
                          • {p.pay_date} ({p.payment_mode})
                        </span>
                        {p.note && <div className="text-[11px] text-slate-400">{p.note}</div>}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-emerald-300">{money(p.amount)}</span>
                        <button
                          onClick={() => handleDeletePayment(p.id)}
                          title="Delete payment"
                          className="text-rose-400 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
