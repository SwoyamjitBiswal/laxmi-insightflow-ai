import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  Lightbulb,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { api, formatCurrency } from '../api';
import LoadingSkeleton from './LoadingSkeleton';

const URGENCY_LABELS = {
  critical: 'Urgent',
  high: 'Important',
  medium: 'Note',
};

const URGENCY_STYLES = {
  critical: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  high: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  medium: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
};

const STATUS_LABELS = {
  open: 'New / Open',
  acknowledged: 'Checked',
  resolved: 'Fixed',
};

const STATUS_BADGE = {
  open: 'bg-rose-500/10 text-rose-300 border-rose-500/20',
  acknowledged: 'bg-amber-500/10 text-amber-300 border-amber-500/20',
  resolved: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20',
};

const TYPE_META = {
  stockout_risk: {
    label: 'Low Stock Risk',
    chip: 'bg-rose-500/15 text-rose-200 border-rose-500/25',
  },
  margin_anomaly: {
    label: 'Loss / Low Profit Sale',
    chip: 'bg-amber-500/15 text-amber-200 border-amber-500/25',
  },
  demand_spike: {
    label: 'Sudden Sales Jump',
    chip: 'bg-emerald-500/15 text-emerald-200 border-emerald-500/25',
  },
  demand_drop: {
    label: 'Sudden Sales Drop',
    chip: 'bg-orange-500/15 text-orange-200 border-orange-500/25',
  },
  overstock_stagnation: {
    label: 'Slow / Excess Stock',
    chip: 'bg-sky-500/15 text-sky-200 border-sky-500/25',
  },
};

function formatComparison(a) {
  if (a.anomaly_type === 'margin_anomaly') {
    return {
      nowLabel: 'Profit Margin Now',
      nowVal: `${a.observed_value}%`,
      normalLabel: 'Normal Margin',
      normalVal: `${a.expected_value}%`,
    };
  }
  if (a.anomaly_type === 'stockout_risk' || a.anomaly_type === 'overstock_stagnation') {
    return {
      nowLabel: 'Stock Left For',
      nowVal: `${a.observed_value} days`,
      normalLabel: 'Safe Target',
      normalVal: `${a.expected_value} days`,
    };
  }
  return {
    nowLabel: 'Units Sold',
    nowVal: `${a.observed_value} units`,
    normalLabel: 'Usual Daily Sales',
    normalVal: `${a.expected_value} units`,
  };
}

