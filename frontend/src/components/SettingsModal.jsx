import React, { useState } from 'react';
import { Save, Settings, X } from 'lucide-react';
import { api } from '../api';

export default function SettingsModal({ user, onClose, onSaved, onNotify }) {
  const s = user?.settings || {};
  const [currencySymbol, setCurrencySymbol] = useState(s.currency_symbol || '$');
  const [leadTime, setLeadTime] = useState(s.default_lead_time_days || 7);
  const [horizon, setHorizon] = useState(s.default_horizon_days || 30);
  const [llmProvider, setLlmProvider] = useState(s.preferred_llm_provider || 'auto');
  const [saving, setSaving] = useState(false);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.updateSettings({
        currency_symbol: currencySymbol,
        default_lead_time_days: Number(leadTime),
        default_horizon_days: Number(horizon),
        preferred_llm_provider: llmProvider,
      });
      onSaved(res.settings);
      onNotify('Workspace preferences saved.', 'success');
      onClose();
    } catch (err) {
      onNotify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Settings className="h-4 w-4 text-cyan-400" />
            Workspace &amp; Business Settings
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4">
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs space-y-0.5">
            <div className="font-semibold text-white">{user.company_name}</div>
            <div className="text-slate-400">
              {user.full_name} • {user.email} ({user.business_type})
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Display Currency</label>
              <select
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value="$">$ USD</option>
                <option value="₹">₹ INR</option>
                <option value="€">€ EUR</option>
                <option value="£">£ GBP</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Default Lead Time (Days)</label>
              <input
                type="number"
                min={1}
                max={60}
                value={leadTime}
                onChange={(e) => setLeadTime(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Default Forecast Horizon</label>
              <select
                value={horizon}
                onChange={(e) => setHorizon(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value={14}>14 Days</option>
                <option value={30}>30 Days</option>
                <option value={60}>60 Days</option>
                <option value={90}>90 Days</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Default AI Engine</label>
              <select
                value={llmProvider}
                onChange={(e) => setLlmProvider(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value="auto">Auto</option>
                <option value="local">Local Engine (Offline)</option>
                <option value="openai">OpenAI</option>
                <option value="gemini">Google Gemini</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
