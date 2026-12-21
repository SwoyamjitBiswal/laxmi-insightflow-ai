import React from 'react';

export default function LoadingSkeleton({ variant = 'dashboard' }) {
  if (variant === 'table') {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-14 rounded-xl bg-slate-900/80 border border-slate-800" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-slate-900/80 border border-slate-800" />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-slate-900/80 border border-slate-800" />
        <div className="h-48 rounded-xl bg-slate-900/80 border border-slate-800" />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-pulse">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 rounded-xl bg-slate-900/80 border border-slate-800" />
        ))}
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 h-80 rounded-xl bg-slate-900/80 border border-slate-800" />
        <div className="h-80 rounded-xl bg-slate-900/80 border border-slate-800" />
      </div>
    </div>
  );
}
