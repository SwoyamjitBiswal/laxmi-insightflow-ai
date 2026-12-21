import React, { useEffect, useState } from 'react';
import { BarChart3, Check, Copy, Database, Download, Play } from 'lucide-react';
import { api } from '../api';

export default function SqlPowerBiTab({ datasetId, onNotify }) {
  const [presets, setPresets] = useState([]);
  const [sql, setSql] = useState('');
  const [result, setResult] = useState(null);
  const [runningSql, setRunningSql] = useState(false);

  const [pbiAssets, setPbiAssets] = useState(null);
  const [pbiView, setPbiView] = useState('dax');
  const [copiedKey, setCopiedKey] = useState('');

  useEffect(() => {
    const load = async () => {
      try {
        const [pRes, pbiRes] = await Promise.all([
          api.getSqlPresets(datasetId),
          api.getPowerBiAssets(datasetId),
        ]);
        const list = pRes.presets || [];
        setPresets(list);
        if (list.length > 0) {
          setSql(list[0].sql);
          const qRes = await api.runSql(list[0].sql, datasetId);
          setResult(qRes);
        }
        setPbiAssets(pbiRes);
      } catch (err) {
        onNotify(err.message, 'error');
      }
    };
    load();
  }, [datasetId]);

  const executeQuery = async (queryText = sql) => {
    setRunningSql(true);
    try {
      const res = await api.runSql(queryText, datasetId);
      setResult(res);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setRunningSql(false);
    }
  };

  const copyText = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      onNotify('Copy failed; select text manually.', 'error');
    }
  };

  const sanitizeCsvCell = (val) => {
    const raw = String(val ?? '');
    const trimmed = raw.trimStart();
    if (/^[=+\-@\t\r]/.test(trimmed) && !/^[-+]?\d+(\.\d+)?$/.test(trimmed)) {
      return `"'${raw.replace(/"/g, '""')}"`;
    }
    return `"${raw.replace(/"/g, '""')}"`;
  };

  const exportResultCsv = () => {
    if (!result?.rows?.length) return;
    const cols = result.columns;
    const lines = [
      cols.join(','),
      ...result.rows.map((r) => cols.map((c) => sanitizeCsvCell(r[c])).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `insightflow_sql_export_${datasetId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* SQL Warehouse Explorer */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Database className="h-4 w-4 text-cyan-400" />
              SQL Analytical Warehouse Explorer
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Query star-schema tables directly:{' '}
              <code className="text-cyan-300">fact_sales</code>, <code className="text-cyan-300">dim_products</code>,{' '}
              <code className="text-cyan-300">fact_forecasts</code>, <code className="text-cyan-300">fact_anomalies</code>
            </p>
          </div>
          <div className="flex items-center gap-2">
            {result?.rows?.length > 0 && (
              <button
                onClick={exportResultCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> Export CSV
              </button>
            )}
            <button
              onClick={() => executeQuery(sql)}
              disabled={runningSql}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 px-4 py-1.5 text-xs font-semibold text-slate-950 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" /> {runningSql ? 'Running...' : 'Run SQL'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <button
              key={p.id}
              onClick={() => {
                setSql(p.sql);
                executeQuery(p.sql);
              }}
              className="rounded-full border border-slate-700 bg-slate-950 hover:border-cyan-500/60 hover:text-cyan-300 px-3 py-1 text-[11px] text-slate-300 transition cursor-pointer"
            >
              {p.title}
            </button>
          ))}
        </div>

        <textarea
          rows={6}
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-cyan-200 focus:outline-none focus:border-cyan-500"
        />

        {result && (
          <div className="space-y-2">
            <div className="text-[11px] text-slate-400">
              Returned <strong className="text-white">{result.row_count}</strong> rows
              {result.truncated ? ' (capped at 250)' : ''}
            </div>
            <div className="overflow-x-auto max-h-72 rounded-lg border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-300 sticky top-0">
                  <tr>
                    {result.columns.map((col) => (
                      <th key={col} className="px-3 py-2 font-mono text-[11px] border-b border-slate-800">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 bg-slate-950/40">
                  {result.rows.map((r, idx) => (
                    <tr key={idx} className="hover:bg-slate-900/50">
                      {result.columns.map((col) => (
                        <td key={col} className="px-3 py-2 text-slate-300 whitespace-nowrap">
                          {String(r[col] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Power BI Integration Hub */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-amber-400" />
              Power BI Integration &amp; Star-Schema Export
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Connect Power BI Desktop live via Web API feeds or download the complete Star-Schema ZIP bundle (CSVs + DAX + Power Query M).
            </p>
          </div>
          <button
            onClick={() => api.downloadPowerBiZip(datasetId).catch((err) => onNotify(err.message, 'error'))}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 hover:bg-amber-400 px-4 py-2 text-xs font-semibold text-slate-950 transition cursor-pointer"
          >
            <Download className="h-4 w-4" /> Download Power BI Bundle (.ZIP)
          </button>
        </div>

        {pbiAssets && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 space-y-2">
              <div className="text-xs font-semibold text-slate-300 mb-1">Live Power BI Web Feed Endpoints</div>
              {Object.entries(pbiAssets.feed_urls).map(([tbl, url]) => (
                <div key={tbl} className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-mono text-amber-300">{tbl}</div>
                    <div className="text-[11px] text-slate-500 truncate">{url}</div>
                  </div>
                  <button
                    onClick={() => copyText(url, tbl)}
                    className="shrink-0 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 p-1.5 text-slate-300 cursor-pointer"
                    title="Copy Feed URL"
                  >
                    {copiedKey === tbl ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              ))}
            </div>

            <div className="lg:col-span-7 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setPbiView('dax')}
                    className={`rounded-lg px-3 py-1 text-xs font-medium cursor-pointer ${
                      pbiView === 'dax' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'text-slate-400 bg-slate-950'
                    }`}
                  >
                    DAX Measures Pack
                  </button>
                  <button
                    onClick={() => setPbiView('m')}
                    className={`rounded-lg px-3 py-1 text-xs font-medium cursor-pointer ${
                      pbiView === 'm' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'text-slate-400 bg-slate-950'
                    }`}
                  >
                    Power Query (M) Connector
                  </button>
                </div>
                <button
                  onClick={() =>
                    copyText(pbiView === 'dax' ? pbiAssets.dax_measures : pbiAssets.power_query_m, pbiView)
                  }
                  className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white cursor-pointer"
                >
                  {copiedKey === pbiView ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  Copy Code
                </button>
              </div>
              <pre className="rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-300 overflow-x-auto max-h-60">
                {pbiView === 'dax' ? pbiAssets.dax_measures : pbiAssets.power_query_m}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
