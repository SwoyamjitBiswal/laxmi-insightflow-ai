import React, { useEffect, useState } from 'react';
import { Bot, Download, FileText, KeyRound, Printer, Send, Sparkles } from 'lucide-react';
import { api } from '../api';
import MarkdownView from './MarkdownView';

const STARTER_QUESTIONS = [
  'Which SKUs are at risk of stocking out and need immediate reordering?',
  'What is our 30-day demand forecast and revenue outlook?',
  'Summarize the top anomalies and their financial impact.',
  'Which product category has the highest gross margin?',
];

export default function ReportsCopilotTab({ datasetId, defaultProvider = 'auto', onNotify }) {
  const [focus, setFocus] = useState('executive');
  const [provider, setProvider] = useState(defaultProvider);
  const [apiKey, setApiKey] = useState('');
  const [showKeyConfig, setShowKeyConfig] = useState(false);

  const [reports, setReports] = useState([]);
  const [activeReport, setActiveReport] = useState(null);
  const [generating, setGenerating] = useState(false);

  const [question, setQuestion] = useState('');
  const [chat, setChat] = useState([
    {
      role: 'assistant',
      text: 'Namaste! I am **Laxmi InsightFlow AI Assistant**. Ask me in simple words about your sales, profit margins, items running low on stock, or next-month demand.',
      provider: 'system',
    },
  ]);
  const [asking, setAsking] = useState(false);

  const loadReports = async () => {
    try {
      const res = await api.listReports(datasetId);
      setReports(res.reports || []);
      if (res.reports?.length > 0 && !activeReport) {
        setActiveReport(res.reports[0]);
      }
    } catch (err) {
      onNotify(err.message, 'error');
    }
  };

  useEffect(() => {
    setActiveReport(null);
    loadReports();
  }, [datasetId]);

  const handleGenerateReport = async () => {
    setGenerating(true);
    try {
      const rep = await api.generateReport(datasetId, { focus, provider, apiKey });
      setActiveReport(rep);
      setReports((prev) => [rep, ...prev]);
      onNotify(`Generated management report via ${rep.provider_used}.`, 'success');
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadMd = () => {
    if (!activeReport) return;
    const blob = new Blob([activeReport.markdown_content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeReport.id}_${focus}_report.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sendQuestion = async (qText) => {
    const trimmed = (qText || question).trim();
    if (!trimmed) return;
    setQuestion('');
    setChat((prev) => [...prev, { role: 'user', text: trimmed }]);
    setAsking(true);
    try {
      const res = await api.askCopilot({ datasetId, question: trimmed, provider, apiKey });
      setChat((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.answer,
          provider: res.provider_used,
          citations: res.citations || [],
          fallbackUsed: Boolean(res.fallback_used),
        },
      ]);
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      {/* Management Report Studio (7 cols) */}
      <div className="xl:col-span-7 space-y-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 no-print">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-white">Executive Management Report Studio</h2>
            </div>
            <button
              type="button"
              onClick={() => setShowKeyConfig((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-cyan-300 cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5" />
              LLM Engine ({provider})
            </button>
          </div>

          {showKeyConfig && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">AI Provider</label>
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="auto">Auto (OpenAI/Gemini if configured, else Local Engine)</option>
                  <option value="local">InsightFlow Local Analytical Engine (Offline)</option>
                  <option value="openai">OpenAI (gpt-4o-mini)</option>
                  <option value="gemini">Google Gemini (gemini-2.0-flash)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Optional API Key (kept in memory)</label>
                <input
                  type="password"
                  placeholder="sk-... or AIza..."
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <select
                value={focus}
                onChange={(e) => setFocus(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value="executive">Executive Overview</option>
                <option value="inventory">Inventory &amp; Reorder Focus</option>
                <option value="revenue">Revenue &amp; Margin Optimization</option>
              </select>
              <button
                onClick={handleGenerateReport}
                disabled={generating}
                className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-indigo-500 hover:from-cyan-400 hover:to-indigo-400 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-slate-950 transition cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {generating ? 'Synthesizing...' : 'Generate Report'}
              </button>
            </div>

            {activeReport && (
              <div className="flex items-center gap-2">
                <button
                  onClick={handleDownloadMd}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> .MD
                </button>
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" /> Print / PDF
                </button>
              </div>
            )}
          </div>

          {reports.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pt-1">
              <span className="text-[11px] text-slate-500 shrink-0">Saved:</span>
              {reports.slice(0, 5).map((r) => (
                <button
                  key={r.id}
                  onClick={() => setActiveReport(r)}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] border transition cursor-pointer ${
                    activeReport?.id === r.id
                      ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {r.title.split('—').pop()?.trim() || r.id}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Report Body */}
        <div className="print-report-surface rounded-xl border border-slate-800 bg-slate-900/70 p-6 min-h-[460px]">
          {activeReport ? (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 mb-3 pb-2 border-b border-slate-800">
                <span>Period: {activeReport.period_label}</span>
                <span className="font-mono text-indigo-300">
                  Engine: {activeReport.provider_used}
                  {activeReport.fallback_used ? ' (auto-fallback)' : ''}
                </span>
              </div>
              {(activeReport.citations || activeReport.highlights?.citations)?.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mb-4">
                  {(activeReport.citations || activeReport.highlights?.citations).map((c, idx) => (
                    <span
                      key={idx}
                      className="rounded-full border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-0.5 text-[10px] font-medium text-cyan-300"
                    >
                      {c}
                    </span>
                  ))}
                </div>
              )}
              <MarkdownView content={activeReport.markdown_content} />
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center h-80 text-center space-y-3">
              <FileText className="h-10 w-10 text-slate-600" />
              <div className="text-sm font-medium text-slate-300">No Management Report Generated Yet</div>
              <p className="text-xs text-slate-500 max-w-md">
                Click &ldquo;Generate Report&rdquo; above to compile KPIs, ML demand forecasts, anomaly risks, and a 14-day purchasing action plan.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Ask InsightFlow AI Copilot (5 cols) */}
      <div className="xl:col-span-5 rounded-xl border border-slate-800 bg-slate-900/70 flex flex-col h-[680px] no-print">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-indigo-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">Ask InsightFlow AI Copilot</h3>
              <p className="text-[11px] text-slate-400">SQL-grounded natural language intelligence</p>
            </div>
          </div>
        </div>

        {/* Starter prompts */}
        <div className="px-4 py-2.5 border-b border-slate-800/80 flex flex-wrap gap-1.5 bg-slate-950/40">
          {STARTER_QUESTIONS.map((q, i) => (
            <button
              key={i}
              onClick={() => sendQuestion(q)}
              className="text-[11px] rounded-full border border-slate-800 bg-slate-900 hover:border-cyan-500/50 hover:text-cyan-300 text-slate-300 px-2.5 py-1 transition cursor-pointer text-left"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {chat.map((msg, idx) => (
            <div
              key={idx}
              className={`rounded-xl p-3.5 text-xs ${
                msg.role === 'user'
                  ? 'ml-8 bg-cyan-500/15 border border-cyan-500/30 text-slate-100'
                  : 'mr-4 bg-slate-950/80 border border-slate-800 text-slate-200'
              }`}
            >
              {msg.role === 'assistant' ? (
                <>
                  <MarkdownView content={msg.text} />
                  {msg.citations?.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {msg.citations.map((cit, cIdx) => (
                        <span
                          key={cIdx}
                          className="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300"
                        >
                          {cit}
                        </span>
                      ))}
                    </div>
                  )}
                  {msg.provider && msg.provider !== 'system' && (
                    <div className="mt-2 text-[10px] font-mono text-slate-500">
                      via {msg.provider}
                      {msg.fallbackUsed ? ' (auto-fallback after external timeout/quota)' : ''}
                    </div>
                  )}
                </>
              ) : (
                <p className="font-medium">{msg.text}</p>
              )}
            </div>
          ))}
          {asking && (
            <div className="mr-8 rounded-xl p-3 bg-slate-950/80 border border-slate-800 text-xs text-slate-400">
              Querying SQL warehouse &amp; synthesizing insights...
            </div>
          )}
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendQuestion();
          }}
          className="p-3 border-t border-slate-800 flex items-center gap-2"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about stockouts, forecasts, margins, or SKUs..."
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            disabled={asking || !question.trim()}
            className="rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 p-2 text-white transition cursor-pointer"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
