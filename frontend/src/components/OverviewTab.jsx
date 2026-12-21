import React from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  DollarSign,
  Download,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { api, formatCurrency } from '../api';
import LoadingSkeleton from './LoadingSkeleton';

const SEVERITY_BADGE = {
  critical: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  high: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  medium: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
};

export default function OverviewTab({
  dashboard,
  loading = false,
  currency = '$',
  onNavigate,
  onNotify,
  onLoadSample,
}) {
  const [pnlView, setPnlView] = React.useState(null); // null | 'all' | 'profit' | 'loss'
  const [showReorderList, setShowReorderList] = React.useState(false);

  if (loading) {
    return <LoadingSkeleton variant="dashboard" />;
  }

  if (!dashboard || dashboard.dataset?.row_count === 0) {
    return (
      <div className="rounded-2xl border border-amber-500/25 bg-slate-900/75 backdrop-blur-md p-8 sm:p-10 text-center space-y-5 max-w-2xl mx-auto mt-6">
        <div className="mx-auto h-12 w-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-300 font-bold text-xl">
          ₹
        </div>
        <div className="text-lg font-bold text-white">Welcome! Your Business Account Is Fresh &amp; Clean</div>
        <p className="text-xs text-slate-300 max-w-md mx-auto leading-relaxed">
          There is no pre-loaded data in your account. Start by adding your shop or distributor sales manually, or
          upload an Excel/CSV file to predict demand, spot alerts, and build your Owner Report.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            onClick={() => onNavigate('upload')}
            className="rounded-lg bg-gradient-to-r from-amber-300 via-amber-400 to-yellow-500 hover:from-amber-200 hover:to-yellow-400 px-5 py-2.5 text-xs font-bold text-slate-950 cursor-pointer"
          >
            + Add Sales / Upload Excel or CSV
          </button>
          <button
            onClick={() => api.downloadTemplateCsv().catch((err) => onNotify(err.message, 'error'))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/70 hover:bg-slate-800 px-4 py-2.5 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> Download Sample CSV Format
          </button>
        </div>
      </div>
    );
  }

  const money = (v) => formatCurrency(v, currency, 0);
  const { dataset, kpis, forecast, categories, anomalies, timeline, abc_mix, products, pipeline_runs, profit_loss } =
    dashboard;
  const pnl = profit_loss || {
    total_revenue: kpis.total_revenue,
    total_cogs: Math.max(0, kpis.total_revenue - kpis.total_profit),
    net_profit_loss: kpis.total_profit,
    profit_items_count: 0,
    loss_items_count: 0,
    profitable_items: [],
    loss_items: [],
    all_items: [],
  };
  const netIsProfit = pnl.net_profit_loss >= 0;
  const activePnlList =
    pnlView === 'profit'
      ? pnl.profitable_items
      : pnlView === 'loss'
        ? pnl.loss_items
        : pnlView === 'all'
          ? pnl.all_items
          : [];
  const togglePnlView = (next) => setPnlView((prev) => (prev === next ? null : next));
  const reorderItems = (products || []).filter((p) => p.recommended_order_qty > 0);
  const openAnomalies = (anomalies || []).filter((a) => a.status !== 'resolved');
  const criticalCount = openAnomalies.filter((a) => a.severity === 'critical').length;
  const upMomentum = kpis.revenue_momentum_pct >= 0;

  const handleDownloadPO = async () => {
    try {
      await api.downloadPurchaseOrderCsv(dataset.id);
      onNotify('Downloaded supplier Purchase Order CSV.', 'success');
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Profit & Loss Statement (Top of Business Overview — Click any card to view items) */}
      <div className="rounded-xl border border-amber-500/25 bg-slate-900/75 backdrop-blur-md p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">Profit &amp; Loss Statement (Click any card to view items)</h3>
            <p className="text-xs text-slate-400">
              See your overall profit or loss, and click to inspect which products earned profit vs. caused loss
            </p>
          </div>
          {pnlView && (
            <button
              onClick={() => setPnlView(null)}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Hide Item List ✕
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => togglePnlView('all')}
            className={`text-left rounded-xl border p-4 transition cursor-pointer ${
              pnlView === 'all'
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-slate-800 bg-slate-950/70 hover:border-slate-600'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>{netIsProfit ? 'NET PROFIT' : 'NET LOSS'}</span>
              <span className="text-amber-300">{pnlView === 'all' ? 'Showing All Items ▲' : 'Click to view all →'}</span>
            </div>
            <div className={`text-2xl font-bold mt-1.5 ${netIsProfit ? 'text-emerald-300' : 'text-rose-400'}`}>
              {netIsProfit ? '+' : ''}
              {money(pnl.net_profit_loss)}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              Sales {money(pnl.total_revenue)} − Cost {money(pnl.total_cogs)}
            </div>
          </button>

          <button
            type="button"
            onClick={() => togglePnlView('profit')}
            className={`text-left rounded-xl border p-4 transition cursor-pointer ${
              pnlView === 'profit'
                ? 'border-emerald-400 bg-emerald-500/15'
                : 'border-emerald-500/25 bg-emerald-950/20 hover:border-emerald-400/60'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-emerald-300">
              <span>ITEMS THAT MADE PROFIT</span>
              <span>{pnlView === 'profit' ? 'Showing ▲' : 'Click to list →'}</span>
            </div>
            <div className="text-2xl font-bold text-white mt-1.5">{pnl.profit_items_count} Products</div>
            <div className="text-[11px] text-emerald-300/80 mt-1">
              Total Profit:{' '}
              {money(pnl.profitable_items.reduce((acc, i) => acc + Number(i.profit_loss || 0), 0))}
            </div>
          </button>

          <button
            type="button"
            onClick={() => togglePnlView('loss')}
            className={`text-left rounded-xl border p-4 transition cursor-pointer ${
              pnlView === 'loss'
                ? 'border-rose-400 bg-rose-500/15'
                : 'border-rose-500/25 bg-rose-950/20 hover:border-rose-400/60'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-rose-300">
              <span>ITEMS THAT MADE LOSS</span>
              <span>{pnlView === 'loss' ? 'Showing ▲' : 'Click to list →'}</span>
            </div>
            <div className="text-2xl font-bold text-white mt-1.5">{pnl.loss_items_count} Products</div>
            <div className="text-[11px] text-rose-300/80 mt-1">
              Total Loss:{' '}
              {money(pnl.loss_items.reduce((acc, i) => acc + Number(i.profit_loss || 0), 0))}
            </div>
          </button>
        </div>

        {pnlView && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-white">
                {pnlView === 'profit'
                  ? `Profit-Making Products (${pnl.profitable_items.length})`
                  : pnlView === 'loss'
                    ? `Loss-Making Products (${pnl.loss_items.length})`
                    : `All Products Profit & Loss (${pnl.all_items.length})`}
              </div>
              <div className="flex gap-1.5 text-[11px]">
                {['all', 'profit', 'loss'].map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setPnlView(tab)}
                    className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                      pnlView === tab ? 'bg-amber-400 text-slate-950' : 'bg-slate-900 text-slate-300 hover:text-white'
                    }`}
                  >
                    {tab === 'all' ? 'All Items' : tab === 'profit' ? 'Profit Only' : 'Loss Only'}
                  </button>
                ))}
              </div>
            </div>

            {activePnlList.length === 0 ? (
              <div className="py-6 text-center text-xs text-emerald-300">
                {pnlView === 'loss'
                  ? 'Great news! None of your products are currently in loss.'
                  : 'No products found in this view.'}
              </div>
            ) : (
              <div className="overflow-x-auto max-h-72">
                <table className="w-full text-left text-xs">
                  <thead className="text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-2 pr-3">Product</th>
                      <th className="py-2 px-3">Category</th>
                      <th className="py-2 px-3 text-right">Qty Sold</th>
                      <th className="py-2 px-3 text-right">Total Sales</th>
                      <th className="py-2 px-3 text-right">Total Cost</th>
                      <th className="py-2 px-3 text-right">Profit / Loss</th>
                      <th className="py-2 pl-3 text-right">Margin %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {activePnlList.map((item) => {
                      const isProfit = item.profit_loss > 0;
                      const isLoss = item.profit_loss < 0;
                      return (
                        <tr key={item.sku} className="hover:bg-slate-900/50">
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-white">{item.product_name}</div>
                            <div className="text-[10px] font-mono text-slate-500">{item.sku}</div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-300">{item.category}</td>
                          <td className="py-2.5 px-3 text-right text-slate-300">{item.units_sold}</td>
                          <td className="py-2.5 px-3 text-right text-slate-200">{money(item.revenue)}</td>
                          <td className="py-2.5 px-3 text-right text-slate-400">{money(item.cogs)}</td>
                          <td
                            className={`py-2.5 px-3 text-right font-bold ${
                              isProfit ? 'text-emerald-300' : isLoss ? 'text-rose-400' : 'text-slate-300'
                            }`}
                          >
                            {isProfit ? '+' : ''}
                            {money(item.profit_loss)}
                          </td>
                          <td className="py-2.5 pl-3 text-right text-slate-300">{item.margin_pct}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Practical Daily Action Strip */}
      {(reorderItems.length > 0 || criticalCount > 0) && (
        <div className="rounded-xl border border-amber-500/30 bg-gradient-to-r from-amber-500/10 via-slate-900 to-cyan-500/10 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0" />
            <div className="text-xs">
              <span className="font-semibold text-white">Daily Action Summary: </span>
              <span className="text-slate-300">
                {reorderItems.length} SKU(s) are below Reorder Point and {criticalCount} critical alert(s) are open.
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {reorderItems.length > 0 && (
              <button
                onClick={handleDownloadPO}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> Export Supplier PO (.CSV)
              </button>
            )}
            <button
              onClick={() => onNavigate('anomalies')}
              className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
            >
              Review Alerts
            </button>
          </div>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>TOTAL SALES</span>
            <DollarSign className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-white">{money(kpis.total_revenue)}</span>
            <span
              className={`inline-flex items-center gap-0.5 text-xs font-semibold px-2 py-0.5 rounded-full ${
                upMomentum ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
              }`}
            >
              {upMomentum ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
              {kpis.revenue_momentum_pct >= 0 ? '+' : ''}
              {kpis.revenue_momentum_pct}%
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            Profit {money(kpis.total_profit)} ({kpis.overall_margin_pct}% margin)
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>EXPECTED NEXT {forecast.horizon_days} DAYS</span>
            <TrendingUp className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-white">{money(forecast.predicted_revenue)}</span>
            <span className="text-xs font-medium text-indigo-300 bg-indigo-500/15 px-2 py-0.5 rounded-full">
              {(100 - Math.min(99, forecast.avg_mape)).toFixed(0)}% Accurate
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            About {Number(forecast.predicted_units || 0).toLocaleString()} units across {forecast.sku_count} items
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>UNUSUAL ALERTS</span>
            <AlertTriangle className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-white">{openAnomalies.length} Open</span>
            <span className="text-xs font-semibold text-rose-300 bg-rose-500/15 px-2 py-0.5 rounded-full">
              {criticalCount} Urgent
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            Sales spikes, profit drops &amp; low stock
          </p>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => setShowReorderList((prev) => !prev)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setShowReorderList((prev) => !prev);
            }
          }}
          className={`rounded-xl border p-5 cursor-pointer transition select-none ${
            showReorderList
              ? 'border-emerald-400/70 bg-emerald-950/25 shadow-lg shadow-emerald-500/10'
              : 'border-slate-800 bg-slate-900/70 hover:border-emerald-500/45 hover:bg-slate-900/90'
          }`}
          title="Click to see which items need to be reordered"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>ITEMS TO REORDER</span>
            <Boxes className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-white">{reorderItems.length} Items</span>
            <span className="text-xs font-medium text-emerald-300 bg-emerald-500/15 px-2 py-0.5 rounded-full">
              {dataset.sku_count} Products
            </span>
          </div>
          <p className="mt-1.5 text-xs text-emerald-300/90 font-medium">
            {showReorderList
              ? 'Click to hide reorder list ▲'
              : reorderItems.length > 0
                ? `Click to view ${reorderItems.length} item${reorderItems.length === 1 ? '' : 's'} to order ▼`
                : 'Stock healthy • Click to view details ▼'}
          </p>
        </div>
      </div>

      {/* Expandable Items to Reorder Panel */}
      {showReorderList && (
        <div className="rounded-2xl border border-emerald-500/35 bg-slate-900/90 p-5 space-y-4 shadow-xl shadow-slate-950/50">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Boxes className="h-4 w-4 text-emerald-400" />
                Items That Need Reordering ({reorderItems.length})
              </h3>
              <p className="text-xs text-slate-400">
                Stock on hand has dropped at or below your minimum safe level — order these from your supplier soon.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {reorderItems.length > 0 && (
                <button
                  onClick={handleDownloadPO}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-slate-950 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> Export Supplier Order (.CSV)
                </button>
              )}
              <button
                onClick={() => onNavigate('forecasts')}
                className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-3 py-1.5 text-xs font-medium text-indigo-200 cursor-pointer"
              >
                Open Demand &amp; Reorder Plan →
              </button>
              <button
                onClick={() => setShowReorderList(false)}
                className="rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          {reorderItems.length === 0 ? (
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/20 p-4 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              All {dataset.sku_count} products currently have enough stock above their minimum reorder level.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-80 rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950/90 text-[11px] uppercase text-slate-400 sticky top-0">
                  <tr>
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3 text-right">Stock Left</th>
                    <th className="py-2.5 px-3 text-right">Days Left</th>
                    <th className="py-2.5 px-3 text-right">Minimum Level</th>
                    <th className="py-2.5 px-3 text-right">Order Qty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {reorderItems.map((item) => (
                    <tr key={item.sku} className="hover:bg-slate-800/40">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-white">{item.product_name}</div>
                        <div className="text-[11px] font-mono text-cyan-300">{item.sku}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-300">{item.category}</td>
                      <td className="py-2.5 px-3 text-right text-slate-200 font-medium">
                        {Math.round(item.current_stock).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            item.days_of_inventory <= 7
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {Number(item.days_of_inventory || 0).toFixed(1)}d
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-400">
                        {Math.round(item.reorder_point).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-emerald-300">
                        +{Math.round(item.recommended_order_qty).toLocaleString()} units
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Main Charts Row */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Revenue Trajectory &amp; ML Forecast Horizon</h3>
              <p className="text-xs text-slate-400">Last 60 days actual revenue seamlessly joined with ML demand forecast</p>
            </div>
            <button
              onClick={() => onNavigate('forecasts')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer"
            >
              Open Forecast &amp; Reorder Planner →
            </button>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={timeline}>
                <defs>
                  <linearGradient id="actualGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 11 }} minTickGap={25} />
                <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} tickFormatter={(v) => `${currency}${v}`} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.5rem', fontSize: '12px' }}
                  formatter={(value, name) => [money(value), name === 'actual_revenue' ? 'Actual Revenue' : 'ML Forecast']}
                />
                <Area
                  type="monotone"
                  dataKey="actual_revenue"
                  stroke="#06b6d4"
                  strokeWidth={2}
                  fill="url(#actualGrad)"
                  connectNulls={false}
                />
                <Line
                  type="monotone"
                  dataKey="forecast_revenue"
                  stroke="#818cf8"
                  strokeWidth={2.5}
                  strokeDasharray="5 4"
                  dot={false}
                  connectNulls={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white">Category Revenue Mix</h3>
            <p className="text-xs text-slate-400 mb-4">Top-performing product groups</p>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categories} layout="vertical" margin={{ left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" horizontal={false} />
                  <XAxis type="number" tick={{ fill: '#94a3b8', fontSize: 11 }} tickFormatter={(v) => `${currency}${Math.round(v / 1000)}k`} />
                  <YAxis type="category" dataKey="category" width={105} tick={{ fill: '#cbd5e1', fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.5rem', fontSize: '12px' }}
                    formatter={(v) => [money(v), 'Revenue']}
                  />
                  <Bar dataKey="revenue" fill="#22d3ee" radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-slate-800">
            <div className="text-xs font-semibold text-slate-300 mb-1">ABC Inventory Capital Tiers</div>
            <p className="text-[11px] text-slate-500 mb-2">Class A = top 80% revenue drivers</p>
            <div className="grid grid-cols-3 gap-2">
              {(abc_mix || []).map((item) => (
                <div key={item.abc_class} className="rounded-lg bg-slate-950/70 border border-slate-800 p-2.5 text-center">
                  <div className="text-xs font-bold text-cyan-300">Class {item.abc_class}</div>
                  <div className="text-sm font-semibold text-white mt-0.5">{item.sku_count} SKUs</div>
                  <div className="text-[11px] text-slate-400">{money(item.inventory_value)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Top Anomalies + Quick Actions */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-semibold text-white">Priority Anomaly Alerts</h3>
              <p className="text-xs text-slate-400">Highest financial impact issues detected across sales &amp; inventory</p>
            </div>
            <button onClick={() => onNavigate('anomalies')} className="text-xs text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer">
              Manage All Alerts →
            </button>
          </div>
          <div className="space-y-2.5">
            {openAnomalies.slice(0, 4).map((a, idx) => (
              <div key={idx} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded border ${SEVERITY_BADGE[a.severity] || SEVERITY_BADGE.medium}`}>
                      {a.severity}
                    </span>
                    <span className="text-xs font-mono text-cyan-300">{a.sku}</span>
                    <span className="text-xs font-semibold text-white">{a.product_name}</span>
                    <span className="text-[11px] text-slate-500">{a.event_date}</span>
                  </div>
                  <p className="text-xs text-slate-300">{a.summary}</p>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs text-slate-400">Est. Impact</div>
                  <div className="text-sm font-bold text-amber-300">{money(a.impact_usd)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white mb-1">Data Engineering Audit Log</h3>
            <p className="text-xs text-slate-400 mb-3">Automated ETL, ML &amp; Anomaly runs</p>
            <div className="space-y-2">
              {(pipeline_runs || []).slice(0, 4).map((run) => (
                <div key={run.id} className="flex items-center justify-between rounded-lg bg-slate-950/60 border border-slate-800 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                    <div>
                      <div className="text-xs font-medium text-slate-200">{run.stage}</div>
                      <div className="text-[11px] text-slate-500">
                        {run.rows_processed} in → {run.rows_cleaned} out
                      </div>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded">
                    {run.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <button
            onClick={() => onNavigate('reports')}
            className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-indigo-500 hover:from-cyan-400 hover:to-indigo-400 px-4 py-2.5 text-xs font-semibold text-slate-950 transition cursor-pointer"
          >
            <Sparkles className="h-4 w-4" />
            Generate Executive Report &amp; Ask AI
          </button>
        </div>
      </div>
    </div>
  );
}
