import React, { useEffect, useState } from 'react';
import {
  Check,
  Database,
  Download,
  Edit3,
  FileSpreadsheet,
  Play,
  PlusCircle,
  Search,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { api, formatCurrency } from '../api';

const TARGET_FIELDS = [
  { key: 'date', label: 'Sale Date *' },
  { key: 'sku', label: 'Item Code / SKU' },
  { key: 'product_name', label: 'Product Name' },
  { key: 'category', label: 'Category' },
  { key: 'units_sold', label: 'Qty Sold *' },
  { key: 'unit_price', label: 'Selling Price' },
  { key: 'revenue', label: 'Total Sale Amount' },
  { key: 'unit_cost', label: 'Cost Price' },
  { key: 'stock_on_hand', label: 'Stock Left' },
  { key: 'region', label: 'Shop / Branch' },
  { key: 'channel', label: 'Channel (Shop / Online)' },
];

export default function UploadTab({
  datasets,
  activeDatasetId,
  currency = '₹',
  defaultHorizon = 30,
  defaultLeadTime = 7,
  onDatasetActivated,
  onRefreshDashboard,
  onNotify,
}) {
  const [mode, setMode] = useState('crud'); // 'crud' | 'upload'
  const todayStr = new Date().toISOString().slice(0, 10);

  // Manual CRUD state
  const [saleDate, setSaleDate] = useState(todayStr);
  const [productName, setProductName] = useState('');
  const [skuInput, setSkuInput] = useState('');
  const [category, setCategory] = useState('General');
  const [unitsSold, setUnitsSold] = useState('10');
  const [unitPrice, setUnitPrice] = useState('100');
  const [unitCost, setUnitCost] = useState('65');
  const [stockOnHand, setStockOnHand] = useState('50');

  const [salesRows, setSalesRows] = useState([]);
  const [totalSalesRows, setTotalSalesRows] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingRows, setLoadingRows] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState({});
  const [analyzing, setAnalyzing] = useState(false);

  // File upload state
  const [file, setFile] = useState(null);
  const [inspection, setInspection] = useState(null);
  const [mapping, setMapping] = useState({});
  const [datasetName, setDatasetName] = useState('');
  const [horizonDays, setHorizonDays] = useState(defaultHorizon);
  const [leadTimeDays, setLeadTimeDays] = useState(defaultLeadTime);
  const [busy, setBusy] = useState(false);

  const money = (v, dec = 2) => formatCurrency(v, currency, dec);

  const loadSalesLedger = async (dsId = activeDatasetId, q = searchQuery) => {
    if (!dsId) {
      setSalesRows([]);
      setTotalSalesRows(0);
      return;
    }
    setLoadingRows(true);
    try {
      const res = await api.listSales(dsId, q);
      setSalesRows(res.rows || []);
      setTotalSalesRows(res.total_count || 0);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setLoadingRows(false);
    }
  };

  useEffect(() => {
    loadSalesLedger(activeDatasetId, '');
  }, [activeDatasetId]);

  const handleAddSale = async (e) => {
    e.preventDefault();
    if (!productName.trim()) return;
    setBusy(true);
    try {
      const res = await api.addSaleEntry({
        dataset_id: activeDatasetId || null,
        sale_date: saleDate,
        sku: skuInput.trim() || null,
        product_name: productName.trim(),
        category: category.trim() || 'General',
        units_sold: Number(unitsSold),
        unit_price: Number(unitPrice),
        unit_cost: unitCost !== '' ? Number(unitCost) : null,
        stock_on_hand: Number(stockOnHand || 0),
      });
      onNotify(`Saved sale for "${res.row.product_name}".`, 'success');
      setProductName('');
      setSkuInput('');
      if (!activeDatasetId) {
        await onRefreshDashboard(res.dataset_id);
      } else {
        await loadSalesLedger(res.dataset_id, searchQuery);
        await onRefreshDashboard(res.dataset_id);
      }
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (row) => {
    setEditingId(row.id);
    setEditDraft({
      sale_date: row.sale_date,
      product_name: row.product_name,
      category: row.category,
      units_sold: row.units_sold,
      unit_price: row.unit_price,
      unit_cost: row.unit_cost,
      stock_on_hand: row.stock_on_hand,
    });
  };

  const saveEdit = async (saleId) => {
    try {
      await api.updateSaleEntry(activeDatasetId, saleId, {
        ...editDraft,
        units_sold: Number(editDraft.units_sold),
        unit_price: Number(editDraft.unit_price),
        unit_cost: Number(editDraft.unit_cost),
        stock_on_hand: Number(editDraft.stock_on_hand),
      });
      setEditingId(null);
      onNotify('Sales record updated.', 'success');
      await loadSalesLedger(activeDatasetId, searchQuery);
      await onRefreshDashboard(activeDatasetId);
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const deleteRow = async (saleId) => {
    try {
      await api.deleteSaleEntry(activeDatasetId, saleId);
      onNotify('Sales record deleted.', 'success');
      await loadSalesLedger(activeDatasetId, searchQuery);
      await onRefreshDashboard(activeDatasetId);
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  const handleRunAnalysis = async () => {
    if (!activeDatasetId) return;
    setAnalyzing(true);
    try {
      const res = await api.analyzeDataset(activeDatasetId);
      onNotify(
        `Predictions & alerts updated: ${res.forecast_summary.skus_forecasted} item(s) forecasted, ${res.anomaly_summary.total} alert(s) found.`,
        'success'
      );
      await onRefreshDashboard(activeDatasetId);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFileSelect = async (selectedFile) => {
    if (!selectedFile) return;
    setFile(selectedFile);
    setDatasetName(selectedFile.name.replace(/\.(csv|xlsx|xls)$/i, ''));
    setBusy(true);
    try {
      const res = await api.inspectUpload(selectedFile);
      setInspection(res);
      setMapping(res.suggested_mapping || {});
      onNotify(`Checked ${res.row_count} rows and matched your columns automatically.`, 'success');
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleIngest = async (e) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    try {
      const res = await api.uploadDataset({
        file,
        datasetName,
        columnMapping: mapping,
        horizonDays,
        leadTimeDays,
      });
      onNotify(
        `Uploaded ${res.etl.rows_cleaned} sales rows, predicted ${res.forecast_summary.skus_forecasted} items, and found ${res.anomaly_summary.total} alerts.`,
        'success'
      );
      setFile(null);
      setInspection(null);
      await onDatasetActivated(res.etl.dataset_id);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDataset = async (dsId) => {
    try {
      await api.deleteDataset(dsId);
      const remaining = datasets.find((d) => d.id !== dsId);
      onNotify('Dataset deleted from your account.', 'success');
      await onDatasetActivated(remaining ? remaining.id : '');
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900/80 p-1">
          <button
            type="button"
            onClick={() => setMode('crud')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition cursor-pointer ${
              mode === 'crud' ? 'bg-amber-400 text-slate-950 shadow' : 'text-slate-300 hover:text-white'
            }`}
          >
            <PlusCircle className="h-4 w-4" />
            Add / Edit / Delete Sales (CRUD)
          </button>
          <button
            type="button"
            onClick={() => setMode('upload')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition cursor-pointer ${
              mode === 'upload' ? 'bg-amber-400 text-slate-950 shadow' : 'text-slate-300 hover:text-white'
            }`}
          >
            <UploadCloud className="h-4 w-4" />
            Upload Excel / CSV Sheet
          </button>
        </div>

        {activeDatasetId && totalSalesRows > 0 && (
          <button
            type="button"
            onClick={handleRunAnalysis}
            disabled={analyzing}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 px-4 py-2 text-xs font-bold text-slate-950 shadow transition cursor-pointer"
          >
            <Sparkles className="h-4 w-4" />
            {analyzing ? 'Predicting Demand & Scanning Alerts...' : 'Run Demand Prediction & Alert Scan'}
          </button>
        )}
      </div>

      {mode === 'crud' ? (
        <div className="space-y-6">
          {/* Create Sale Form */}
          <form
            onSubmit={handleAddSale}
            className="rounded-xl border border-slate-800 bg-slate-900/75 backdrop-blur-md p-5 space-y-4"
          >
            <div>
              <h2 className="text-sm font-semibold text-white">Record a New Sale (Create)</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Enter your daily shop or wholesale sales directly here. After adding your sales, click &ldquo;Run Demand Prediction &amp; Alert Scan&rdquo;.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Sale Date *</label>
                <input
                  required
                  type="date"
                  value={saleDate}
                  onChange={(e) => setSaleDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Product Name *</label>
                <input
                  required
                  type="text"
                  placeholder="e.g. Basmati Rice 5kg"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Item Code (optional)</label>
                <input
                  type="text"
                  placeholder="e.g. RICE-5KG"
                  value={skuInput}
                  onChange={(e) => setSkuInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Category</label>
                <input
                  type="text"
                  placeholder="e.g. Groceries"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Quantity Sold *</label>
                <input
                  required
                  type="number"
                  min={0}
                  step="any"
                  value={unitsSold}
                  onChange={(e) => setUnitsSold(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Selling Price ({currency}) *</label>
                <input
                  required
                  type="number"
                  min={0}
                  step="any"
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Cost Price ({currency})</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={unitCost}
                  onChange={(e) => setUnitCost(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Stock Left (Units)</label>
                <input
                  type="number"
                  min={0}
                  value={stockOnHand}
                  onChange={(e) => setStockOnHand(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <div className="text-xs text-slate-400">
                Total Sale Preview:{' '}
                <strong className="text-amber-300">
                  {money(Number(unitsSold || 0) * Number(unitPrice || 0), 2)}
                </strong>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 px-5 py-2 text-xs font-bold text-slate-950 cursor-pointer"
              >
                <PlusCircle className="h-4 w-4" />
                {busy ? 'Saving...' : 'Add Sale'}
              </button>
            </div>
          </form>

          {/* Read / Update / Delete Sales Table */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/75 backdrop-blur-md p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Your Sales Ledger ({totalSalesRows} entries)</h3>
                <p className="text-xs text-slate-400">View, edit, or delete individual sales rows anytime</p>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Search item, category, date..."
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      loadSalesLedger(activeDatasetId, e.target.value);
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-950 pl-8 pr-3 py-1.5 text-xs text-white"
                  />
                </div>
              </div>
            </div>

            {loadingRows ? (
              <div className="text-xs text-slate-400 py-6 text-center">Loading your sales records...</div>
            ) : salesRows.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/50 py-10 text-center text-xs text-slate-400">
                No sales entries yet. Add your first sale above or switch to &ldquo;Upload Excel / CSV Sheet&rdquo;.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-96 rounded-lg border border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 text-slate-400 sticky top-0">
                    <tr>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Product</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3 text-right">Qty</th>
                      <th className="py-2.5 px-3 text-right">Price</th>
                      <th className="py-2.5 px-3 text-right">Total Sale</th>
                      <th className="py-2.5 px-3 text-right">Stock Left</th>
                      <th className="py-2.5 px-3 text-right">Edit / Delete</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {salesRows.map((row) => {
                      const isEditing = editingId === row.id;
                      return (
                        <tr key={row.id} className="hover:bg-slate-950/40">
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-300">
                            {isEditing ? (
                              <input
                                type="date"
                                value={editDraft.sale_date}
                                onChange={(e) => setEditDraft((d) => ({ ...d, sale_date: e.target.value }))}
                                className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-[11px] text-white"
                              />
                            ) : (
                              row.sale_date
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-white">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editDraft.product_name}
                                onChange={(e) => setEditDraft((d) => ({ ...d, product_name: e.target.value }))}
                                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white w-36"
                              />
                            ) : (
                              <>
                                <div>{row.product_name}</div>
                                <div className="text-[10px] font-mono text-slate-500">{row.sku}</div>
                              </>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-300">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editDraft.category}
                                onChange={(e) => setEditDraft((d) => ({ ...d, category: e.target.value }))}
                                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white w-24"
                              />
                            ) : (
                              row.category
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-200">
                            {isEditing ? (
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={editDraft.units_sold}
                                onChange={(e) => setEditDraft((d) => ({ ...d, units_sold: e.target.value }))}
                                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white w-16 text-right"
                              />
                            ) : (
                              row.units_sold
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-300">
                            {isEditing ? (
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={editDraft.unit_price}
                                onChange={(e) => setEditDraft((d) => ({ ...d, unit_price: e.target.value }))}
                                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white w-20 text-right"
                              />
                            ) : (
                              money(row.unit_price, 2)
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-amber-300">
                            {money(row.revenue, 2)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-300">
                            {isEditing ? (
                              <input
                                type="number"
                                min={0}
                                value={editDraft.stock_on_hand}
                                onChange={(e) => setEditDraft((d) => ({ ...d, stock_on_hand: e.target.value }))}
                                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white w-16 text-right"
                              />
                            ) : (
                              row.stock_on_hand
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                            {isEditing ? (
                              <>
                                <button
                                  onClick={() => saveEdit(row.id)}
                                  className="text-emerald-400 hover:text-emerald-300 cursor-pointer"
                                  title="Save"
                                >
                                  <Check className="h-4 w-4 inline" />
                                </button>
                                <button
                                  onClick={() => setEditingId(null)}
                                  className="text-slate-400 hover:text-white cursor-pointer"
                                  title="Cancel"
                                >
                                  <X className="h-4 w-4 inline" />
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  onClick={() => startEdit(row)}
                                  className="text-cyan-400 hover:text-cyan-300 cursor-pointer"
                                  title="Edit row"
                                >
                                  <Edit3 className="h-3.5 w-3.5 inline" />
                                </button>
                                <button
                                  onClick={() => deleteRow(row.id)}
                                  className="text-slate-500 hover:text-rose-400 cursor-pointer"
                                  title="Delete row"
                                >
                                  <Trash2 className="h-3.5 w-3.5 inline" />
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* File Upload Mode */
        <form onSubmit={handleIngest} className="rounded-xl border border-slate-800 bg-slate-900/75 backdrop-blur-md p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">Upload Your Sales Excel or CSV Sheet</h2>
              <p className="text-xs text-slate-400 mt-1">
                We clean messy dates, currency symbols, totals, and duplicates automatically, then predict demand &amp; spot alerts.
              </p>
            </div>
            <button
              type="button"
              onClick={() => api.downloadTemplateCsv().catch((err) => onNotify(err.message, 'error'))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 px-3 py-1.5 text-xs text-amber-300 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" /> Download Sample CSV Format
            </button>
          </div>

          <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-700 hover:border-amber-400/70 bg-slate-950/60 p-8 cursor-pointer transition">
            <FileSpreadsheet className="h-9 w-9 text-amber-400 mb-2" />
            <span className="text-sm font-medium text-slate-200">
              {file ? file.name : 'Click here to select your .CSV or .XLSX sales file'}
            </span>
            <span className="text-xs text-slate-500 mt-1">Works with POS billing exports, Tally sheets, or custom Excel files</span>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => handleFileSelect(e.target.files?.[0])}
            />
          </label>

          {inspection && (
            <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-950/75 p-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Sheet Name</label>
                  <input
                    type="text"
                    value={datasetName}
                    onChange={(e) => setDatasetName(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Predict Next (Days)</label>
                  <select
                    value={horizonDays}
                    onChange={(e) => setHorizonDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                  >
                    <option value={14}>14 Days</option>
                    <option value={30}>30 Days</option>
                    <option value={60}>60 Days</option>
                    <option value={90}>90 Days</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Supplier Delivery Time (Days)</label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={leadTimeDays}
                    onChange={(e) => setLeadTimeDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                  />
                </div>
              </div>

              {inspection.data_quality && (
                <div className="rounded-lg border border-slate-800 bg-slate-900/75 p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">File Health Check</span>
                    <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">
                      {inspection.data_quality.quality_grade} ({inspection.data_quality.completeness_score}%)
                    </span>
                  </div>
                  {inspection.data_quality.warnings?.length > 0 && (
                    <ul className="list-disc list-inside text-[11px] text-amber-300 space-y-0.5">
                      {inspection.data_quality.warnings.map((w, wIdx) => (
                        <li key={wIdx}>{w}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div>
                <h4 className="text-xs font-semibold text-amber-300 mb-2">
                  Match Your Columns ({inspection.row_count} rows found)
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {TARGET_FIELDS.map((field) => (
                    <div key={field.key}>
                      <label className="block text-[11px] text-slate-400 mb-1">{field.label}</label>
                      <select
                        value={mapping[field.key] || ''}
                        onChange={(e) => setMapping((prev) => ({ ...prev, [field.key]: e.target.value || null }))}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                      >
                        <option value="">(Not Included)</option>
                        {inspection.columns.map((col) => (
                          <option key={col} value={col}>
                            {col}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 px-5 py-2.5 text-xs font-bold text-slate-950 transition cursor-pointer"
              >
                <Play className="h-4 w-4" />
                {busy ? 'Processing & Predicting...' : 'Save Sales & Predict Demand'}
              </button>
            </div>
          )}
        </form>
      )}

      {/* Saved Business Datasets List */}
      {datasets.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/75 backdrop-blur-md p-5">
          <div className="flex items-center gap-2 mb-3">
            <Database className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-white">Your Saved Sales Ledgers &amp; Files</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2 pr-4">Name</th>
                  <th className="py-2 px-4">Sales Rows</th>
                  <th className="py-2 px-4">Products</th>
                  <th className="py-2 px-4">Date Range</th>
                  <th className="py-2 pl-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {datasets.map((ds) => {
                  const isActive = ds.id === activeDatasetId;
                  return (
                    <tr key={ds.id} className={isActive ? 'bg-amber-500/5' : ''}>
                      <td className="py-2.5 pr-4 font-medium text-white">
                        {ds.name}
                        {isActive && (
                          <span className="ml-2 text-[10px] bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-full">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-300">{ds.row_count}</td>
                      <td className="py-2.5 px-4 text-slate-300">{ds.sku_count}</td>
                      <td className="py-2.5 px-4 text-slate-400 font-mono text-[11px]">
                        {ds.date_start ? `${ds.date_start} → ${ds.date_end}` : 'No entries yet'}
                      </td>
                      <td className="py-2.5 pl-4 text-right space-x-3">
                        {!isActive && (
                          <button
                            onClick={() => onDatasetActivated(ds.id)}
                            className="text-xs text-amber-300 hover:text-amber-200 font-medium cursor-pointer"
                          >
                            Open
                          </button>
                        )}
                        <button
                          onClick={() => handleDeleteDataset(ds.id)}
                          className="inline-flex items-center text-slate-500 hover:text-rose-400 cursor-pointer"
                          title="Delete ledger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