export default function AnomaliesTab({ datasetId, currency = '₹', onNotify, onRefreshDashboard }) {
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [zThreshold, setZThreshold] = useState(2.2);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [notes, setNotes] = useState({});

  const money = (v) => formatCurrency(v, currency, 0);

  const loadAnomalies = async (sev = severityFilter, typ = typeFilter, st = statusFilter) => {
    setLoading(true);
    try {
      const res = await api.getAnomalies(datasetId, { severity: sev, anomalyType: typ, status: st });
      setData(res);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnomalies('ALL', 'ALL', 'ALL');
  }, [datasetId]);

  const handleFilter = (sev, typ, st) => {
    setSeverityFilter(sev);
    setTypeFilter(typ);
    setStatusFilter(st);
    loadAnomalies(sev, typ, st);
  };

  const handleRerun = async () => {
    setRunning(true);
    try {
      const res = await api.runAnomalies(datasetId, zThreshold);
      onNotify(
        `Check complete: found ${res.total} unusual alert${res.total === 1 ? '' : 's'} (${res.critical} urgent).`,
        'success'
      );
      await loadAnomalies(severityFilter, typeFilter, statusFilter);
      await onRefreshDashboard();
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleStatusUpdate = async (anomalyId, nextStatus) => {
    try {
      const note = notes[anomalyId] ?? '';
      await api.updateAnomalyStatus(datasetId, anomalyId, {
        status: nextStatus,
        resolution_note: note,
      });
      onNotify(`Alert marked as ${STATUS_LABELS[nextStatus] || nextStatus}.`, 'success');
      await loadAnomalies(severityFilter, typeFilter, statusFilter);
      await onRefreshDashboard();
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const summary = data?.summary || {
    total: 0,
    open_count: 0,
    resolved_count: 0,
    critical: 0,
    high: 0,
    medium: 0,
    total_impact_usd: 0,
  };
  const anomalies = data?.anomalies || [];

  const openByType = anomalies.reduce((acc, item) => {
    if (item.status !== 'resolved') {
      acc[item.anomaly_type] = (acc[item.anomaly_type] || 0) + 1;
    }
    return acc;
  }, {});

  if (loading && !data) {
    return <LoadingSkeleton variant="table" />;
  }

  return (
    <div className="space-y-6">
      {/* Friendly Header Banner */}
      <div className="rounded-2xl border border-amber-500/25 bg-gradient-to-r from-amber-500/10 via-slate-900/90 to-slate-900/90 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            Simple Sales &amp; Stock Alerts for Your Shop
          </h2>
          <p className="text-xs text-slate-300 max-w-2xl">
            We automatically watch your daily sales, stock levels, and profit margins to warn you early if an item is
            running low, selling at a loss, or suddenly moving much faster/slower than normal.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div>
            <label className="block text-[10px] text-slate-400 mb-1">Alert Sensitivity</label>
            <select
              value={String(zThreshold)}
              onChange={(e) => setZThreshold(Number(e.target.value))}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value="1.7">Strict (Catch Small Changes)</option>
              <option value="2.2">Normal (Recommended)</option>
              <option value="2.8">Relaxed (Only Big Surprises)</option>
            </select>
          </div>
          <button
            onClick={handleRerun}
            disabled={running}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 px-4 py-2 text-xs font-bold text-slate-950 transition cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${running ? 'animate-spin' : ''}`} />
            {running ? 'Checking...' : 'Check Alerts Now'}
          </button>
        </div>
      </div>

      {/* Plain-English Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] text-slate-400">ACTIVE ALERTS</div>
          <div className="text-2xl font-bold text-white mt-1">{summary.open_count}</div>
          <div className="text-xs text-emerald-300/90 mt-0.5">{summary.resolved_count} already fixed</div>
        </div>
        <div className="rounded-xl border border-rose-500/25 bg-rose-950/20 p-4">
          <div className="text-[11px] text-rose-300">URGENT (ACT TODAY)</div>
          <div className="text-2xl font-bold text-rose-300 mt-1">{summary.critical}</div>
          <div className="text-xs text-rose-200/70 mt-0.5">Low stock or loss-making sales</div>
        </div>
        <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-4">
          <div className="text-[11px] text-amber-300">IMPORTANT (THIS WEEK)</div>
          <div className="text-2xl font-bold text-amber-300 mt-1">{summary.high}</div>
          <div className="text-xs text-amber-200/70 mt-0.5">Review stock or pricing soon</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] text-slate-400">ESTIMATED MONEY IMPACT</div>
          <div className="text-2xl font-bold text-cyan-300 mt-1">{money(summary.total_impact_usd)}</div>
          <div className="text-xs text-slate-400 mt-0.5">At-risk sales or locked stock</div>
        </div>
      </div>

      {/* Quick Filter Bar & Alert Type Pills */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Alert Status</label>
              <select
                value={statusFilter}
                onChange={(e) => handleFilter(severityFilter, typeFilter, e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="open">New / Open</option>
                <option value="acknowledged">Checked</option>
                <option value="resolved">Fixed</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Urgency Level</label>
              <select
                value={severityFilter}
                onChange={(e) => handleFilter(e.target.value, typeFilter, statusFilter)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value="ALL">All Levels</option>
                <option value="critical">Urgent</option>
                <option value="high">Important</option>
                <option value="medium">Note</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">What Happened</label>
              <select
                value={typeFilter}
                onChange={(e) => handleFilter(severityFilter, e.target.value, statusFilter)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value="ALL">All Alert Types</option>
                <option value="stockout_risk">Low Stock Risk</option>
                <option value="margin_anomaly">Loss / Low Profit Sale</option>
                <option value="demand_spike">Sudden Sales Jump</option>
                <option value="demand_drop">Sudden Sales Drop</option>
                <option value="overstock_stagnation">Slow / Excess Stock</option>
              </select>
            </div>
          </div>

          {(severityFilter !== 'ALL' || typeFilter !== 'ALL' || statusFilter !== 'ALL') && (
            <button
              onClick={() => handleFilter('ALL', 'ALL', 'ALL')}
              className="rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 px-3 py-2 text-xs text-slate-200 cursor-pointer"
            >
              Show All Alerts
            </button>
          )}
        </div>

        {/* Clickable Type Summary Chips */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-800/80">
          <span className="text-[11px] text-slate-400 mr-1">Quick View:</span>
          {Object.entries(TYPE_META).map(([key, meta]) => {
            const count = openByType[key] || 0;
            const active = typeFilter === key;
            return (
              <button
                key={key}
                onClick={() => handleFilter(severityFilter, active ? 'ALL' : key, statusFilter)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                  active
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : count > 0
                      ? meta.chip
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                {meta.label}: <span className="font-bold">{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Plain-English Alert Cards */}
      <div className="space-y-3">
        {anomalies.length === 0 ? (
          <div className="rounded-xl border border-emerald-500/25 bg-slate-900/70 p-8 text-center space-y-2">
            <ShieldCheck className="h-8 w-8 text-emerald-400 mx-auto" />
            <div className="text-sm font-semibold text-white">No unusual alerts right now</div>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Everything matching your filter looks normal! Add more sales entries or click &ldquo;Check Alerts Now&rdquo;
              after updating your stock or prices.
            </p>
          </div>
        ) : (
          anomalies.map((a) => {
            const currentNote = notes[a.id] !== undefined ? notes[a.id] : a.resolution_note || '';
            const typeInfo = TYPE_META[a.anomaly_type] || {
              label: a.anomaly_type.replace('_', ' '),
              chip: 'bg-slate-800 text-slate-200 border-slate-700',
            };
            const cmp = formatComparison(a);
            return (
              <div
                key={a.id}
                className={`rounded-xl border p-4 space-y-3 transition ${
                  a.status === 'resolved'
                    ? 'border-slate-800/60 bg-slate-900/40 opacity-75'
                    : 'border-slate-800 bg-slate-900/75 hover:border-slate-700'
                }`}
              >
                {/* Top Row */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded border ${URGENCY_STYLES[a.severity] || URGENCY_STYLES.medium}`}>
                      {URGENCY_LABELS[a.severity] || a.severity}
                    </span>
                    <span className={`text-[10px] uppercase font-semibold px-2 py-0.5 rounded border ${STATUS_BADGE[a.status || 'open']}`}>
                      {STATUS_LABELS[a.status || 'open'] || a.status}
                    </span>
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${typeInfo.chip}`}>
                      {typeInfo.label}
                    </span>
                    <span className="text-sm font-bold text-white">{a.product_name}</span>
                    <span className="text-xs font-mono text-cyan-300">({a.sku})</span>
                    <span className="text-xs text-slate-400">• {a.event_date}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-slate-300">
                      {cmp.nowLabel}: <strong className="text-white">{cmp.nowVal}</strong>{' '}
                      <span className="text-slate-500">vs {cmp.normalLabel}: {cmp.normalVal}</span>
                    </span>
                    <span className="font-bold text-amber-300">{money(a.impact_usd)} impact</span>
                  </div>
                </div>

                {/* What Happened */}
                <div className="text-xs text-slate-200 leading-relaxed">
                  <span className="font-semibold text-slate-400">What happened: </span>
                  {a.reason_summary || a.summary}
                </div>

                {/* What To Do */}
                <div className="flex items-start gap-2 rounded-lg bg-emerald-950/25 border border-emerald-500/25 px-3 py-2 text-xs text-emerald-200">
                  <Lightbulb className="h-4 w-4 mt-0.5 shrink-0 text-emerald-400" />
                  <span>
                    <strong className="text-emerald-300">What you should do:</strong> {a.recommended_action}
                  </span>
                </div>

                {/* Simple Action Buttons */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <input
                    type="text"
                    placeholder="Write a quick note (e.g. Ordered fresh stock, checked price)..."
                    value={currentNote}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [a.id]: e.target.value }))}
                    className="flex-1 min-w-56 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-amber-400"
                  />
                  <div className="flex items-center gap-2">
                    {a.status !== 'acknowledged' && a.status !== 'resolved' && (
                      <button
                        onClick={() => handleStatusUpdate(a.id, 'acknowledged')}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-1.5 text-xs font-medium text-amber-300 cursor-pointer"
                      >
                        <Eye className="h-3.5 w-3.5" /> Mark Checked
                      </button>
                    )}
                    {a.status !== 'resolved' ? (
                      <button
                        onClick={() => handleStatusUpdate(a.id, 'resolved')}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-1.5 text-xs font-medium text-emerald-300 cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" /> Mark Fixed
                      </button>
                    ) : (
                      <button
                        onClick={() => handleStatusUpdate(a.id, 'open')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> Reopen
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
