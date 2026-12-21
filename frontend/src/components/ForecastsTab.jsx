import React, { useEffect, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Download, PackageCheck, RefreshCw, TrendingUp } from 'lucide-react';
import { api, formatCurrency } from '../api';
import LoadingSkeleton from './LoadingSkeleton';

export default function ForecastsTab({
  datasetId,
  categories,
  currency = '$',
  defaultHorizon = 30,
  defaultLeadTime = 7,
  onNotify,
  onRefreshDashboard,
}) {
  const [selectedSku, setSelectedSku] = useState('ALL');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [horizonDays, setHorizonDays] = useState(defaultHorizon);
  const [leadTimeDays, setLeadTimeDays] = useState(defaultLeadTime);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);

  const money = (v, dec = 0) => formatCurrency(v, currency, dec);

  const loadForecasts = async (sku = selectedSku, cat = selectedCategory) => {
    setLoading(true);
    try {
      const res = await api.getForecasts(datasetId, { sku, category: cat });
      setData(res);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setHorizonDays(defaultHorizon);
  }, [defaultHorizon]);

  useEffect(() => {
    setLeadTimeDays(defaultLeadTime);
  }, [defaultLeadTime]);

  useEffect(() => {
    setSelectedSku('ALL');
    setSelectedCategory('ALL');
    loadForecasts('ALL', 'ALL');
  }, [datasetId]);

  const handleFilterChange = (nextSku, nextCat) => {
    setSelectedSku(nextSku);
    setSelectedCategory(nextCat);
    loadForecasts(nextSku, nextCat);
  };

  const handleRerun = async () => {
    setRunning(true);
    try {
      const res = await api.runForecasts(datasetId, { horizonDays, leadTimeDays });
      onNotify(
        `ML Forecast updated: ${res.horizon_days}-day horizon across ${res.skus_forecasted} SKUs (Avg MAPE ${res.avg_mape}%).`,
        'success'
      );
      await loadForecasts(selectedSku, selectedCategory);
      await onRefreshDashboard();
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleDownloadPO = async () => {
    try {
      await api.downloadPurchaseOrderCsv(datasetId);
      onNotify('Exported supplier Purchase Order CSV.', 'success');
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const skuTable = data?.sku_table || [];
  const series = data?.series || [];
  const filteredSkuTable = skuTable.filter((s) => {
    if (selectedSku !== 'ALL') return s.sku === selectedSku;
    if (selectedCategory !== 'ALL') return s.category === selectedCategory;
    return true;
  });
  const isFiltered = selectedSku !== 'ALL' || selectedCategory !== 'ALL';
  const hasForecastData = skuTable.some((s) => (s.forecast_units || 0) > 0);
  const showChartDots = series.length > 0 && series.length <= 20;

  const avgWmape =
    filteredSkuTable.length > 0
      ? (filteredSkuTable.reduce((acc, s) => acc + (s.wmape ?? s.mape ?? 0), 0) / filteredSkuTable.length).toFixed(2)
      : '0.00';
  const avgMae =
    filteredSkuTable.length > 0
      ? (filteredSkuTable.reduce((acc, s) => acc + (s.mae ?? 0), 0) / filteredSkuTable.length).toFixed(2)
      : '0.00';
  const totalPredUnits = filteredSkuTable.reduce((acc, s) => acc + (s.forecast_units || 0), 0);
  const totalPredRev = filteredSkuTable.reduce((acc, s) => acc + (s.forecast_revenue || 0), 0);
  const reorderNeeded = filteredSkuTable.filter((s) => s.recommended_order_qty > 0);
  const estimatedPoCost = reorderNeeded.reduce((acc, s) => acc + s.recommended_order_qty * (s.unit_cost || 0), 0);

  if (loading && !data) {
    return <LoadingSkeleton variant="table" />;
  }

  return (
    <div className="space-y-6">
      {/* Controls Bar */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Product (SKU)</label>
            <select
              value={selectedSku}
              onChange={(e) => handleFilterChange(e.target.value, 'ALL')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white min-w-52"
            >
              <option value="ALL">All Products (Entire Shop)</option>
              {skuTable.map((s) => (
                <option key={s.sku} value={s.sku}>
                  {s.sku} — {s.product_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Or Category</label>
            <select
              value={selectedCategory}
              onChange={(e) => handleFilterChange('ALL', e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white min-w-40"
            >
              <option value="ALL">All Categories</option>
              {(categories || []).map((c) => (
                <option key={c.category} value={c.category}>
                  {c.category}
                </option>
              ))}
            </select>
          </div>

          {isFiltered && (
            <button
              onClick={() => handleFilterChange('ALL', 'ALL')}
              className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 px-3 py-2 text-xs font-medium text-cyan-200 cursor-pointer"
            >
              Show All Products
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Forecast Horizon</label>
            <select
              value={horizonDays}
              onChange={(e) => setHorizonDays(Number(e.target.value))}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value={14}>14 Days</option>
              <option value={30}>30 Days</option>
              <option value={60}>60 Days</option>
              <option value={90}>90 Days</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Supplier Lead Time (Days)</label>
            <input
              type="number"
              min={1}
              max={60}
              value={leadTimeDays}
              onChange={(e) => setLeadTimeDays(Number(e.target.value))}
              className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </div>

          <button
            onClick={handleRerun}
            disabled={running}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white transition cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${running ? 'animate-spin' : ''}`} />
            {running ? 'Calculating...' : 'Recalculate Forecast'}
          </button>
        </div>
      </div>

      {!hasForecastData && skuTable.length > 0 && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/25 p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold text-indigo-200">Forecast has not been calculated for your latest entries yet</div>
            <div className="text-xs text-slate-300 mt-0.5">
              Click the button on the right to calculate expected demand, safe minimum stock, and supplier order quantities.
            </div>
          </div>
          <button
            onClick={handleRerun}
            disabled={running}
            className="rounded-lg bg-indigo-500 hover:bg-indigo-400 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            {running ? 'Calculating...' : 'Calculate Demand Forecast Now'}
          </button>
        </div>
      )}

      {/* Model KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] text-slate-400">EXPECTED DEMAND (UNITS)</div>
          <div className="text-xl font-bold text-white mt-1">{Math.round(totalPredUnits).toLocaleString()}</div>
          <div className="text-xs text-slate-400 mt-0.5">
            {isFiltered ? `Filtered (${filteredSkuTable.length} item${filteredSkuTable.length === 1 ? '' : 's'})` : `Across ${filteredSkuTable.length} products`}
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] text-slate-400">EXPECTED SALES VALUE</div>
          <div className="text-xl font-bold text-cyan-300 mt-1">{money(totalPredRev)}</div>
          <div className="text-xs text-slate-400 mt-0.5">Next {horizonDays} days inflow</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] text-slate-400">FORECAST RELIABILITY (WMAPE)</div>
          <div className="text-xl font-bold text-emerald-300 mt-1">{avgWmape}% error</div>
          <div className="text-xs text-slate-400 mt-0.5">Avg error ±{avgMae} units/day</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-[11px] text-slate-400">ITEMS TO REORDER NOW</div>
          <div className="text-xl font-bold text-amber-300 mt-1">{reorderNeeded.length} Items</div>
          <div className="text-xs text-slate-400 mt-0.5">Est. Supplier Order: {money(estimatedPoCost)}</div>
        </div>
      </div>

      {/* Forecast Chart */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-cyan-400" />
              Unit Demand: Historical Actuals vs ML Forecast (95% Confidence Band)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Click any row in the replenishment table below to drill into a specific product.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-cyan-400 inline-block" /> Actual
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-indigo-400 inline-block" /> ML Forecast
            </span>
          </div>
        </div>
        <div className="h-80">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 11 }} minTickGap={25} />
              <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
              <Tooltip
                contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.5rem', fontSize: '12px' }}
              />
              <Area
                type="monotone"
                dataKey="upper_bound"
                stroke="none"
                fill="#6366f1"
                fillOpacity={0.14}
                name="Upper 95% Bound"
                connectNulls={false}
              />
              <Line
                type="monotone"
                dataKey="actual_units"
                stroke="#22d3ee"
                strokeWidth={2}
                dot={showChartDots ? { r: 4, fill: '#22d3ee' } : false}
                name="Actual Units"
                connectNulls={false}
              />
              <Line
                type="monotone"
                dataKey="predicted_units"
                stroke="#818cf8"
                strokeWidth={2.5}
                strokeDasharray="5 4"
                dot={showChartDots ? { r: 3, fill: '#818cf8' } : false}
                name="Predicted Units"
                connectNulls={false}
              />
              <Line
                type="monotone"
                dataKey="lower_bound"
                stroke="#4f46e5"
                strokeWidth={1}
                strokeOpacity={0.5}
                dot={false}
                name="Lower 95% Bound"
                connectNulls={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* SKU Forecast & Replenishment Planner Table */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <PackageCheck className="h-4 w-4 text-emerald-400" />
              Inventory Replenishment &amp; Supplier Purchase Order Planner
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Reorder Point = (Predicted Daily Demand × Lead Time) + 95% Service-Level Safety Stock
            </p>
          </div>
          <button
            onClick={handleDownloadPO}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3.5 py-2 text-xs font-semibold text-slate-950 transition cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> Export Supplier PO (.CSV)
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 pr-3">SKU</th>
                <th className="py-2.5 px-3">Product</th>
                <th className="py-2.5 px-3">Tier</th>
                <th className="py-2.5 px-3 text-right">Stock</th>
                <th className="py-2.5 px-3 text-right">Days Cover</th>
                <th className="py-2.5 px-3 text-right">Reorder Pt</th>
                <th className="py-2.5 px-3 text-right">Forecast Units</th>
                <th className="py-2.5 px-3 text-right">WMAPE / MAE</th>
                <th className="py-2.5 px-3 text-center">Reliability</th>
                <th className="py-2.5 pl-3 text-right">Action / PO</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filteredSkuTable.map((row) => (
                <tr
                  key={row.sku}
                  onClick={() => handleFilterChange(row.sku, 'ALL')}
                  className={`hover:bg-slate-800/40 cursor-pointer transition ${
                    selectedSku === row.sku ? 'bg-cyan-500/10' : ''
                  }`}
                >
                  <td className="py-2.5 pr-3 font-mono text-cyan-300">{row.sku}</td>
                  <td className="py-2.5 px-3 text-white font-medium">{row.product_name}</td>
                  <td className="py-2.5 px-3">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-200">
                      {row.abc_class}
                      {row.xyz_class}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-300">{row.current_stock}</td>
                  <td className="py-2.5 px-3 text-right">
                    <span
                      className={
                        row.days_of_inventory <= 7
                          ? 'text-rose-400 font-semibold'
                          : row.days_of_inventory >= 45
                            ? 'text-amber-300 font-semibold'
                            : 'text-emerald-300'
                      }
                    >
                      {row.days_of_inventory}d
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-400">{row.reorder_point}</td>
                  <td className="py-2.5 px-3 text-right text-indigo-300 font-medium">
                    {row.forecast_units.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-300 font-mono text-[11px]">
                    {(row.wmape ?? row.mape).toFixed(1)}% / {(row.mae ?? 0).toFixed(1)}u
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        row.reliability === 'High'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : row.reliability === 'Moderate'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {row.reliability || 'Moderate'}
                    </span>
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    {row.recommended_order_qty > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                        <Activity className="h-3 w-3" /> Order {row.recommended_order_qty} ({money(row.recommended_order_qty * row.unit_cost)})
                      </span>
                    ) : row.days_of_inventory >= 45 ? (
                      <span className="text-[11px] text-sky-300">Overstock — Promo</span>
                    ) : (
                      <span className="text-[11px] text-emerald-400">Healthy</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
