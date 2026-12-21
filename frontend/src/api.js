const BASE = import.meta.env.VITE_API_BASE || '/api';
const TOKEN_KEY = 'laxmi_session_token';

export function getStoredToken() {
  return sessionStorage.getItem(TOKEN_KEY) || '';
}

export function setStoredToken(token) {
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, token);
  } else {
    sessionStorage.removeItem(TOKEN_KEY);
  }
}

async function request(path, options = {}) {
  const token = getStoredToken();
  const headers = { ...(options.headers || {}) };
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers,
    credentials: 'same-origin',
  });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      if (err?.detail) detail = err.detail;
    } catch {
      // ignore json parse error
    }
    if (res.status === 401) {
      setStoredToken('');
    }
    throw new Error(detail);
  }
  return res.json();
}

async function downloadBlob(path, filename) {
  const token = getStoredToken();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(`${BASE}${path}`, { headers, credentials: 'same-origin' });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function formatCurrency(value, symbol = '₹', maxFractionDigits = 0) {
  const num = Number(value || 0);
  const locale = symbol === '₹' ? 'en-IN' : 'en-US';
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: maxFractionDigits,
    maximumFractionDigits: maxFractionDigits,
  }).format(Math.abs(num));
  return `${num < 0 ? '-' : ''}${symbol}${formatted}`;
}

export const api = {
  health: () => request('/health'),
  signup: (payload) =>
    request('/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  login: (payload) =>
    request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/auth/me'),
  updateSettings: (payload) =>
    request('/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  listDatasets: () => request('/datasets'),
  downloadTemplateCsv: () => downloadBlob('/datasets/template-csv', 'laxmi_sales_template.csv'),
  loadSample: (preset, horizonDays = 30) =>
    request('/datasets/load-sample', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset, horizon_days: horizonDays }),
    }),
  inspectUpload: (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('/datasets/inspect', { method: 'POST', body: form });
  },
  uploadDataset: ({ file, datasetName, columnMapping, horizonDays, leadTimeDays }) => {
    const form = new FormData();
    form.append('file', file);
    form.append('dataset_name', datasetName || '');
    form.append('column_mapping_json', columnMapping ? JSON.stringify(columnMapping) : '');
    form.append('horizon_days', String(horizonDays || 30));
    form.append('lead_time_days', String(leadTimeDays || 7));
    return request('/datasets/upload', { method: 'POST', body: form });
  },
  deleteDataset: (datasetId) => request(`/datasets/${datasetId}`, { method: 'DELETE' }),

  // Direct Sales CRUD
  listSales: (datasetId, search = '') =>
    request(`/sales/${datasetId}?search=${encodeURIComponent(search)}`),
  addSaleEntry: (payload) =>
    request('/sales/entry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateSaleEntry: (datasetId, saleId, payload) =>
    request(`/sales/${datasetId}/${saleId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteSaleEntry: (datasetId, saleId) =>
    request(`/sales/${datasetId}/${saleId}`, { method: 'DELETE' }),
  analyzeDataset: (datasetId) =>
    request(`/datasets/${datasetId}/analyze`, { method: 'POST' }),

  getDashboard: (datasetId) => request(`/dashboard/${datasetId}`),
  getForecasts: (datasetId, { sku = 'ALL', category = 'ALL' } = {}) =>
    request(`/forecasts/${datasetId}?sku=${encodeURIComponent(sku)}&category=${encodeURIComponent(category)}`),
  runForecasts: (datasetId, { horizonDays, leadTimeDays }) =>
    request(`/forecasts/${datasetId}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ horizon_days: horizonDays, lead_time_days: leadTimeDays }),
    }),
  downloadPurchaseOrderCsv: (datasetId) =>
    downloadBlob(`/forecasts/${datasetId}/purchase-order-csv`, `purchase_order_${datasetId}.csv`),
  getAnomalies: (datasetId, { severity = 'ALL', anomalyType = 'ALL', status = 'ALL' } = {}) =>
    request(
      `/anomalies/${datasetId}?severity=${encodeURIComponent(severity)}&anomaly_type=${encodeURIComponent(
        anomalyType
      )}&status=${encodeURIComponent(status)}`
    ),
  runAnomalies: (datasetId, zThreshold) =>
    request(`/anomalies/${datasetId}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ z_threshold: zThreshold }),
    }),
  updateAnomalyStatus: (datasetId, anomalyId, payload) =>
    request(`/anomalies/${datasetId}/${anomalyId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  listReports: (datasetId) => request(`/reports/${datasetId}`),
  generateReport: (datasetId, { focus, provider, apiKey }) =>
    request(`/reports/${datasetId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ focus, provider, api_key: apiKey || null }),
    }),
  askCopilot: ({ datasetId, question, provider, apiKey }) =>
    request('/copilot/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataset_id: datasetId, question, provider, api_key: apiKey || null }),
    }),
  getSqlPresets: (datasetId) => request(`/sql/presets?dataset_id=${encodeURIComponent(datasetId)}`),
  runSql: (query, datasetId) =>
    request('/sql/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, dataset_id: datasetId, limit: 250 }),
    }),
  getPowerBiAssets: (datasetId) => request(`/powerbi/assets?dataset_id=${encodeURIComponent(datasetId)}`),
  downloadPowerBiZip: (datasetId) =>
    downloadBlob(`/powerbi/export/${encodeURIComponent(datasetId)}`, `laxmi_insightflow_powerbi_${datasetId}.zip`),

  // Staff, Attendance, Advances & Salary APIs
  getEmployees: ({ payMonth, attDate } = {}) => {
    const params = new URLSearchParams();
    if (payMonth) params.set('pay_month', payMonth);
    if (attDate) params.set('att_date', attDate);
    const qs = params.toString();
    return request(`/employees${qs ? `?${qs}` : ''}`);
  },
  createEmployee: (payload) =>
    request('/employees', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateEmployee: (employeeId, payload) =>
    request(`/employees/${employeeId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteEmployee: (employeeId) =>
    request(`/employees/${employeeId}`, {
      method: 'DELETE',
    }),
  markAttendance: (employeeId, payload) =>
    request(`/employees/${employeeId}/attendance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  markAllPresent: (attDate) =>
    request('/employees/attendance/mark-all-present', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ att_date: attDate }),
    }),
  addAdvance: (employeeId, payload) =>
    request(`/employees/${employeeId}/advances`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteAdvance: (advanceId) =>
    request(`/employees/advances/${advanceId}`, {
      method: 'DELETE',
    }),
  addSalaryPayment: (employeeId, payload) =>
    request(`/employees/${employeeId}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteSalaryPayment: (paymentId) =>
    request(`/employees/payments/${paymentId}`, {
      method: 'DELETE',
    }),
  downloadPayrollCsv: (payMonth) =>
    downloadBlob(
      `/employees/payroll-csv${payMonth ? `?pay_month=${encodeURIComponent(payMonth)}` : ''}`,
      `staff_payroll_${payMonth || 'current'}.csv`
    ),
};
